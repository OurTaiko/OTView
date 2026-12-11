//! OurTaiko's TJAParser, the C# library itself, called from Rust: the chart a block parses to,
//! its 真打 points and its content hash are exactly what the game and the servers get.
//!
//! On the desktop the library is compiled ahead of time into a shared library (dotnet/native)
//! and called through C entry points. In a browser it is a .NET wasm module the page loads
//! before the player (dotnet/wasm), reached through two functions on `globalThis`.

mod play;
mod wire;

pub use ourtaiko_tja::TjaError;
pub use play::{Judged, Judgment, PlaySession, Summary};
pub use wire::{Block, Info, Parsed, Scoring};

#[cfg(not(target_family = "wasm"))]
mod call {
    /// Runs a call into the C# library with the caller's floating-point registers kept.
    ///
    /// The library (.NET NativeAOT 10) does not always keep d8–d15 on arm64, which the C ABI
    /// says a callee keeps: after a call in which an exception was thrown and caught (a chart
    /// that does not parse), d8 came back changed, and a loop on this side that kept a value
    /// there went wrong (tests/registers.rs shows it). So they are saved and put back around
    /// every call, in one piece of assembly so that nothing of ours runs in between.
    #[cfg(target_arch = "aarch64")]
    fn guarded<R>(call: impl FnOnce() -> R) -> R {
        extern "C" fn run<F: FnOnce() -> R, R>(slot: *mut (Option<F>, Option<R>)) {
            // SAFETY: `slot` is the pair below, alive for the whole call.
            let slot = unsafe { &mut *slot };
            slot.1 = slot.0.take().map(|call| call());
        }
        fn pair<F: FnOnce() -> R, R>(call: F) -> ((Option<F>, Option<R>), extern "C" fn(*mut (Option<F>, Option<R>))) {
            ((Some(call), None), run::<F, R>)
        }
        let (mut slot, run) = pair(call);
        // SAFETY: the block calls `run(&mut slot)` as a C function, keeps the stack aligned,
        // and puts back what it saved; everything a C call may change is declared.
        unsafe {
            std::arch::asm!(
                "sub sp, sp, #80",
                "stp d8, d9, [sp, #0]",
                "stp d10, d11, [sp, #16]",
                "stp d12, d13, [sp, #32]",
                "stp d14, d15, [sp, #48]",
                "str x30, [sp, #64]",
                "blr x9",
                "ldp d8, d9, [sp, #0]",
                "ldp d10, d11, [sp, #16]",
                "ldp d12, d13, [sp, #32]",
                "ldp d14, d15, [sp, #48]",
                "ldr x30, [sp, #64]",
                "add sp, sp, #80",
                in("x0") &mut slot,
                in("x9") run,
                clobber_abi("C"),
            );
        }
        slot.1.expect("the call ran")
    }

    /// Other processors: no such loss has been seen (and none has been looked for).
    #[cfg(not(target_arch = "aarch64"))]
    fn guarded<R>(call: impl FnOnce() -> R) -> R {
        call()
    }

    unsafe extern "C" {
        fn ot_tja_parse(
            text: *const u8,
            text_length: i32,
            course: *const u8,
            course_length: i32,
            side: *const u8,
            side_length: i32,
            replay: *const u8,
            replay_length: i32,
            length: *mut i32,
        ) -> *mut u8;
        fn ot_tja_info(text: *const u8, text_length: i32, length: *mut i32) -> *mut u8;
        fn ot_tja_free(buffer: *mut u8);
        fn ot_play_open(
            text: *const u8,
            text_length: i32,
            course: *const u8,
            course_length: i32,
            side: *const u8,
            side_length: i32,
            route: i32,
            rate: f64,
            start: f64,
            replay: *const u8,
            replay_length: i32,
            length: *mut i32,
        ) -> *mut u8;
        fn ot_play_summary(handle: i32, length: *mut i32) -> *mut f64;
        fn ot_play_advance(handle: i32, time: f64, auto: i32, length: *mut i32) -> *mut f64;
        fn ot_play_hit(handle: i32, ka: i32, time: f64, length: *mut i32) -> *mut f64;
        fn ot_play_close(handle: i32);
        fn ot_numbers_free(buffer: *mut f64);
    }

