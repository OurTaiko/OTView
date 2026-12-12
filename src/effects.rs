//! What moves after a hit, as the game's clips and paths have it (its Generated/Clips, NoteArcPath,
//! GaugeHitEffectLayout): notes flying to the soul gauge, the burst where they land, the ring and
//! the face at the judge, the points added, the numbers' stretch, the change of a branch's route.
//! Those on the chart's clock stand still while the play is paused; the numbers run on real time.

use std::f64::consts::PI;

use ourtaiko_play::{Judged, Judgment, PlaySession};
use ourtaiko_tja::{BranchRoute, NoteKind, TaikoChart};
use web_time::Instant;

/// How many of the gauge's 50 cells are lit.
pub fn cells(session: &PlaySession) -> i32 {
    ((session.gauge * 50.0).floor() as i32).clamp(0, 50)
}

/// A curve of straight pieces through (seconds, value); flat before the first and after the last.
pub fn curve(points: &[(f32, f32)], at: f32) -> f32 {
    let next = points.partition_point(|(time, _)| *time <= at);
    if next == 0 {
        return points[0].1;
    }
    let (from, a) = points[next - 1];
    points.get(next).map_or(a, |(to, b)| a + (b - a) * (at - from) / (to - from))
}

/// How far a changed number's digits grow upwards (TextStretch.anim): up for 50 ms, then down in
/// steps of 16.57 ms past its rest.
pub fn stretch(since: f32) -> f32 {
    match since {
        t if t < 0.05 => 2.0 + t * 200.0,
        t if t < 0.166 => 10.0 - 2.0 * ((t - 0.05) / 0.01657).floor(),
        _ => 0.0,
    }
}

/// The kusudama's motion (KusudamaMotion.cs), in seconds since its first hit (`shown`), its last
/// one (`hit`) and since it broke (`popped`).
pub mod ball {
    /// It drops in and settles; the counter shows from then on.
    pub const DROP: f32 = 0.33333;
    /// Broken, it stays and then fades: gone after this.
    pub const GONE: f32 = 0.816;

    fn ease_out(t: f32) -> f32 {
        t * (2.0 - t)
    }

    /// How far it has come down.
    pub fn drop(shown: f32) -> f32 {
        match shown {
            t if t <= 0.0 => 0.0,
            t if t < 0.25 => 1080.0 * ease_out(t / 0.25),
            t if t < DROP => 1080.0 - 150.0 * ((t - 0.25) / (DROP - 0.25)).powi(2),
            _ => 930.0,
        }
    }

    /// Where 連打!! is from its place: up after the drop, a little back, bobbing every second.
    pub fn caption(shown: f32) -> f32 {
        let t = shown - DROP;
        let moved = match t {
            t if t <= 0.0 => 0.0,
            t if t < 0.11667 => -420.0 * ease_out(t / 0.11667),
            t if t < 0.23334 => -420.0 + 60.0 * ease_out((t - 0.11667) / 0.11667),
            _ => -360.0,
        };
        let phase = shown.max(0.0) % 1.0;
        moved + 120.0 * if phase < 0.5 { phase } else { 1.0 - phase }
    }

    pub fn caption_alpha(shown: f32, popped: Option<f32>) -> f32 {
        ((shown - DROP) / 0.08333).clamp(0.0, 1.0).min(1.0 - popped.map_or(0.0, |t| (t / 0.2).clamp(0.0, 1.0)))
    }

    /// Each hit swells it.
    pub fn size(hit: f32) -> f32 {
        super::curve(&[(0.0, 1.0), (0.1, 1.05), (0.2, 1.05), (0.3, 1.0)], hit)
    }

    /// Which of its five pictures: whole, then opening a tenth of a second each.
    pub fn open(popped: Option<f32>) -> usize {
        popped.map_or(0, |t| ((t / 0.1).ceil().max(0.0) as usize).min(4))
    }

    pub fn alpha(popped: Option<f32>) -> f32 {
        1.0 - popped.map_or(0.0, |t| ((t - 0.666) / 0.15).clamp(0.0, 1.0))
    }
}

/// A flying note: 30 frames of 16.67 ms along a circle from the judge to the soul.
pub const ARC_SECONDS: f64 = 30.0 * 0.01667;

