//! One play of a taiko chart, judged as OurTaikoPlay judges it, in Rust: a rewrite of the game's
//! `PlaySession` and what it leans on (the soul gauge, the branch conditions, the 真打 score,
//! one seat's kusudama, the play record). The game's C# (OurTaikoPlay `Runtime/Core`) is the
//! reference; `tests/against_csharp.rs` plays the same charts with the same presses through
//! both and compares every step.
//!
//! Charts are read by TJAParser-Rust, so a program using this crate needs no .NET runtime.

pub mod gauge;
pub mod record;
pub mod session;

use ourtaiko_tja::scoring::ShinuchiScoring;
use ourtaiko_tja::{BranchRoute, TaikoChart, TjaError, canonical, lines, parser, song_info};

pub use record::Record;
pub use session::{Face, Judged, Judgment, PlaySession, Summary};

/// A block of a file, read and ready to be played.
#[derive(Clone, Debug)]
pub struct Loaded {
    pub chart: TaikoChart,
    pub scoring: ShinuchiScoring,
    /// The content hash (`v2:` + SHA-256 of the canonical text) of the block as written: a
    /// recorded play's options do not change it.
    pub hash: String,
    /// The recorded play the chart was read for and a play of it shows.
    pub record: Option<Record>,
}

/// The file's header fields a player needs beside the chart.
#[derive(Clone, Debug, Default)]
pub struct Header {
    pub title: String,
    pub wave: String,
}

pub fn header(text: &str) -> Result<Header, TjaError> {
    let info = song_info::read(&lines::read(text))?;
    Ok(Header { title: info.title, wave: info.wave })
}

/// Reads the block of a course (`Oni`, `3`, `Ura`…) that the 1P seat plays: the single one
/// where the course has it, else the P1 one (the game's SeatBlocks).
pub fn load(text: &str, course: &str) -> Result<Loaded, TjaError> {
    let lines = lines::read(text);
    let wanted = song_info::difficulty_of(course);
    let blocks = song_info::read(&lines)?.blocks;
    let has = |side: &str| blocks.iter().any(|block| Some(block.difficulty) == wanted && block.side == side);
    let side = if !has("single") && has("p1") { "p1" } else { "single" };
    let chart = parser::parse_lines(text, &lines, course, side)?;
    let scoring = ShinuchiScoring::of(&chart).ok_or_else(|| TjaError::Argument(format!("Unsupported course '{}'.", chart.course)))?;
    Ok(Loaded { hash: canonical::hash(&chart), scoring, chart, record: None })
}

/// The block `load` reads, as a recorded play had it (the game's `Online.PlayRecord` as JSON,
/// version 1 or 2): its options applied to the chart. A play opened from it shows the record.
/// A record that cannot be read is an `Argument` error.
pub fn load_replay(text: &str, course: &str, replay: &str) -> Result<Loaded, TjaError> {
    let record = Record::read(replay).ok_or_else(|| TjaError::Argument("The recorded play cannot be read.".into()))?;
    let mut loaded = load(text, course)?;
    record.apply(&mut loaded.chart);
    loaded.scoring = ShinuchiScoring::of(&loaded.chart).expect("the course was scored before");
    loaded.record = Some(record);
    Ok(loaded)
}

impl Loaded {
    /// Opens a play: on a fixed route as practice does, or by the chart's own branch conditions
    /// without one; a recorded play always by the conditions. `rate` is the playback rate.
    pub fn play(&self, forced: Option<BranchRoute>, rate: f64) -> Result<PlaySession, TjaError> {
        match &self.record {
            Some(record) => PlaySession::replay(self.chart.clone(), record.clone(), rate),
            None => PlaySession::new(self.chart.clone(), forced, rate),
        }
    }

    /// A practice attempt from a chart time: nothing before it is judged or counted, and a
    /// drumroll it falls in counts from there. A recorded play is opened from its beginning
    /// instead, and judged up to wherever it is advanced to.
    pub fn practice(&self, start: f64, forced: Option<BranchRoute>, rate: f64) -> Result<PlaySession, TjaError> {
        match &self.record {
            Some(_) => self.play(forced, rate),
            None => PlaySession::practice_at(self.chart.clone(), start, forced, rate),
        }
    }
}