    /// The numbers a step gave, copied and given back.
    unsafe fn numbers(buffer: *mut f64, length: i32) -> Vec<f64> {
        let numbers = unsafe { std::slice::from_raw_parts(buffer, length.max(0) as usize) }.to_vec();
        unsafe { ot_numbers_free(buffer) };
        numbers
    }

    pub fn play_open(text: &str, course: &str, side: &str, route: i32, rate: f64, start: f64, replay: &str) -> Vec<u8> {
        guarded(|| {
            let mut length = 0;
            // SAFETY: each pointer is passed with its own length, and the library copies what it reads.
            unsafe {
                let (t, c, s) = ((text.as_ptr(), text.len() as i32), (course.as_ptr(), course.len() as i32), (side.as_ptr(), side.len() as i32));
                let buffer = ot_play_open(t.0, t.1, c.0, c.1, s.0, s.1, route, rate, start, replay.as_ptr(), replay.len() as i32, &mut length);
                taken(buffer, length)
            }
        })
    }

    pub fn play_advance(handle: i32, time: f64, auto: bool) -> Vec<f64> {
        guarded(|| {
            let mut length = 0;
            // SAFETY: the library answers with a buffer of `length` numbers.
            unsafe { numbers(ot_play_advance(handle, time, auto as i32, &mut length), length) }
        })
    }

    pub fn play_hit(handle: i32, ka: bool, time: f64) -> Vec<f64> {
        guarded(|| {
            let mut length = 0;
            // SAFETY: as above.
            unsafe { numbers(ot_play_hit(handle, ka as i32, time, &mut length), length) }
        })
    }

    pub fn play_summary(handle: i32) -> Vec<f64> {
        guarded(|| {
            let mut length = 0;
            // SAFETY: as above.
            unsafe { numbers(ot_play_summary(handle, &mut length), length) }
        })
    }

    pub fn play_close(handle: i32) {
        guarded(|| {
            // SAFETY: closing a handle twice, or one never opened, does nothing.
            unsafe { ot_play_close(handle) }
        })
    }

    /// The buffer a call gave, copied and given back.
    unsafe fn taken(buffer: *mut u8, length: i32) -> Vec<u8> {
        let bytes = unsafe { std::slice::from_raw_parts(buffer, length.max(0) as usize) }.to_vec();
        unsafe { ot_tja_free(buffer) };
        bytes
    }

    pub fn parse(text: &str, course: &str, side: &str, replay: &str) -> Vec<u8> {
        guarded(|| {
            let mut length = 0;
            // SAFETY: each pointer is passed with its own length, and the library copies what it reads.
            unsafe {
                let (t, c, s) = ((text.as_ptr(), text.len() as i32), (course.as_ptr(), course.len() as i32), (side.as_ptr(), side.len() as i32));
                let buffer = ot_tja_parse(t.0, t.1, c.0, c.1, s.0, s.1, replay.as_ptr(), replay.len() as i32, &mut length);
                taken(buffer, length)
            }
        })
    }

    pub fn info(text: &str) -> Vec<u8> {
        guarded(|| {
            let mut length = 0;
            // SAFETY: as above.
            unsafe { taken(ot_tja_info(text.as_ptr(), text.len() as i32, &mut length), length) }
        })
    }
}

