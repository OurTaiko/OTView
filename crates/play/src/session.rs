//! One play of a chart: judges the presses and keeps the score, combo, gauge and branch route.
//! A rewrite of the game's `PlaySession.cs` (OurTaikoPlay `Runtime/Core`) with `ShinuchiScore`,
//! `BranchConditions` and a single seat's `Kusudama`; the comments on the rules are the game's.
//!
//! Not here, because one seat watching a chart has no use for them: the judge offset, custom
//! judge windows, two seats (shared kusudama balls, hand-in-hand partners).

use ourtaiko_tja::scoring::{LONG_HIT_POINTS, ShinuchiScoring};
use ourtaiko_tja::{BranchCondition, BranchRoute, ChartNote, NoteKind, TaikoChart, TjaError, judge_shift, lane_alpha};

use crate::gauge::SoulGauge;
use crate::record::Record;

/// The standard 良, 可 and 不可 half widths in real seconds.
pub const GOOD_WINDOW: f64 = 0.0250250015258789;
pub const OK_WINDOW: f64 = 0.0750750045776367;
pub const BAD_WINDOW: f64 = 0.108441665649414;
/// OpenTaiko's BigNotesWaitTime: a Kadon's second colour must follow the first within it.
pub const KADON_WAIT: f64 = 0.05;
/// Autoplay strikes a drumroll this many times a second, and a balloon never faster than the second.
pub const AUTO_ROLL_RATE: f64 = 30.0;
pub const AUTO_BALLOON_MAX_RATE: f64 = 60.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Judgment {
    Good,
    Ok,
    Bad,
    /// A hit on a drumroll, balloon or kusudama.
    Roll,
}

/// A note that got a result, or a hit on a long note.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Judged {
    pub note: usize,
    pub judgment: Judgment,
    /// Nobody pressed: the window passed, and the note scrolls on.
    pub missed: bool,
    /// A mine that was hit.
    pub exploded: bool,
    /// How late (positive) or early the press that judged it was, in chart milliseconds; None
    /// for autoplay, a miss, a mine and a long note's hits.
    pub offset_ms: Option<f64>,
}

/// The timing of a play's judged presses: how many, how many early and late, and their mean
/// and standard deviation in ms (negative is early; None without a press, the deviation below two).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Summary {
    pub hits: u32,
    pub early: u32,
    pub late: u32,
    pub mean_ms: Option<f64>,
    pub deviation_ms: Option<f64>,
}

/// A branch judgement, a #SECTION or a #LEVELHOLD, at its time.
#[derive(Clone, Copy)]
enum Checkpoint {
    LevelHold,
    Branch(usize),
    Section,
}

impl Checkpoint {
    /// OpenTaiko's chip order at one time: notes, #LEVELHOLD, the branch judgement, #SECTION.
    fn priority(self) -> u8 {
        match self {
            Checkpoint::LevelHold => 0,
            Checkpoint::Branch(_) => 1,
            Checkpoint::Section => 2,
        }
    }
}

const BEAT_TOLERANCE: f64 = 1e-7;

/// The notes' faces: at rest below 10 combo, then opening and closing their mouths together,
/// every eighth note from 10 combo and every sixteenth from 50; from 100 the open one is angry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Face {
    Rest,
    Open,
    Angry,
    Closed,
}

/// What a branch condition counts since the last #SECTION; big-only conditions read the second
/// tally of big notes, big drumrolls and kusudama.
#[derive(Clone, Copy, Default)]
struct Tally {
    good: i32,
    ok: i32,
    bad: i32,
    rolls: i32,
    balloons: i32,
}

pub struct PlaySession {
    chart: TaikoChart,
    scoring: ShinuchiScoring,
    forced: Option<BranchRoute>,
    resolved: Vec<bool>,
    missed: Vec<bool>,
    exploded: Vec<bool>,
    hit_timings: Vec<f64>,
    gauge_state: SoulGauge,
    good_window: f64,
    ok_window: f64,
    bad_window: f64,
    kadon_wait: f64,
    /// The route decided for each branch; None while it is undecided.
    selected: Vec<Option<BranchRoute>>,
    timeline: Vec<(f64, Checkpoint)>,
    next_event: usize,
    /// Whether the notes are in time order, as the parser's are. Then only two groups can still
    /// owe a result: the unresolved notes already reached (pending, ascending index) and the
    /// notes from head on.
    time_sorted: bool,
    head: usize,
    pending: Vec<usize>,
    all: Tally,
    big: Tally,
    /// The score a branch's `s` condition reads, which #SECTION does not reset.
    counted_score: i64,
    practice_start: f64,
    /// The Kadon waiting for its second colour, its first hit and that hit's colour.
    kadon_waiting: Option<usize>,
    kadon_first_hit: f64,
    kadon_first_ka: bool,
    /// A recorded play being shown: its presses, and the next one to judge.
    record: Option<Record>,
    next_input: usize,
    judged: Vec<Judged>,
    /// The offset of the press being judged, for the note it resolves.
    pressed_offset: Option<f64>,
    /// The beats the notes' faces change from: at 10, at 50 and at 100 combo.
    face_starts: [f64; 3],

