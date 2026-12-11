//! OurTaiko's TJAParser, the C# library itself, called from Rust: the chart a block parses to,
//! its 真打 points and its content hash are exactly what the game and the servers get.
//!
//! On the desktop the library is compiled ahead of time into a shared library (dotnet/native)
//! and called through C entry points. In a browser it is a .NET wasm module the page loads
//! before the player (dotnet/wasm), reached through two functions on `globalThis`.

mod wire;

pub use ourtaiko_tja::TjaError;
pub use wire::{Block, Info, Parsed, Scoring};

#[cfg(not(target_family = "wasm"))]
mod call {
    unsafe extern "C" {
        fn ot_tja_parse(
            text: *const u8,
            text_length: i32,
            course: *const u8,
            course_length: i32,
            side: *const u8,
            side_length: i32,
            length: *mut i32,
        ) -> *mut u8;
        fn ot_tja_info(text: *const u8, text_length: i32, length: *mut i32) -> *mut u8;
        fn ot_tja_free(buffer: *mut u8);
    }

    /// The buffer a call gave, copied and given back.
    unsafe fn taken(buffer: *mut u8, length: i32) -> Vec<u8> {
        let bytes = unsafe { std::slice::from_raw_parts(buffer, length.max(0) as usize) }.to_vec();
        unsafe { ot_tja_free(buffer) };
        bytes
    }

    pub fn parse(text: &str, course: &str, side: &str) -> Vec<u8> {
        let mut length = 0;
        // SAFETY: each pointer is passed with its own length, and the library copies what it reads.
        unsafe {
            let buffer = ot_tja_parse(text.as_ptr(), text.len() as i32, course.as_ptr(), course.len() as i32, side.as_ptr(), side.len() as i32, &mut length);
            taken(buffer, length)
        }
    }

    pub fn info(text: &str) -> Vec<u8> {
        let mut length = 0;
        // SAFETY: as above.
        unsafe { taken(ot_tja_info(text.as_ptr(), text.len() as i32, &mut length), length) }
    }
}

#[cfg(target_family = "wasm")]
mod call {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoTjaParse, catch)]
        fn js_parse(text: &str, course: &str, side: &str) -> Result<Vec<u8>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoTjaInfo, catch)]
        fn js_info(text: &str) -> Result<Vec<u8>, JsValue>;
    }

    /// An error byte and a message, as the library itself would give, when the page has not
    /// loaded the parser.
    fn missing(error: JsValue) -> Vec<u8> {
        let message = format!("TJAParser is not loaded in this page: {error:?}");
        let mut bytes = vec![4];
        bytes.extend((message.len() as i32).to_le_bytes());
        bytes.extend(message.as_bytes());
        bytes
    }

    pub fn parse(text: &str, course: &str, side: &str) -> Vec<u8> {
        js_parse(text, course, side).unwrap_or_else(missing)
    }

    pub fn info(text: &str) -> Vec<u8> {
        js_info(text).unwrap_or_else(missing)
    }
}

/// Parses the block of a course (`Oni`, `3`, `Ura`…) on a side (`single`, `p1`, `p2`).
pub fn parse(text: &str, course: &str, side: &str) -> Result<Parsed, TjaError> {
    wire::read_chart(&call::parse(text, course, side))
}

/// Reads a file's header and lists its blocks.
pub fn info(text: &str) -> Result<Info, TjaError> {
    wire::read_info(&call::info(text))
}

/// Parses the block of a course that the 1P seat plays: the single one where the course has
/// it, else the P1 one (the game's SeatBlocks, as OurTaikoView_Web's bridge reads a chart).
pub fn parse_played(text: &str, course: &str) -> Result<Parsed, TjaError> {
    let wanted = ourtaiko_tja::song_info::difficulty_of(course).map(|difficulty| difficulty as i32);
    let blocks = info(text)?.blocks;
    let has = |side: &str| blocks.iter().any(|block| Some(block.difficulty) == wanted && block.side == side);
    parse(text, course, if !has("single") && has("p1") { "p1" } else { "single" })
}