/// The note's centre in the lane's own coordinates, `progress` (0–1) of the way. A judge moved by
/// #JPOSSCROLL (`shift`) is where it leaves from; the displacement fades along the way.
pub fn arc(progress: f64, shift: (f64, f64)) -> (f32, f32) {
    const START: (f64, f64) = (618.0, 110.0);
    const END: (f64, f64) = (1834.0, -30.0);
    const PIVOT: (f64, f64) = (1269.22, 415.14);
    let polar = |p: (f64, f64)| ((p.0 - PIVOT.0).hypot(p.1 - PIVOT.1), (p.1 - PIVOT.1).atan2(p.0 - PIVOT.0));
    let ((from_radius, from), (to_radius, mut to)) = (polar(START), polar(END));
    if to - from > PI {
        to -= 2.0 * PI;
    } else if to - from < -PI {
        to += 2.0 * PI;
    }
    let (radius, angle) = ((from_radius + to_radius) / 2.0, from + (to - from) * progress);
    let left = 1.0 - progress;
    ((PIVOT.0 + radius * angle.cos() + shift.0 * left) as f32, (PIVOT.1 + radius * angle.sin() + shift.1 * left) as f32)
}

/// A note on its way to the gauge: its sprite in the notes' atlas.
pub struct Flying {
    pub sprite: &'static str,
    pub start: f64,
    pub shift: (f64, f64),
}

/// A hit at the judge, for the face and the ring.
pub struct Hit {
    pub good: bool,
    pub big: bool,
    pub start: f64,
}

/// A long note being hit: when its first and last hits were, and when it burst.
#[derive(Clone, Copy)]
pub struct Long {
    pub note: usize,
    pub first: f64,
    pub last: f64,
    pub popped: Option<f64>,
}

/// Six misses in a row darken the band over the lane.
const DARK_AFTER: u32 = 6;

#[derive(Default)]
pub struct Effects {
    pub flying: Vec<Flying>,
    /// The last note that reached the gauge, and when.
    pub landed: Option<(&'static str, f64)>,
    pub hit: Option<Hit>,
    /// Points added to the score, and when.
    pub additions: Vec<(i64, Instant)>,
    pub score_changed: Option<Instant>,
    pub combo_changed: Option<Instant>,
    /// The route the lane showed before this one, and when it changed.
    pub branch_changed: Option<(BranchRoute, f64)>,
    /// The balloon, the drumroll and the kusudama whose counters are up.
    pub balloon: Option<Long>,
    pub roll: Option<Long>,
    pub ball: Option<Long>,
    /// The combo last called out (50, then each hundred), and when.
    pub called: Option<(u32, f64)>,
    /// The same, until its voice has been played.
    pub unheard: Option<u32>,
    /// The gauge cell that last lit up, counted from 1, and when.
    pub cell: Option<(i32, f64)>,
    /// When the gauge became full, while it is.
    pub full_since: Option<f64>,
    missed: u32,
    /// Drumroll hits since they were last asked for.
    rolled: u32,
    cells: i32,
    score: i64,
    combo: i64,
    branch: Option<BranchRoute>,
}

impl Effects {
    /// Nothing moving, the numbers as the play has them now.
    pub fn at_rest(session: &PlaySession) -> Effects {
        Effects {
            score: session.score,
            combo: session.combo.into(),
            branch: Some(session.current_branch),
            cells: cells(session),
            full_since: session.is_gauge_full.then_some(f64::NEG_INFINITY),
            ..Effects::default()
        }
    }

    pub fn dark(&self) -> bool {
        self.missed >= DARK_AFTER
    }

    pub fn take_rolled(&mut self) -> u32 {
        std::mem::take(&mut self.rolled)
    }