#[cfg(target_family = "wasm")]
mod call {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoTjaParse, catch)]
        fn js_parse(text: &str, course: &str, side: &str, replay: &str) -> Result<Vec<u8>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoTjaInfo, catch)]
        fn js_info(text: &str) -> Result<Vec<u8>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoPlayOpen, catch)]
        fn js_play_open(text: &str, course: &str, side: &str, route: i32, rate: f64, start: f64, replay: &str) -> Result<Vec<u8>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoPlaySummary, catch)]
        fn js_play_summary(handle: i32) -> Result<Vec<f64>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoPlayAdvance, catch)]
        fn js_play_advance(handle: i32, time: f64, auto: bool) -> Result<Vec<f64>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoPlayHit, catch)]
        fn js_play_hit(handle: i32, ka: bool, time: f64) -> Result<Vec<f64>, JsValue>;
        #[wasm_bindgen(js_namespace = globalThis, js_name = ourtaikoPlayClose, catch)]
        fn js_play_close(handle: i32) -> Result<(), JsValue>;
    }

    pub fn play_open(text: &str, course: &str, side: &str, route: i32, rate: f64, start: f64, replay: &str) -> Vec<u8> {
        js_play_open(text, course, side, route, rate, start, replay).unwrap_or_else(missing)
    }

    pub fn play_summary(handle: i32) -> Vec<f64> {
        js_play_summary(handle).unwrap_or_default()
    }

    pub fn play_advance(handle: i32, time: f64, auto: bool) -> Vec<f64> {
        js_play_advance(handle, time, auto).unwrap_or_default()
    }

    pub fn play_hit(handle: i32, ka: bool, time: f64) -> Vec<f64> {
        js_play_hit(handle, ka, time).unwrap_or_default()
    }

    pub fn play_close(handle: i32) {
        let _ = js_play_close(handle);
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

    pub fn parse(text: &str, course: &str, side: &str, replay: &str) -> Vec<u8> {
        js_parse(text, course, side, replay).unwrap_or_else(missing)
    }

    pub fn info(text: &str) -> Vec<u8> {
        js_info(text).unwrap_or_else(missing)
    }
}

/// Parses the block of a course (`Oni`, `3`, `Ura`…) on a side (`single`, `p1`, `p2`).
pub fn parse(text: &str, course: &str, side: &str) -> Result<Parsed, TjaError> {
    parse_with(text, course, side, "")
}

fn parse_with(text: &str, course: &str, side: &str, replay: &str) -> Result<Parsed, TjaError> {
    let mut parsed = wire::read_chart(&call::parse(text, course, side, replay))?;
    parsed.replay = replay.to_string();
    parsed.course = course.to_string();
    parsed.side = side.to_string();
    parsed.source = text.to_string();
    Ok(parsed)
}

/// Reads a file's header and lists its blocks.
pub fn info(text: &str) -> Result<Info, TjaError> {
    wire::read_info(&call::info(text))
}

/// Parses the block of a course that the 1P seat plays: the single one where the course has
/// it, else the P1 one (the game's SeatBlocks, as OurTaikoView_Web's bridge reads a chart).
pub fn parse_played(text: &str, course: &str) -> Result<Parsed, TjaError> {
    parse_with(text, course, played_side(text, course)?, "")
}

/// The block `parse_played` reads, as a recorded play had it (the game's `Online.PlayRecord` as
/// JSON, version 1 or 2): its options applied to the chart. A play opened from it shows the
/// record: its presses judged as the play reaches them, the branches by the chart's conditions.
/// A record that cannot be read is an `Argument` error.
pub fn parse_replay(text: &str, course: &str, replay: &str) -> Result<Parsed, TjaError> {
    if replay.trim().is_empty() {
        return Err(TjaError::Argument("The recorded play cannot be read.".into()));
    }
    parse_with(text, course, played_side(text, course)?, replay)
}

fn played_side(text: &str, course: &str) -> Result<&'static str, TjaError> {
    let wanted = ourtaiko_tja::song_info::difficulty_of(course).map(|difficulty| difficulty as i32);
    let blocks = info(text)?.blocks;
    let has = |side: &str| blocks.iter().any(|block| Some(block.difficulty) == wanted && block.side == side);
    Ok(if !has("single") && has("p1") { "p1" } else { "single" })
}

impl Parsed {
    /// Opens a play of the block: on a fixed route as practice does, or by the chart's own
    /// branch conditions without one. `rate` is the playback rate.
    pub fn play(&self, forced: Option<ourtaiko_tja::BranchRoute>, rate: f64) -> Result<PlaySession, TjaError> {
        PlaySession::open(&self.source, &self.course, &self.side, &self.chart, forced, rate, None, &self.replay)
    }

    /// A practice attempt from a chart time (the game's `PlaySession.PracticeAt`): nothing before
    /// it is judged or counted, and a drumroll it falls in counts from there.
    pub fn practice(&self, start: f64, forced: Option<ourtaiko_tja::BranchRoute>, rate: f64) -> Result<PlaySession, TjaError> {
        PlaySession::open(&self.source, &self.course, &self.side, &self.chart, forced, rate, Some(start), &self.replay)
    }
}