    pub score: i64,
    pub combo: u32,
    pub max_combo: u32,
    pub good: u32,
    pub ok: u32,
    pub bad: u32,
    pub rolls: u32,
    /// Ad-Libs hit 良 and 可: they score, combo and fill the gauge but are counted apart.
    pub adlib_good: u32,
    pub adlib_ok: u32,
    /// Mines hit: each breaks the combo and costs gauge, but is not a 不可.
    pub mines_hit: u32,
    /// The soul gauge from 0 to 1, and in whole percent.
    pub gauge: f64,
    pub gauge_percent: i32,
    pub is_clear: bool,
    pub is_gauge_full: bool,
    pub current_branch: BranchRoute,
    /// What the last branch judgement measured against its thresholds (0 on a fixed route).
    pub last_branch_value: f64,
    /// A #LEVELHOLD took effect: every later branch keeps the current route.
    pub is_level_held: bool,
    /// GOGO at the time last advanced to, and the chart time it last started (−∞ before any).
    pub gogo: bool,
    pub gogo_started: f64,
    /// #LANE_ALPHA: the lane background's opacity, 0–1.
    pub lane_alpha: f64,
    /// #JPOSSCROLL: where the judge is from its home, in design pixels (y down).
    pub judge_shift: (f64, f64),
    /// The gauge's clear line, 0–1.
    pub clear_threshold: f64,
    /// Notes that left the lane: hit, popped or exploded. A missed note is not one.
    pub gone: Vec<bool>,
    /// The hits made on each long note.
    pub long_hits: Vec<i32>,
    /// A recorded play's presses judged since they were last taken: ka, and the right hand.
    pub presses: Vec<(bool, bool)>,
}

