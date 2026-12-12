//! A play of a chart, judged by the game's own `PlaySession` (OurTaikoPlay Runtime/Core) on
//! the C# side: windows, lanes, long notes, Kadon, Ad-Libs, mines, branch conditions, score
//! and soul gauge are the game's. This side keeps what a view needs between steps. The
//! reader of dotnet/Shared/PlayWire.cs: the two change together.

use ourtaiko_tja::{BranchRoute, ChartNote, TaikoChart, TjaError};

use crate::call;

const HEADER: usize = 26;
const EVENT_SIZE: usize = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Judgment {
    Good,
    Ok,
    Bad,
    /// A hit on a drumroll, balloon or kusudama.
    Roll,
}

impl Judgment {
    fn from_code(code: f64) -> Option<Judgment> {
        match code as i32 {
            1 => Some(Judgment::Good),
            2 => Some(Judgment::Ok),
            3 => Some(Judgment::Bad),
            4 => Some(Judgment::Roll),
            _ => None,
        }
    }
}

/// A note that got a result, or a hit on a long note.
#[derive(Clone, Copy, Debug)]
pub struct Judged {
    pub note: usize,
    pub judgment: Judgment,
    /// Nobody pressed: the window passed, and the note scrolls on.
    pub missed: bool,
    /// A mine that was hit.
    pub exploded: bool,
}

/// The timing of a play's judged presses: how many, how many early and late, and their mean
/// and standard deviation in ms (negative is early; None without a press, the deviation below two).
#[derive(Clone, Copy, Debug)]
pub struct Summary {
    pub hits: u32,
    pub early: u32,
    pub late: u32,
    pub mean_ms: Option<f64>,
    pub deviation_ms: Option<f64>,
}

pub struct PlaySession {
    handle: i32,
    forced: Option<BranchRoute>,
    pub score: i64,
    pub combo: u32,
    pub max_combo: u32,
    pub good: u32,
    pub ok: u32,
    pub bad: u32,
    pub rolls: u32,
    pub adlib_good: u32,
    pub adlib_ok: u32,
    pub mines_hit: u32,
    /// The soul gauge, 0–1, and in whole percent.
    pub gauge: f64,
    pub gauge_percent: i32,
    pub is_clear: bool,
    pub current_branch: BranchRoute,
    /// GOGO at the time last advanced to, and the chart time it last started (−∞ before any).
    pub gogo: bool,
    pub gogo_started: f64,
    /// #LANE_ALPHA: the lane background's opacity, 0–1.
    pub lane_alpha: f64,
    /// #JPOSSCROLL: where the judge is from its home, in design pixels (y down).
    pub judge_shift: (f64, f64),
    /// The gauge's clear line, 0–1; 0 until the play is first advanced.
    pub clear_threshold: f64,
    pub bpm: f64,
    /// The notes' face: 0 at rest, 1 open, 2 angry, 3 closed.
    pub face: u8,
    /// Notes that left the lane: hit, popped or exploded. A missed note is not one.
    pub gone: Vec<bool>,
    pub long_hits: Vec<i32>,
    /// A recorded play's presses judged since they were last taken: ka, and the right hand.
    pub presses: Vec<(bool, bool)>,
    /// The route decided for each branch, once it is.
    selected: Vec<Option<BranchRoute>>,
}

impl PlaySession {
    /// Opens a play of the block `text` has for `course` on `side`, as parsed into `chart`.
    /// With `forced` every branch is played on that route, as practice does; without, the
    /// chart's conditions are judged (a branch lacking #E or #M is then refused, as in the game).
    pub fn open(
        text: &str,
        course: &str,
        side: &str,
        chart: &TaikoChart,
        forced: Option<BranchRoute>,
        rate: f64,
        start: Option<f64>,
        replay: &str,
    ) -> Result<PlaySession, TjaError> {
        let answer = call::play_open(text, course, side, forced.map_or(-1, |route| route as i32), rate, start.unwrap_or(f64::NAN), replay);
        let handle = match answer.split_first() {
            Some((0, rest)) if rest.len() >= 8 => i32::from_le_bytes(rest[4..8].try_into().unwrap()),
            Some((status, rest)) if rest.len() >= 4 => {
                let message = String::from_utf8_lossy(&rest[4..]).into_owned();
                return Err(match status {
                    2 => TjaError::NotSupported(message),
                    3 | 5 => TjaError::Argument(message),
                    _ => TjaError::Format(message),
                });
            }
            _ => return Err(TjaError::Format("The play could not be opened.".into())),
        };
        Ok(PlaySession {
            handle,
            forced,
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
            current_branch: BranchRoute::Normal,
            gogo: false,
            gogo_started: f64::NEG_INFINITY,
            lane_alpha: 1.0,
            judge_shift: (0.0, 0.0),
            clear_threshold: 0.0,
            bpm: 0.0,
            face: 0,
            gone: vec![false; chart.notes.len()],
            long_hits: vec![0; chart.notes.len()],
            presses: Vec::new(),
            selected: vec![None; chart.branches.len()],
        })
    }

