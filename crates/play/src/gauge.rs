//! The soul gauge (the game's `SoulGauge.cs` and `SoulGaugeRules.cs`): OpenTaiko's normal
//! gauge, every route with its own increments from that route's note count, worked out in
//! single precision as OpenTaiko does, the gauge a 0–100 value rounded to five decimals after
//! each judgment.

use ourtaiko_tja::number::round_digits;
use ourtaiko_tja::{BranchRoute, TjaError};

pub const MAXIMUM_POINTS: i32 = 10000;
const POINTS_EPSILON: f64 = 1e-6;
/// A mine hit: four percent off, whatever the course and route.
const MINE_DAMAGE: f32 = 4.0;

/// What a chart's course and stars decide: how fast the gauge fills (the share of a route's
/// notes that, all 良, fill it, in percent), what a 不可 costs in 良 increments, and where it clears.
struct Rules {
    gauge_rate: f32,
    damage_rate: f32,
    clear_points: i32,
}

impl Rules {
    fn of(course: &str, level: i32) -> Result<Rules, TjaError> {
        let difficulty = match course.to_lowercase().as_str() {
            "easy" => 0,
            "normal" => 1,
            "hard" => 2,
            "oni" | "edit" => 3,
            _ => return Err(TjaError::NotSupported(format!("Unsupported soul gauge course: {course}"))),
        };
        // An absent or zero LEVEL clears as Oni does.
        let clear_points = if level == 0 || difficulty == 3 {
            8000
        } else if difficulty == 0 {
            6000
        } else {
            7000
        };
        // ★0–7 and ★8 forgive misses, ★9 and above do not.
        let (gauge_rate, damage_rate) = match level.max(0) {
            0..=7 => (70.7, 0.625),
            8 => (70.0, 0.625),
            _ => (75.0, 2.0),
        };
        Ok(Rules { gauge_rate, damage_rate, clear_points })
    }
}

pub struct SoulGauge {
    percent: f64,
    /// [route][良, 可, 不可], in percent.
    increments: [[f32; 3]; 3],
    clear_points: i32,
}

impl SoulGauge {
    /// A chart's gauge; `route_notes` are the judgeable notes played on Normal, Expert and Master.
    pub fn new(route_notes: [i32; 3], course: &str, level: i32) -> Result<SoulGauge, TjaError> {
        let rules = Rules::of(course, level)?;
        let volume = [1.0f32, 0.5, -rules.damage_rate.abs()];
        let mut increments = [[0f32; 3]; 3];
        // A route without notes takes the last finite route's increments ×3 (0.4 before any).
        let mut finite = 0.4f32;
        for (route, row) in increments.iter_mut().enumerate() {
            let max_combo: f32 = route_notes[route] as f32 * (rules.gauge_rate / 100.0);
            let rank: f64 = (10000.0f32 / max_combo) as f64;
            let share = rank / 100.0;
            let infinite = share.is_infinite();
            if !infinite {
                finite = share as f32;
            }
            for (j, increment) in row.iter_mut().enumerate() {
                let value: f32 = if infinite { finite * volume[j] * 3.0 } else { finite * volume[j] };
                // Truncated to four decimals.
                *increment = (value * 10000.0).trunc() / 10000.0;
            }
        }
        Ok(SoulGauge { percent: 0.0, increments, clear_points: rules.clear_points })
    }

    /// The gauge on the 10000-point scale.
    pub fn points(&self) -> f64 {
        round_digits(self.percent * 100.0, 3)
    }

    /// From 0 to 1.
    pub fn value(&self) -> f64 {
        self.percent / 100.0
    }

    /// In whole percent.
    pub fn percent(&self) -> i32 {
        (self.percent + POINTS_EPSILON).floor() as i32
    }

    pub fn clear_threshold(&self) -> f64 {
        self.clear_points as f64 / MAXIMUM_POINTS as f64
    }

    pub fn is_clear(&self) -> bool {
        self.points() >= self.clear_points as f64
    }

    pub fn is_full(&self) -> bool {
        self.points() >= MAXIMUM_POINTS as f64
    }

    fn add(&mut self, change: f32) {
        let percent = round_digits(self.percent + change as f64, 5);
        // As .NET's Math.Max(0.0, …): an emptied gauge is +0, never −0.
        self.percent = if percent <= 0.0 { 0.0 } else { percent.min(100.0) };
    }

    pub fn apply_mine(&mut self) {
        self.add(-MINE_DAMAGE);
    }

    /// Moves the gauge by a judgment's increment on a route: 0 良, 1 可, 2 不可.
    pub fn apply(&mut self, result: usize, route: BranchRoute) {
        self.add(self.increments[route as usize][result]);
    }
}