impl PlaySession {
    /// A play of a chart from its start. A fixed route (practice) plays every branch on that
    /// route and evaluates no condition. Without one, branches are judged by their #BRANCHSTART
    /// condition; a branch lacking #E or #M is then refused, not guessed.
    pub fn new(chart: TaikoChart, forced: Option<BranchRoute>, rate: f64) -> Result<PlaySession, TjaError> {
        if !rate.is_finite() || rate <= 0.0 {
            return Err(TjaError::Argument("The playback rate must be positive and finite.".into()));
        }
        if forced.is_none() && chart.branches.iter().any(|branch| !branch.has_all_routes()) {
            return Err(TjaError::NotSupported("A branch without #E or #M can only be played on a fixed route, as in practice.".into()));
        }
        let scoring = ShinuchiScoring::of(&chart).ok_or_else(|| TjaError::Argument(format!("Unsupported course '{}'.", chart.course)))?;
        let gauge_state = SoulGauge::new(scoring.route_notes, &chart.course, chart.level)?;
        // The course's own windows: かんたん and ふつう are wider.
        let (good, ok, bad) = if chart.course == "Easy" || chart.course == "Normal" {
            (0.0417083358764648, 0.108441665649414, 0.125125)
        } else {
            (GOOD_WINDOW, OK_WINDOW, BAD_WINDOW)
        };
        let count = chart.notes.len();
        let time_sorted = chart.notes.iter().all(|note| !note.time.is_nan()) && chart.notes.windows(2).all(|pair| pair[1].time >= pair[0].time);
        let mut timeline: Vec<(f64, Checkpoint)> = Vec::new();
        timeline.extend(chart.branches.iter().enumerate().map(|(i, branch)| (branch.decision_time, Checkpoint::Branch(i))));
        timeline.extend(chart.sections.iter().map(|section| (section.time, Checkpoint::Section)));
        timeline.extend(chart.level_holds.iter().map(|hold| (*hold, Checkpoint::LevelHold)));
        // Stable: the authored order stays when several become ready together.
        timeline.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.priority().cmp(&b.1.priority())));
        let clear_threshold = gauge_state.clear_threshold();
        let mut session = PlaySession {
            scoring,
            forced,
            resolved: vec![false; count],
            missed: vec![false; count],
            exploded: vec![false; count],
            hit_timings: Vec::new(),
            gauge_state,
            good_window: good * rate,
            ok_window: ok * rate,
            bad_window: bad * rate,
            kadon_wait: KADON_WAIT * rate,
            selected: vec![None; chart.branches.len()],
            timeline,
            next_event: 0,
            time_sorted,
            head: 0,
            pending: Vec::new(),
            all: Tally::default(),
            big: Tally::default(),
            counted_score: 0,
            practice_start: f64::NEG_INFINITY,
            kadon_waiting: None,
            kadon_first_hit: 0.0,
            kadon_first_ka: false,
            record: None,
            next_input: 0,
            judged: Vec::new(),
            pressed_offset: None,
            face_starts: [f64::INFINITY; 3],
            score: 0,
            combo: 0,
            max_combo: 0,
            good: 0,
            ok: 0,
            bad: 0,
            rolls: 0,
            adlib_good: 0,
            adlib_ok: 0,
            mines_hit: 0,
            gauge: 0.0,
            gauge_percent: 0,
            is_clear: false,
            is_gauge_full: false,
            current_branch: BranchRoute::Normal,
            last_branch_value: 0.0,
            is_level_held: false,
            gogo: false,
            gogo_started: f64::NEG_INFINITY,
            lane_alpha: 1.0,
            judge_shift: (0.0, 0.0),
            clear_threshold,
            gone: vec![false; count],
            long_hits: vec![0; count],
            presses: Vec::new(),
            chart,
        };
        session.look(f64::NEG_INFINITY);
        Ok(session)
    }

    /// A fresh practice attempt from a chart time, without judgments, sounds or penalties for
    /// what lies before it. Branches before the cursor are on the fixed route, or Normal without one.
    pub fn practice_at(chart: TaikoChart, time: f64, forced: Option<BranchRoute>, rate: f64) -> Result<PlaySession, TjaError> {
        let mut session = PlaySession::new(chart, forced, rate)?;
        session.practice_start = time;
        while session.next_event < session.timeline.len() && session.timeline[session.next_event].0 <= time {
            let (_, checkpoint) = session.timeline[session.next_event];
            session.next_event += 1;
            let Checkpoint::Branch(id) = checkpoint else { continue };
            let route = forced.map_or(BranchRoute::Normal, |forced| session.chart.branches[id].resolve_route(forced));
            session.selected[id] = Some(route);
            session.current_branch = route;
        }
        for (i, note) in session.chart.notes.iter().enumerate() {
            let past = (if note.is_long() { note.end_time } else { note.time }) < time - 1e-7;
            session.resolved[i] = past;
            // Past notes still scroll out naturally when browsing backwards and forwards.
            session.missed[i] = past && !note.is_long();
        }
        Ok(session)
    }

    /// A recorded play shown again: `chart` as that play had it (`Record::apply`), the branches by
    /// the chart's own conditions, and `advance` judging the record's presses as it reaches them.
    pub fn replay(chart: TaikoChart, record: Record, rate: f64) -> Result<PlaySession, TjaError> {
        let mut session = PlaySession::new(chart, None, rate)?;
        session.record = Some(record);
        Ok(session)
    }

    pub fn chart(&self) -> &TaikoChart {
        &self.chart
    }

    pub fn scoring(&self) -> &ShinuchiScoring {
        &self.scoring
    }

    /// Whether each note has its result.
    pub fn resolved(&self) -> &[bool] {
        &self.resolved
    }

    fn active(&self, branch_id: i32, route: BranchRoute) -> bool {
        branch_id < 0 || self.selected[branch_id as usize] == Some(route)
    }

    /// Whether a note is played: outside any branch, or on the route its branch was decided for.
    pub fn is_active(&self, note: &ChartNote) -> bool {
        self.active(note.branch_id, note.route)
    }

    /// Drawn in normal play: the active route, and before a branch is judged the route played
    /// so far (Normal at first), which OpenTaiko shows until the judgement swaps it.
    pub fn is_shown(&self, note: &ChartNote) -> bool {
        if note.branch_id < 0 {
            return true;
        }
        let branch = note.branch_id as usize;
        note.route == self.selected[branch].unwrap_or_else(|| self.chart.branches[branch].resolve_route(self.forced.unwrap_or(self.current_branch)))
    }

    /// Whether GOGO is on at a time, and when it last started: the latest #GOGOSTART / #GOGOEND
    /// reached on the played route.
    pub fn gogo_state_at(&self, time: f64) -> (bool, f64) {
        let (mut on, mut started) = (false, f64::NEG_INFINITY);
        for gogo in &self.chart.gogos {
            if gogo.time > time {
                break;
            }
            if !self.active(gogo.branch_id, gogo.route) {
                continue;
            }
            on = gogo.on;
            if on {
                started = gogo.time;
            }
        }
        (on, started)
    }

    fn tempo_at(&self, time: f64) -> Option<&ourtaiko_tja::ChartTempo> {
        let reached = self.chart.tempos.partition_point(|tempo| tempo.time <= time);
        self.chart.tempos[..reached].iter().rev().find(|tempo| self.active(tempo.branch_id, tempo.route))
    }

    /// The tempo at a time on the route played.
    pub fn bpm_at(&self, time: f64) -> f64 {
        self.tempo_at(time).map_or(self.chart.bpm, |tempo| tempo.bpm)
    }

    /// The face the notes show at a time with the combo as it stands (the game's NoteExpression).
    pub fn face_at(&self, time: f64) -> Face {
        let beat = match self.tempo_at(time) {
            Some(tempo) => tempo.beat + (time - tempo.resume_time).max(0.0) * tempo.bpm / 60.0,
            None => (time + self.chart.offset) * self.chart.bpm / 60.0,
        };
        if !beat.is_finite() {
            return Face::Rest;
        }
        for (tier, combo, steps, face) in [(2, 100, 4.0, Face::Angry), (1, 50, 4.0, Face::Open), (0, 10, 2.0, Face::Open)] {
            let start = self.face_starts[tier];
            if self.combo >= combo && beat + BEAT_TOLERANCE >= start {
                let step = ((beat - start + BEAT_TOLERANCE) * steps).floor().max(0.0);
                return if step % 2.0 == 0.0 { face } else { Face::Closed };
            }
        }
        Face::Rest
    }

    /// What the lane shows at a time, and the play's numbers as they stand.
    fn look(&mut self, time: f64) {
        self.gauge = self.gauge_state.value();
        self.gauge_percent = self.gauge_state.percent();
        self.is_clear = self.gauge_state.is_clear();
        self.is_gauge_full = self.gauge_state.is_full();
        (self.gogo, self.gogo_started) = self.gogo_state_at(time);
        self.lane_alpha = if self.chart.lane_alphas.is_empty() {
            lane_alpha::INITIAL
        } else {
            lane_alpha::at(&self.chart.lane_alphas, time, |a| self.active(a.branch_id, a.route))
        };
        self.judge_shift = judge_shift::at(&self.chart.judge_moves, time);
    }

    /// Brings the play up to a chart time: #LEVELHOLD, branch judgements and #SECTION resets in
    /// order, the notes whose window passed judged, and with `auto` the notes struck by autoplay.
    /// A recorded play's presses due by then are judged first, each at its own time. What was
    /// judged comes back in order.
    pub fn advance(&mut self, time: f64, auto: bool) -> Vec<Judged> {
        let mut auto = auto;
        if let Some(record) = self.record.take() {
            while self.next_input < record.inputs.len() && record.inputs[self.next_input].0 / 1000.0 <= time {
                let (ms, kind) = record.inputs[self.next_input];
                self.next_input += 1;
                let (ka, right) = (kind == 0 || kind == 3, kind >= 2);
                self.press(ka, ms / 1000.0);
                self.presses.push((ka, right));
            }
            self.record = Some(record);
            auto = false;
        }
        self.run(time, auto);
        self.look(time);
        std::mem::take(&mut self.judged)
    }

    /// A press of don or ka at a chart time, after advancing the play to it: the judgment of the
    /// note it went to (a mine hit is Bad), Roll for a hit on a long note, None for an empty hit
    /// or a Kadon's first colour; and everything the step judged.
    pub fn hit(&mut self, ka: bool, time: f64) -> (Option<Judgment>, Vec<Judged>) {
        let result = self.press(ka, time);
        self.look(time);
        (result, std::mem::take(&mut self.judged))
    }

    fn run(&mut self, time: f64, auto: bool) {
        // A long frame is split at each reset and decision: future hits must not affect an
        // earlier checkpoint. Notes due at the same time come first, as in OpenTaiko.
        while self.next_event < self.timeline.len() && self.timeline[self.next_event].0 <= time {
            let (at, checkpoint) = self.timeline[self.next_event];
            self.next_event += 1;
            self.advance_notes(at, auto);
            match checkpoint {
                Checkpoint::LevelHold => self.is_level_held = true,
                Checkpoint::Branch(id) => self.select_branch(id),
                // Like OpenTaiko, a #SECTION on any route of a branch resets the counts.
                Checkpoint::Section => {
                    self.all = Tally::default();
                    self.big = Tally::default();
                }
            }
        }
        self.advance_notes(time, auto);
    }

    /// The value of a branch's condition, compared against its thresholds when it is decided.
    fn branch_value(&self, id: usize) -> f64 {
        let branch = &self.chart.branches[id];
        let t = if branch.big_only { &self.big } else { &self.all };
        let notes = t.good + t.ok + t.bad;
        // Truncated percentage, as the reference player compares p.
        let percent = |points: f64| if notes == 0 { 0.0 } else { ((points / notes as f64 * 100.0) as i32).clamp(0, 100) as f64 };
        match branch.condition {
            // p: 良 = 1, 可 = 0.5, 不可 and misses = 0.
            BranchCondition::Accuracy => percent(t.good as f64 + t.ok as f64 * 0.5),
            // pp: the share of 良.
            BranchCondition::PercentPerfect => percent(t.good as f64),
            BranchCondition::JudgePerfect => t.good as f64,
            BranchCondition::JudgeGood => t.ok as f64,
            BranchCondition::JudgeBad => t.bad as f64,
            // r: drumroll, balloon and kusudama hits.
            BranchCondition::Drumroll => t.rolls as f64,
            BranchCondition::BalloonHits => t.balloons as f64,
            // s: the score so far, from notes, drumrolls and balloons alike.
            BranchCondition::Score => self.counted_score as f64,
            BranchCondition::None => 0.0,
        }
    }

    fn select_branch(&mut self, id: usize) {
        let value = if self.forced.is_some() { 0.0 } else { self.branch_value(id) };
        let branch = &self.chart.branches[id];
        // A #LEVELHOLD reached, or an empty or unreadable condition, keeps the route played so
        // far (Normal at first). Else the thresholds of the route being played decide.
        let chosen =
            if self.is_level_held || branch.condition == BranchCondition::None { self.current_branch } else { branch.choose(value, self.current_branch) };
        let chosen = branch.resolve_route(self.forced.unwrap_or(chosen));
        if branch.hold_routes[chosen as usize] {
            self.is_level_held = true;
        }
        self.selected[id] = Some(chosen);
        // Counts carry on into the next branch; only #SECTION resets them.
        self.current_branch = chosen;
        self.last_branch_value = value;
    }

    fn advance_notes(&mut self, time: f64, auto: bool) {
        if !self.time_sorted {
            for i in 0..self.chart.notes.len() {
                self.advance_note(i, time, auto);
            }
            return;
        }
        // Same index order as a full scan: every pending note is before head.
        let mut revisit = Vec::with_capacity(self.pending.len());
        for i in std::mem::take(&mut self.pending) {
            if self.advance_note(i, time, auto) {
                revisit.push(i);
            }
        }
        while self.head < self.chart.notes.len() && self.chart.notes[self.head].time <= time {
            if self.advance_note(self.head, time, auto) {
                revisit.push(self.head);
            }
            self.head += 1;
        }
        self.pending = revisit;
    }

    /// Brings note `i` up to a time: autoplay strikes it, and a window that passed resolves it.
    /// Returns whether the note may still need a later visit: unresolved and active, or on a
    /// branch not decided yet.
    fn advance_note(&mut self, i: usize, time: f64, auto: bool) -> bool {
        if self.resolved[i] {
            return false;
        }
        let note = &self.chart.notes[i];
        if !self.is_active(note) {
            return self.selected[note.branch_id as usize].is_none();
        }
        if note.time > time {
            return true;
        }
        let (start, end, long, mine, adlib) = (note.time, note.end_time, note.is_long(), note.is_mine(), note.is_adlib());
        if long {
            if auto && time >= self.practice_start {
                let expected = auto_long_hits(&self.chart.notes[i], time, self.practice_start);
                while !self.resolved[i] && self.long_hits[i] < expected {
                    self.hit_long(i);
                }
            }
            if time > end && !self.resolved[i] {
                self.resolved[i] = true;
            }
        } else if auto && !mine {
            // Autoplay leaves a mine alone.
            self.resolve(i, Judgment::Good);
        } else if adlib || mine {
            // An Ad-Lib or mine nobody hit past its 可 window just goes: never 不可, never a miss.
            if time - start > self.ok_window {
                self.resolved[i] = true;
            }
        } else if time - start > self.bad_window {
            self.missed[i] = true;
            self.resolve(i, Judgment::Bad);
        }
        !self.resolved[i]
    }

    fn press(&mut self, ka: bool, time: f64) -> Option<Judgment> {
        self.run(time, false);
        let at = |session: &PlaySession, i: usize| session.chart.notes[i].time;
        // Don and ka are separate lanes, so a press judges the front of its own colour's lane
        // regardless of a pending note of the other colour. A Kadon is in both lanes.
        let mut target = self.next_in_lane(ka, 0);
        if let Some(front) = target
            && time > at(self, front) + self.ok_window
        {
            // A front note already past 可 yields to the next note of its lane once that one is
            // within 可, unless any other pending note lies between them.
            if let Some(next) = self.next_in_lane(ka, front + 1)
                && time > at(self, next) - self.ok_window
                && !(front + 1..next).any(|i| self.is_pending(i))
            {
                target = Some(next);
            }
        }
        let kadon_completes = target.is_some_and(|target| self.kadon_waits(target, time) && self.kadon_first_ka != ka);
        let nearest = if kadon_completes { None } else { self.nearest_target(target, time) };
        if let Some(nearest) = nearest {
            // A mine hit is shown as 不可.
            if self.chart.notes[nearest].is_mine() {
                self.explode(nearest);
                return Some(Judgment::Bad);
            }
            let result = if (at(self, nearest) - time).abs() <= self.good_window { Judgment::Good } else { Judgment::Ok };
            self.pressed_offset = Some((time - at(self, nearest)) * 1000.0);
            self.hit_timings.push((time - at(self, nearest)) * 1000.0);
            self.resolve(nearest, result);
            return Some(result);
        }
        if let Some(target) = target {
            // OpenTaiko's swap note: the other colour within the wait completes it, judged at the first hit.
            let completes = self.kadon_waits(target, time) && self.kadon_first_ka != ka;
            let judged_at = if completes { self.kadon_first_hit } else { time };
            let delta = (at(self, target) - judged_at).abs();
            if delta <= self.bad_window {
                let result = if delta <= self.good_window {
                    Judgment::Good
                } else if delta <= self.ok_window {
                    Judgment::Ok
                } else {
                    Judgment::Bad
                };
                if self.chart.notes[target].is_kadon() && !completes && (result != Judgment::Bad || self.kadon_waits(target, time)) {
                    // A good or ok first hit waits; the same colour again is an empty hit. A wait
                    // that ran out starts over, and the note is missed once its window passes.
                    if !self.kadon_waits(target, time) {
                        self.kadon_waiting = Some(target);
                        self.kadon_first_hit = time;
                        self.kadon_first_ka = ka;
                    }
                    return None;
                }
                if self.kadon_waiting == Some(target) {
                    self.kadon_waiting = None;
                }
                self.pressed_offset = Some((judged_at - at(self, target)) * 1000.0);
                self.hit_timings.push((judged_at - at(self, target)) * 1000.0);
                self.resolve(target, result);
                return Some(result);
            }
        }
        let roll = self.hittable_long(ka, time)?;
        self.hit_long(roll);
        Some(Judgment::Roll)
    }

    /// The judged-from-nearest notes, the Ad-Lib and the mine: either colour, taken only within
    /// 可 (a press in their 不可 range goes on as if they were not there). The latest past one
    /// hides the older notes; a past note after it within 可 comes first; past and future then go
    /// to the nearer when the past one is an Ad-Lib or mine, else to the past note unless only
    /// it is 不可. None when the press goes to `target` as before.
    fn nearest_target(&self, target: Option<usize>, time: f64) -> Option<usize> {
        let (mut past, mut future) = (None::<usize>, None::<usize>);
        let mut consider = |i: usize| {
            let note = &self.chart.notes[i];
            if !self.is_pending(i) || !(note.is_adlib() || note.is_mine()) {
                return;
            }
            let d = note.time - time;
            if d.abs() > self.ok_window {
                return;
            }
            if d <= 0.0 {
                past = Some(i);
            } else if future.is_none() {
                future = Some(i);
            }
        };
        let mut from = 0;
        if self.time_sorted {
            self.pending.iter().for_each(|i| consider(*i));
            from = self.head;
        }
        for i in from..self.chart.notes.len() {
            if self.time_sorted && self.chart.notes[i].time > time + self.ok_window {
                break;
            }
            consider(i);
        }
        if past.is_none() && future.is_none() {
            return None;
        }
        let at = |i: usize| self.chart.notes[i].time;
        let offset = target.map_or(f64::INFINITY, |target| at(target) - time);
        let (note, note_bad) = (offset.abs() <= self.bad_window, offset.abs() > self.ok_window);
        let note_past = note && offset <= 0.0 && past.is_none_or(|past| at(target.expect("a note in range")) > at(past));
        if note_past && !note_bad {
            return None;
        }
        // The note itself may be the first future one.
        let note_first = note && offset > 0.0 && future.is_none_or(|future| at(target.expect("a note in range")) < at(future));
        // Only a 不可 past note, or none: the first future one (the note itself gives None).
        let Some(past) = past else { return if note_first { None } else { future } };
        if !note_first && future.is_none() {
            return Some(past);
        }
        let future_offset = if note_first { offset } else { at(future.expect("a future note")) - time };
        if future_offset < time - at(past) { if note_first { None } else { future } } else { Some(past) }
    }

    fn kadon_waits(&self, i: usize, time: f64) -> bool {
        self.kadon_waiting == Some(i) && self.is_pending(i) && time - self.kadon_first_hit < self.kadon_wait
    }

    fn is_pending(&self, i: usize) -> bool {
        !self.resolved[i] && self.is_active(&self.chart.notes[i])
    }

    fn can_hit_long(&self, i: usize, ka: bool, time: f64) -> bool {
        let n = &self.chart.notes[i];
        self.is_pending(i) && n.is_long() && time >= n.time.max(self.practice_start) && time <= n.end_time && (!n.is_balloon() || !ka)
    }

    /// Earliest long note this press can count for. A hittable one has started, so it is pending
    /// or among the started notes from head.
    fn hittable_long(&self, ka: bool, time: f64) -> Option<usize> {
        let mut from = 0;
        if self.time_sorted {
            if let Some(i) = self.pending.iter().find(|i| self.can_hit_long(**i, ka, time)) {
                return Some(*i);
            }
            from = self.head;
        }
        (from..self.chart.notes.len()).take_while(|i| !self.time_sorted || self.chart.notes[*i].time <= time).find(|i| self.can_hit_long(*i, ka, time))
    }

    fn is_lane_note(&self, i: usize, ka: bool) -> bool {
        let n = &self.chart.notes[i];
        self.is_pending(i) && !n.is_long() && !n.is_adlib() && !n.is_mine() && (n.is_ka() == ka || n.is_kadon())
    }

    /// Earliest pending don (ka = false) or ka note from index `start`; big notes share the lane,
    /// a Kadon is in both. Ad-Libs and mines are left to `nearest_target`.
    fn next_in_lane(&self, ka: bool, start: usize) -> Option<usize> {
        let mut start = start;
        if self.time_sorted {
            if let Some(i) = self.pending.iter().find(|i| **i >= start && self.is_lane_note(**i, ka)) {
                return Some(*i);
            }
            start = start.max(self.head);
        }
        (start..self.chart.notes.len()).find(|i| self.is_lane_note(*i, ka))
    }

    fn report(&mut self, i: usize, judgment: Judgment) {
        // A long note is gone once it is done (a balloon popped); another note once it is hit.
        self.gone[i] = if judgment == Judgment::Roll { self.resolved[i] } else { !self.missed[i] };
        self.judged.push(Judged { note: i, judgment, missed: self.missed[i], exploded: self.exploded[i], offset_ms: self.pressed_offset.take() });
    }

    /// One hit on long note `i`.
    fn hit_long(&mut self, i: usize) {
        let (kind, balloon, needed) = (self.chart.notes[i].kind, self.chart.notes[i].is_balloon(), self.chart.notes[i].balloon_hits);
        self.long_hits[i] += 1;
        self.rolls += 1;
        self.score += LONG_HIT_POINTS as i64;
        // r counts every roll hit, balloons and kusudama included; rb only the balloons.
        let is_big = kind == NoteKind::BigRoll || kind == NoteKind::Kusudama;
        for tally in [Some(&mut self.all), is_big.then_some(&mut self.big)].into_iter().flatten() {
            tally.rolls += 1;
            if balloon {
                tally.balloons += 1;
            }
        }
        self.counted_score += LONG_HIT_POINTS as i64;
        if kind == NoteKind::Kusudama {
            // One seat's ball: the hit that reaches its count breaks it; a count of 0 never breaks.
            if needed > 0 && self.long_hits[i] >= needed {
                self.resolved[i] = true;
            }
        } else if balloon && self.long_hits[i] == needed {
            self.resolved[i] = true;
        }
        self.report(i, Judgment::Roll);
    }

    /// A mine hit: the combo breaks and the gauge takes the mine's damage, but it scores nothing
    /// and is not counted as 不可 (nor by branch conditions). Shown as 不可.
    fn explode(&mut self, i: usize) {
        self.resolved[i] = true;
        self.exploded[i] = true;
        self.mines_hit += 1;
        self.combo = 0;
        self.gauge_state.apply_mine();
        self.report(i, Judgment::Bad);
    }

    /// Gives note `i` its result: the counts, combo, score, gauge and branch statistics follow.
    fn resolve(&mut self, i: usize, result: Judgment) {
        self.resolved[i] = true;
        let note = &self.chart.notes[i];
        let (adlib, big) = (note.is_adlib(), matches!(note.kind, NoteKind::BigDon | NoteKind::BigKa));
        // The route whose gauge increments a note uses: its own inside a branch section, the
        // route being played elsewhere.
        let route = if note.branch_id >= 0 { note.route } else { self.current_branch };
        let (points, row) = match result {
            Judgment::Good => (self.scoring.good_points, 0),
            Judgment::Ok => (self.scoring.ok_points, 1),
            _ => (0, 2),
        };
        if result == Judgment::Bad {
            self.bad += 1;
            self.combo = 0;
            self.face_starts = [f64::INFINITY; 3];
        } else {
            match (adlib, result) {
                (true, Judgment::Good) => self.adlib_good += 1,
                (true, _) => self.adlib_ok += 1,
                (false, Judgment::Good) => self.good += 1,
                (false, _) => self.ok += 1,
            }
            self.combo += 1;
            self.max_combo = self.max_combo.max(self.combo);
            if let Some(tier) = [10, 50, 100].iter().position(|combo| *combo == self.combo) {
                // From the next whole beat.
                self.face_starts[tier] = (self.chart.notes[i].beat - BEAT_TOLERANCE).ceil();
            }
        }
        self.score += points as i64;
        self.gauge_state.apply(row, route);
        for tally in [Some(&mut self.all), big.then_some(&mut self.big)].into_iter().flatten() {
            match result {
                Judgment::Good => tally.good += 1,
                Judgment::Ok => tally.ok += 1,
                _ => tally.bad += 1,
            }
        }
        self.counted_score += points as i64;
        self.report(i, result);
    }

    /// How early or late the judged presses were, as OurTaikoView_Web reports a finished replay.
    pub fn summary(&self) -> Summary {
        let (mut early, mut late, mut count) = (0, 0, 0u32);
        let (mut mean, mut m2) = (0.0f64, 0.0f64);
        for offset in &self.hit_timings {
            if *offset < 0.0 {
                early += 1;
            } else if *offset > 0.0 {
                late += 1;
            }
            let delta = offset - mean;
            count += 1;
            mean += delta / count as f64;
            m2 += delta * (offset - mean);
        }
        // .NET Math.Round(value, 2): to even, by scaling.
        let round = |value: f64| ourtaiko_tja::number::round_digits(value, 2);
        Summary {
            hits: count,
            early,
            late,
            mean_ms: (count > 0).then(|| round(mean)),
            deviation_ms: (count > 1).then(|| round((m2 / count as f64).max(0.0).sqrt())),
        }
    }
}

/// Autoplay's rate on a long note from `start`: a drumroll at AUTO_ROLL_RATE, the first hit on
/// the start. A balloon or kusudama is struck evenly so that its last needed hit lands on the
/// tail, however slow that is, but never faster than AUTO_BALLOON_MAX_RATE. A count of 1 breaks
/// on the first hit; 0 never breaks.
pub fn auto_long_rate(note: &ChartNote, start: f64) -> f64 {
    if !note.is_balloon() || note.balloon_hits <= 1 {
        return AUTO_ROLL_RATE;
    }
    let length = note.end_time - start;
    if length <= 0.0 {
        return AUTO_BALLOON_MAX_RATE;
    }
    AUTO_BALLOON_MAX_RATE.min((note.balloon_hits - 1) as f64 / length)
}

/// How many hits autoplay has made on a long note by a time, from its start (or the practice
/// start); not stopped at a balloon's count.
pub fn auto_long_hits(note: &ChartNote, time: f64, practice_start: f64) -> i32 {
    let start = note.time.max(practice_start);
    // The epsilon keeps a hit due exactly on a time (the tail above all) from rounding away.
    ((time.min(note.end_time) - start).max(0.0) * auto_long_rate(note, start) + 1e-9) as i32 + 1
}
