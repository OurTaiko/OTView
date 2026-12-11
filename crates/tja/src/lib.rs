//! The chart model of OurTaiko's TJAParser on the Rust side: the types a parsed block is read
//! into (crates/tjaparser calls the C# library and fills them), where notes are on the lane
//! (ports of `NoteScroll` and `ScrollClockTimeline`), and the canonical text with its content
//! hash, which the wrapper's tests use to check that a chart crossed over whole.
//!
//! A Rust port of the parser itself lived here until the wrapper replaced it (commit 056c992
//! has it, with the block-by-block comparison against C#).

pub mod canonical;
pub mod chart;
pub mod number;
pub mod scroll;
pub mod song_info;

pub use chart::*;

/// Why TJAParser could not give a chart, by the exception it threw.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TjaError {
    /// C# `FormatException`: the block cannot be played as written.
    Format(String),
    /// C# `NotSupportedException`: a note the parser does not know.
    NotSupported(String),
    /// C# `ArgumentException`: an unknown side.
    Argument(String),
}

impl std::fmt::Display for TjaError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TjaError::Format(m) | TjaError::NotSupported(m) | TjaError::Argument(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for TjaError {}
