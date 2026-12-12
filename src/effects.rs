//! What moves after a hit, as the game's clips and paths have it (its Generated/Clips, NoteArcPath,
//! GaugeHitEffectLayout): notes flying to the soul gauge, the burst where they land, the ring and
//! the face at the judge, the points added, the numbers' stretch, the change of a branch's route.
//! Those on the chart's clock stand still while the play is paused; the numbers run on real time.

use std::f64::consts::PI;

use ourtaiko_play::{Judged, Judgment, PlaySession};
use ourtaiko_tja::{BranchRoute, NoteKind, TaikoChart};
use web_time::Instant;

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
    score: i64,
    combo: i64,
    branch: Option<BranchRoute>,
}

impl Effects {
    /// Nothing moving, the numbers as the play has them now.
    pub fn at_rest(session: &PlaySession) -> Effects {
        Effects { score: session.score, combo: session.combo.into(), branch: Some(session.current_branch), ..Effects::default() }
    }

    /// Starts what a judged note starts. `ka` is the drum last struck, for a roll's colour and an Ad-Lib's.
    pub fn judge(&mut self, event: &Judged, chart: &TaikoChart, session: &PlaySession, time: f64, ka: bool) {
        let note = &chart.notes[event.note];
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
        }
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
