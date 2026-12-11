//! A Rust port of the play path of OurTaiko's TJAParser (C#, `../TJAParser/Runtime`): the line
//! reader, the parser, the chart model, where notes are on the lane, and the canonical text
//! with its content hash. The C# library is the reference; `tests/` compares this port with it.

pub mod canonical;
pub mod chart;
pub mod lines;
pub mod number;
pub mod parser;
pub mod scroll;
pub mod song_info;

pub use chart::*;
pub use parser::{TjaError, parse};