    /// Brings the play up to a chart time: branches decided, passed windows judged, and with
    /// `auto` the notes struck by autoplay. What happened comes back in order.
    pub fn advance(&mut self, time: f64, auto: bool) -> Vec<Judged> {
        let answer = call::play_advance(self.handle, time, auto);
        self.take(&answer).1
    }

    /// A press of don or ka at a chart time: its judgment (None for an empty hit or a Kadon's
    /// first colour), and everything the step judged.
    pub fn hit(&mut self, ka: bool, time: f64) -> (Option<Judgment>, Vec<Judged>) {
        let answer = call::play_hit(self.handle, ka, time);
        self.take(&answer)
    }

    fn take(&mut self, answer: &[f64]) -> (Option<Judgment>, Vec<Judged>) {
        if answer.len() < HEADER {
            return (None, Vec::new());
        }
        self.score = answer[0] as i64;
        self.combo = answer[1] as u32;
        self.max_combo = answer[2] as u32;
        self.good = answer[3] as u32;
        self.ok = answer[4] as u32;
        self.bad = answer[5] as u32;
        self.rolls = answer[6] as u32;
        self.adlib_good = answer[7] as u32;
        self.adlib_ok = answer[8] as u32;
        self.mines_hit = answer[9] as u32;
        self.gauge = answer[10];
        self.gauge_percent = answer[11] as i32;
        self.is_clear = answer[12] != 0.0;
        self.current_branch = BranchRoute::from_index((answer[14] as usize).min(2));
        self.gogo = answer[18] != 0.0;
        self.gogo_started = answer[19];
        self.lane_alpha = answer[20];
        self.judge_shift = (answer[21], answer[22]);
        self.clear_threshold = answer[23];
        self.bpm = answer[24];
        self.face = answer[25] as u8;
        let mut judged = Vec::new();
        for event in answer[HEADER..].chunks_exact(EVENT_SIZE).take(answer[17] as usize) {
            let (index, flags) = (event[1] as usize, event[3] as u32);
            if event[0] == 2.0 {
                // The press's type: 0 left ka, 1 left don, 2 right don, 3 right ka.
                let kind = event[1] as i32;
                self.presses.push((kind == 0 || kind == 3, kind >= 2));
                continue;
            }
            if event[0] == 1.0 {
                if let Some(selected) = self.selected.get_mut(index) {
                    *selected = Some(BranchRoute::from_index((event[2] as usize).min(2)));
                }
                continue;
            }
            let Some(judgment) = Judgment::from_code(event[2]) else { continue };
            if index >= self.gone.len() {
                continue;
            }
            let (missed, exploded, resolved) = (flags & 1 != 0, flags & 2 != 0, flags & 4 != 0);
            self.long_hits[index] = event[4] as i32;
            // A long note is gone once it is done (a balloon popped); another note once it is hit.
            self.gone[index] = if judgment == Judgment::Roll { resolved } else { !missed };
            judged.push(Judged { note: index, judgment, missed, exploded });
        }
        (Judgment::from_code(answer[16]), judged)
    }

    /// How early or late the judged presses were, as OurTaikoView_Web reports a finished replay.
    pub fn summary(&self) -> Summary {
        let numbers = call::play_summary(self.handle);
        let at = |i: usize| numbers.get(i).copied().unwrap_or(f64::NAN);
        let known = |value: f64| (!value.is_nan()).then_some(value);
        Summary { hits: at(0).max(0.0) as u32, early: at(1).max(0.0) as u32, late: at(2).max(0.0) as u32, mean_ms: known(at(3)), deviation_ms: known(at(4)) }
    }

    /// Whether a note is drawn: outside any branch, on its branch's decided route, or before
    /// the decision on the route played so far (the game's `PlaySession.IsShown`).
    pub fn is_shown(&self, note: &ChartNote, chart: &TaikoChart) -> bool {
        if note.branch_id < 0 {
            return true;
        }
        let branch = note.branch_id as usize;
        let route = self.selected[branch].unwrap_or_else(|| chart.branches[branch].resolve_route(self.forced.unwrap_or(self.current_branch)));
        note.route == route
    }
}

impl Drop for PlaySession {
    fn drop(&mut self) {
        call::play_close(self.handle);
    }
}
