//! Course names, as TJAParser `SongInfo` reads them.

use crate::number::parse_int;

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
