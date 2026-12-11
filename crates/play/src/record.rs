//! A recorded play (the game's `Online.PlayRecord`, version 1 or 2), read from its JSON with the
//! game's limits (`PlayRecord.FromJson`) and put back on a chart as `ChartModifiers.Apply(chart,
//! record)` does.

use ourtaiko_tja::{NoteKind, TaikoChart};
use serde_json::Value;

const MAX_INPUTS: usize = 100000;
const MAX_FLIPPED: usize = 100000;
const MAX_TIME_MS: f64 = 86400000.0;
const DEFAULT_SPEED: i64 = 10;

#[derive(Clone, Debug, Default)]
pub struct Record {
    /// Judged chart time in ms and the type: 0 left ka, 1 left don, 2 right don, 3 right ka.
    pub inputs: Vec<(f64, u8)>,
    /// The scroll speed in tenths (10 = ×1.0).
    pub speed: i64,
    pub inverse: bool,
    pub display: bool,
    /// The notes ランダム changed the colour of: indexes into the chart's notes, ascending.
    pub flipped: Vec<usize>,
}

/// A whole number written as one (1, not 1.0), within the limits.
fn int(value: Option<&Value>, minimum: i64, maximum: i64) -> Option<i64> {
    let number = value?.as_number()?;
    if number.is_f64() {
        return None;
    }
    number.as_i64().filter(|n| (minimum..=maximum).contains(n))
}

impl Record {
    /// The record, or None for anything the game would refuse.
    pub fn read(json: &str) -> Option<Record> {
        if json.trim().is_empty() || json.len() > 8 * 1024 * 1024 {
            return None;
        }
        let root: Value = serde_json::from_str(json).ok()?;
        let o = root.as_object()?;
        let version = int(o.get("version"), 1, 2)?;
        int(o.get("audio_offset_ms"), i32::MIN as i64, i32::MAX as i64)?;
        int(o.get("visual_offset_ms"), i32::MIN as i64, i32::MAX as i64)?;
        let inputs = o.get("inputs")?.as_array().filter(|inputs| inputs.len() <= MAX_INPUTS)?;
        let mut record = Record { speed: DEFAULT_SPEED, ..Record::default() };
        for item in inputs {
            let pair = item.as_array().filter(|pair| pair.len() == 2)?;
            let ms = pair[0].as_number()?.as_f64().filter(|ms| ms.is_finite() && ms.abs() <= MAX_TIME_MS)?;
            record.inputs.push((ms, int(pair.get(1), 0, 3)? as u8));
        }
        if version == 1 {
            return Some(record);
        }
        let options = o.get("options")?.as_object()?;
        record.speed = int(options.get("speed"), 1, 40)?;
        int(options.get("random"), 0, 2)?;
        record.inverse = options.get("inverse")?.as_bool()?;
        record.display = options.get("display")?.as_bool()?;
        let flipped = options.get("flipped")?.as_array().filter(|flipped| flipped.len() <= MAX_FLIPPED)?;
        let mut last = -1i64;
        for item in flipped {
            last = int(Some(item), last + 1, i32::MAX as i64)?;
            record.flipped.push(last as usize);
        }
        Some(record)
    }

    /// The chart as it was played: ドロン, あべこべ, ランダム's flips as they fell, the scroll speed.
    pub fn apply(&self, chart: &mut TaikoChart) {
        let swap = |kind: NoteKind| match kind {
            NoteKind::Don => NoteKind::Ka,
            NoteKind::Ka => NoteKind::Don,
            NoteKind::BigDon => NoteKind::BigKa,
            NoteKind::BigKa => NoteKind::BigDon,
            other => other,
        };
        let speed = self.speed as f64 / DEFAULT_SPEED as f64;
        let mut flipped = self.flipped.iter().peekable();
        for (i, note) in chart.notes.iter_mut().enumerate() {
            if self.display {
                note.display = false;
            }
            if self.inverse {
                note.kind = swap(note.kind);
            }
            if flipped.next_if_eq(&&i).is_some() {
                note.kind = swap(note.kind);
            }
            note.scroll_x *= speed;
        }
        for bar in &mut chart.bars {
            bar.scroll_x *= speed;
        }
        ourtaiko_tja::moji::assign(chart);
    }
}