    /// Starts what a judged note starts. `ka` is the drum last struck, for a roll's colour and an Ad-Lib's.
    pub fn judge(&mut self, event: &Judged, chart: &TaikoChart, session: &PlaySession, time: f64, ka: bool) {
        let note = &chart.notes[event.note];
        match event.judgment {
            Judgment::Bad => self.missed += 1,
            Judgment::Roll => {
                let long = match note.kind {
                    NoteKind::Balloon => &mut self.balloon,
                    NoteKind::Kusudama => &mut self.ball,
                    _ => {
                        self.rolled += 1;
                        &mut self.roll
                    }
                };
                let first = long.filter(|long| long.note == event.note).map_or(time, |long| long.first);
                let popped = (note.is_balloon() && session.long_hits[event.note] >= note.balloon_hits).then_some(time);
                *long = Some(Long { note: event.note, first, last: time, popped });
            }
            _ => self.missed = 0,
        }
        let good = matches!(event.judgment, Judgment::Good | Judgment::Ok);
        if good {
            let big = matches!(note.kind, NoteKind::BigDon | NoteKind::BigKa | NoteKind::Kadon);
            self.hit = Some(Hit { good: event.judgment == Judgment::Good, big, start: time });
        }
        let small = if ka { "Note2" } else { "Note1" };
        let sprite = match note.kind {
            _ if good && note.is_adlib() => small,
            NoteKind::Don if good => "Note1",
            NoteKind::Ka if good => "Note2",
            NoteKind::BigDon if good => "Note3",
            NoteKind::BigKa if good => "Note4",
            NoteKind::Kadon if good => "Note16",
            _ if event.judgment != Judgment::Roll => return,
            NoteKind::Kusudama => return,
            NoteKind::Balloon if session.long_hits[event.note] == note.balloon_hits => "Note3",
            NoteKind::Balloon => return,
            NoteKind::BigRoll => {
                if ka {
                    "Note4"
                } else {
                    "Note3"
                }
            }
            _ => small,
        };
        self.flying.push(Flying { sprite, start: time, shift: session.judge_shift });
    }

    /// After a step of the play: what changed starts moving, what is over goes.
    pub fn follow(&mut self, session: &PlaySession, time: f64) {
        let now = Instant::now();
        if session.score != self.score {
            if session.score > self.score {
                self.additions.push((session.score - self.score, now));
            }
            self.score = session.score;
            self.score_changed = Some(now);
        }
        self.additions.retain(|(_, at)| at.elapsed().as_secs_f32() < 0.4467);
        if i64::from(session.combo) != self.combo {
            self.combo = session.combo.into();
            self.combo_changed = Some(now);
            if session.combo == 50 || session.combo > 0 && session.combo.is_multiple_of(100) {
                self.called = Some((session.combo, time));
                self.unheard = Some(session.combo);
            }
        }
        let cells = cells(session);
        if cells != self.cells {
            self.cell = (cells > self.cells).then_some((cells, time));
            self.cells = cells;
        }
        self.full_since = if session.is_gauge_full { self.full_since.or(Some(time)) } else { None };
        let before = self.branch.replace(session.current_branch);
        if let Some(before) = before.filter(|before| *before != session.current_branch) {
            self.branch_changed = Some((before, time));
        }
        let landed = &mut self.landed;
        self.flying.retain(|note| {
            let flies = time - note.start < ARC_SECONDS;
            if !flies {
                *landed = Some((note.sprite, note.start + ARC_SECONDS));
            }
            flies
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_arc_leaves_the_judge_and_lands_on_the_soul() {
        // The circle is the mean of two radii, so both ends are a few pixels off, as in the game.
        let near = |a: (f32, f32), b: (f32, f32)| (a.0 - b.0).hypot(a.1 - b.1) < 8.0;
        assert!(near(arc(0.0, (0.0, 0.0)), (618.0, 110.0)), "{:?}", arc(0.0, (0.0, 0.0)));
        assert!(near(arc(1.0, (50.0, 90.0)), (1834.0, -30.0)), "{:?}", arc(1.0, (50.0, 90.0)));
        assert!(arc(0.5, (0.0, 0.0)).1 < -200.0, "it goes over the lane: {:?}", arc(0.5, (0.0, 0.0)));
    }

    #[test]
    fn curves_are_straight_between_their_points_and_flat_outside() {
        let points = [(0.0, 1.0), (1.0, 3.0), (2.0, 0.0)];
        assert_eq!([-1.0, 0.0, 0.5, 1.5, 2.0, 9.0].map(|t| curve(&points, t)), [1.0, 1.0, 2.0, 1.5, 0.0, 0.0]);
        assert_eq!([0.0, 0.051, 0.16, 0.2].map(stretch), [2.0, 10.0, -2.0, 0.0]);
    }
}
