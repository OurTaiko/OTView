//! One play of a chart: a reduced port of OurTaikoPlay `Runtime/Core/PlaySession.cs`.
//!
//! Ported as written: the judge windows, which note a press goes to (the front of its colour's
//! lane, yielding to the next once past 可), missed notes, long-note hits and autoplay's pacing.
//! The score adds up TJAParser's 真打 points. Not ported yet: branch conditions (a fixed route is
//! played, as in practice), the soul gauge, the Kadon's two colours (either colour hits it once), Ad-Libs and mines (they pass
//! unjudged), kusudama sharing, the judge offset, practice starts and the playback rate.

use ourtaiko_tja::{BranchRoute, ChartNote, TaikoChart};
use tjaparser::Scoring;

pub const GOOD_WINDOW: f64 = 0.0250250015258789;
pub const OK_WINDOW: f64 = 0.0750750045776367;
pub const BAD_WINDOW: f64 = 0.108441665649414;
pub const AUTO_ROLL_RATE: f64 = 30.0;
pub const AUTO_BALLOON_MAX_RATE: f64 = 60.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Judgment {
    Good,
    Ok,
    Bad,
    Roll,
}

/// A note that got a result, or a hit on a long note.
#[derive(Clone, Copy, Debug)]
pub struct Judged {
    pub note: usize,
    pub judgment: Judgment,
    /// Nobody pressed: the window passed.
    pub missed: bool,
}

pub struct PlaySession {
    pub chart: TaikoChart,
    scoring: Scoring,
    route: BranchRoute,
    good_window: f64,
    ok_window: f64,
    bad_window: f64,
    pub resolved: Vec<bool>,
    /// Normal notes judged 不可 because the window passed without a hit: they scroll on.
    pub missed: Vec<bool>,
    pub long_hits: Vec<i32>,
    head: usize,
    pending: Vec<usize>,
    pub good: u32,
    pub ok: u32,
    pub bad: u32,
    pub rolls: u32,
    /// 良 and 可 at the chart's points, and every long-note hit.
    pub score: i64,
    pub combo: u32,
    pub max_combo: u32,
    /// What happened since the caller last took them.
    pub events: Vec<Judged>,
}

impl PlaySession {
    pub fn new(chart: TaikoChart, scoring: Scoring, route: BranchRoute) -> Self {
        // The course's own windows: かんたん and ふつう are wider.
        let (good_window, ok_window, bad_window) = if chart.course == "Easy" || chart.course == "Normal" {
            (0.0417083358764648, 0.108441665649414, 0.125125)
        } else {
            (GOOD_WINDOW, OK_WINDOW, BAD_WINDOW)
        };
        let count = chart.notes.len();
        PlaySession {
            chart,
            scoring,
            route,
            good_window,
            ok_window,
            bad_window,
            resolved: vec![false; count],
            missed: vec![false; count],
            long_hits: vec![0; count],
            head: 0,
            pending: Vec::new(),
            good: 0,
            ok: 0,
            bad: 0,
            rolls: 0,
            score: 0,
            combo: 0,
            max_combo: 0,
            events: Vec::new(),
        }
    }

    /// Whether a note is played: outside any branch, or on the fixed route.
    pub fn is_active(&self, note: &ChartNote) -> bool {
        note.branch_id < 0 || note.route == self.chart.branches[note.branch_id as usize].resolve_route(self.route)
    }

    fn is_pending(&self, i: usize) -> bool {
        !self.resolved[i] && self.is_active(&self.chart.notes[i])
    }

