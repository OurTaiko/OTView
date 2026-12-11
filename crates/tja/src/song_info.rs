//! The block list of a file: a port of the part of TJAParser `Runtime/SongInfo.cs` that the
//! content hash and a player need (every `#START` block with its course and side, and the
//! headers a player reads). Titles by language, makers and the other header fields are not ported.

use crate::lines::{LineKind, TjaLine};
use crate::number::{parse_int, tja_number};
use crate::parser::{TjaError, has_note, side_of_start};

/// TJA COURSE names of Easy..Ura, as charts, scores and servers spell them.
pub const COURSE_NAMES: [&str; 5] = ["Easy", "Normal", "Hard", "Oni", "Edit"];

/// The difficulty (0 Easy … 4 Ura/Edit) a COURSE value names, if it names one.
pub fn difficulty_of(course: &str) -> Option<usize> {
    let value = course.trim().split('_').next().unwrap_or("");
    if let Some(n) = parse_int(value) {
        return if (0..COURSE_NAMES.len() as i32).contains(&n) { Some(n as usize) } else { None };
    }
    if value.eq_ignore_ascii_case("Ura") {
        return Some(4);
    }
    COURSE_NAMES.iter().position(|name| value.eq_ignore_ascii_case(name))
}

/// One `#START` block of a file, in file order.
#[derive(Clone, Debug)]
pub struct TjaBlock {
    pub line: u32,
    /// COURSE as written, passed back to `parser::parse`.
    pub course: String,
    pub difficulty: usize,
    pub side: &'static str,
    pub level: i32,
    pub is_branching: bool,
    pub has_notes: bool,
}

#[derive(Clone, Debug, Default)]
pub struct SongInfo {
    pub title: String,
    pub subtitle: String,
    pub wave: String,
    pub movie: String,
    pub movie_offset: f64,
    pub bpm: f64,
    pub offset: f64,
    pub blocks: Vec<TjaBlock>,
}

pub fn read(lines: &[TjaLine]) -> Result<SongInfo, TjaError> {
    // Whole-file checks first: an unsupported course anywhere stops the read.
    for line in lines {
        if line.kind == LineKind::Header && line.key == "COURSE" && difficulty_of(&line.value).is_none() {
            return Err(TjaError::Format(format!("Unsupported COURSE '{}' (line {}).", line.value, line.line)));
        }
    }
    let mut info = SongInfo { title: "Untitled".into(), bpm: 120.0, ..Default::default() };
    let mut course = "Oni".to_string();
    let mut level = 0;
    for line in lines {
        match line.kind {
            LineKind::Start => {
                if !matches!(line.value.as_str(), "" | "P1" | "P2") {
                    return Err(TjaError::Format(format!("#START takes P1 or P2, not '{}' (line {}).", line.value, line.line)));
                }
                let difficulty = difficulty_of(&course).expect("checked above");
                let side = side_of_start(&line.value);
                if let Some(twice) = info.blocks.iter().find(|b| b.difficulty == difficulty && b.side == side) {
                    return Err(TjaError::Format(format!("{}/{} is written twice (lines {} and {}).", COURSE_NAMES[difficulty], side, twice.line, line.line)));
                }
                info.blocks.push(TjaBlock { line: line.line, course: course.clone(), difficulty, side, level, is_branching: false, has_notes: false });
            }
            LineKind::Body => {
                let block = info.blocks.last_mut().expect("a body line follows a #START");
                if line.text.len() >= 12 && line.text.as_bytes()[..12].eq_ignore_ascii_case(b"#BRANCHSTART") {
                    block.is_branching = true;
                } else if !line.text.starts_with('#') && has_note(&line.text) {
                    block.has_notes = true;
                }
            }
            LineKind::Header => {
                let value = &line.value;
                match line.key.as_str() {
                    "TITLE" => info.title = value.clone(),
                    "SUBTITLE" => info.subtitle = value.trim_start_matches(['-', '+']).to_string(),
                    "WAVE" => info.wave = value.clone(),
                    "BGMOVIE" => info.movie = value.clone(),
                    "MOVIEOFFSET" => info.movie_offset = tja_number(value).unwrap_or(0.0),
                    "BPM" => info.bpm = tja_number(value).unwrap_or(info.bpm),
                    "OFFSET" => info.offset = tja_number(value).unwrap_or(0.0),
                    "COURSE" => {
                        course = value.clone();
                        level = 0;
                    }
                    "LEVEL" => level = tja_number(value).unwrap_or(0.0) as i32,
                    _ => {}
                }
            }
            LineKind::End | LineKind::Other => {}
        }
    }
    Ok(info)
}