    /// Brings the play up to a chart time: the notes whose window passed are judged, and with
    /// `auto` the notes are struck by autoplay.
    pub fn advance(&mut self, time: f64, auto: bool) {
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

    /// Whether the note may still need a later visit.
    fn advance_note(&mut self, i: usize, time: f64, auto: bool) -> bool {
        if self.resolved[i] || !self.is_active(&self.chart.notes[i]) {
            return false;
        }
        let note = &self.chart.notes[i];
        let (note_time, end_time, is_long) = (note.time, note.end_time, note.is_long());
        if note_time > time {
            return true;
        }
        if is_long {
            if auto {
                let expected = auto_long_hits(note, time);
                while !self.resolved[i] && self.long_hits[i] < expected {
                    self.hit_long(i);
                }
            }
            if time > end_time {
                self.resolved[i] = true;
            }
        } else if note.is_adlib() || note.is_mine() {
            // Left alone: it just goes once its 可 window has passed.
            if time - note_time > self.ok_window {
                self.resolved[i] = true;
            }
        } else if auto {
            self.resolve(i, Judgment::Good, false);
        } else if time - note_time > self.bad_window {
            self.resolve(i, Judgment::Bad, true);
        }
        !self.resolved[i]
    }

    /// A press of don or ka at a chart time, after advancing the play to it. None for an empty hit.
    pub fn hit(&mut self, ka: bool, time: f64) -> Option<Judgment> {
        self.advance(time, false);
        // Don and ka are separate lanes: a press judges the front of its own colour's lane.
        let mut target = self.next_in_lane(ka, 0);
        if let Some(front) = target
            && time > self.chart.notes[front].time + self.ok_window
        {
            // A front note already past 可 yields to the next note of its lane once that one is
            // within 可, unless any other pending note lies between them.
            if let Some(next) = self.next_in_lane(ka, front + 1)
                && time > self.chart.notes[next].time - self.ok_window
                && !(front + 1..next).any(|i| self.is_pending(i))
            {
                target = Some(next);
            }
        }
        if let Some(target) = target {
            let delta = (self.chart.notes[target].time - time).abs();
            if delta <= self.bad_window {
                let result = if delta <= self.good_window {
                    Judgment::Good
                } else if delta <= self.ok_window {
                    Judgment::Ok
                } else {
                    Judgment::Bad
                };
                self.resolve(target, result, false);
                return Some(result);
            }
        }
        let roll = self.pending.iter().copied().chain(self.head..self.chart.notes.len()).take_while(|i| self.chart.notes[*i].time <= time).find(|i| {
            let n = &self.chart.notes[*i];
            self.is_pending(*i) && n.is_long() && time <= n.end_time && (!n.is_balloon() || !ka)
        })?;
        self.hit_long(roll);
        Some(Judgment::Roll)
    }

    /// Earliest pending don (`ka` false) or ka note from index `start`; big notes share the lane.
    fn next_in_lane(&self, ka: bool, start: usize) -> Option<usize> {
        let lane = |i: &usize| {
            let n = &self.chart.notes[*i];
            self.is_pending(*i) && !n.is_long() && !n.is_adlib() && !n.is_mine() && (n.is_ka() == ka || n.is_kadon())
        };
        self.pending.iter().copied().filter(|i| *i >= start).find(lane).or_else(|| (start.max(self.head)..self.chart.notes.len()).find(lane))
    }

    fn hit_long(&mut self, i: usize) {
        self.long_hits[i] += 1;
        self.rolls += 1;
        self.score += self.scoring.long_hit_points as i64;
        let note = &self.chart.notes[i];
        if note.is_balloon() && self.long_hits[i] == note.balloon_hits {
            self.resolved[i] = true;
        }
        self.events.push(Judged { note: i, judgment: Judgment::Roll, missed: false });
    }

    fn resolve(&mut self, i: usize, result: Judgment, missed: bool) {
        self.resolved[i] = true;
        self.missed[i] = missed;
        match result {
            Judgment::Bad => {
                self.bad += 1;
                self.combo = 0;
            }
            _ => {
                if result == Judgment::Good {
                    self.good += 1;
                    self.score += self.scoring.good_points as i64;
                } else {
                    self.ok += 1;
                    self.score += self.scoring.ok_points as i64;
                }
                self.combo += 1;
                self.max_combo = self.max_combo.max(self.combo);
            }
        }
        self.events.push(Judged { note: i, judgment: result, missed });
    }
}

/// Autoplay strikes a drumroll AUTO_ROLL_RATE times a second from its start, the first hit on
/// the start; a balloon evenly so that its last needed hit lands on the tail, but never faster
/// than AUTO_BALLOON_MAX_RATE.
fn auto_long_rate(note: &ChartNote) -> f64 {
    if !note.is_balloon() || note.balloon_hits <= 1 {
        return AUTO_ROLL_RATE;
    }
    let length = note.end_time - note.time;
    if length <= 0.0 { AUTO_BALLOON_MAX_RATE } else { AUTO_BALLOON_MAX_RATE.min((note.balloon_hits - 1) as f64 / length) }
}

fn auto_long_hits(note: &ChartNote, time: f64) -> i32 {
    // The epsilon keeps a hit due exactly on a time (the tail above all) from rounding away.
    ((time.min(note.end_time) - note.time).max(0.0) * auto_long_rate(note) + 1e-9) as i32 + 1
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(body: &str) -> PlaySession {
        let text = format!("BPM:120\nCOURSE:Oni\nBALLOON:4\n#START\n{body}\n#END\n");
        let parsed = tjaparser::parse(&text, "Oni", "single").unwrap();
        PlaySession::new(parsed.chart, parsed.scoring, BranchRoute::Normal)
    }

    #[test]
    fn autoplay_hits_everything_good() {
        let mut s = session("1212,\n5008,\n7008,");
        s.advance(100.0, true);
        assert_eq!((s.good, s.ok, s.bad, s.max_combo), (4, 0, 0, 4));
        // Four 良 at the chart's points and 100 for each of the 46 + 4 long-note hits.
        assert_eq!(s.score, 4 * s.scoring.good_points as i64 + 5000);
        // A drumroll of 1.5 s at 30 a second, the first hit on its start; then the balloon's 4.
        assert_eq!(s.long_hits[4], 46);
        assert_eq!(s.long_hits[5], 4);
        assert!(s.resolved.iter().all(|r| *r));
    }

    #[test]
    fn presses_are_judged_by_window_and_colour() {
        // Notes at 0, 0.5, 1.0 and 1.5 s: don, ka, don, ka.
        let mut s = session("1212,");
        assert_eq!(s.hit(false, 0.02), Some(Judgment::Good));
        // The wrong colour near the ka is an empty hit; the right one, 60 ms late, is 可.
        assert_eq!(s.hit(false, 0.5), None);
        assert_eq!(s.hit(true, 0.56), Some(Judgment::Ok));
        // 100 ms early is 不可 and breaks the combo.
        assert_eq!(s.hit(false, 0.9), Some(Judgment::Bad));
        assert_eq!(s.combo, 0);
        // Nobody hits the last one: it is missed once its window has passed.
        s.advance(2.0, false);
        assert_eq!((s.good, s.ok, s.bad), (1, 1, 2));
        assert!(s.events.last().unwrap().missed);
    }
}
