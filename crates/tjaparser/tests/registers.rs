//! Whether a call into the C# library keeps the registers the C ABI says a callee keeps
//! (x19–x28 and the low halves of v8–v15 on arm64).
#![cfg(target_arch = "aarch64")]

use std::arch::asm;
use std::path::Path;
use std::sync::OnceLock;

static TEXT: OnceLock<String> = OnceLock::new();

extern "C" fn call_parser() {
    let outcome = tjaparser::parse(TEXT.get().unwrap(), "Oni", "p1");
    std::hint::black_box(outcome.is_ok());
}

/// Fills the callee-saved registers with marks, makes the call, and reads them back.
fn registers_after_call() -> [u64; 18] {
    let mut after = [0u64; 18];
    unsafe {
        asm!(
            "sub sp, sp, #176",
            "stp x19, x20, [sp, #0]", "stp x21, x22, [sp, #16]", "stp x23, x24, [sp, #32]", "stp x25, x26, [sp, #48]", "stp x27, x28, [sp, #64]",
            "stp d8, d9, [sp, #80]", "stp d10, d11, [sp, #96]", "stp d12, d13, [sp, #112]", "stp d14, d15, [sp, #128]",
            "str x11, [sp, #144]", "str x30, [sp, #152]",
            "mov x19, #119", "mov x20, #120", "mov x21, #121", "mov x22, #122", "mov x23, #123", "mov x24, #124", "mov x25, #125", "mov x26, #126", "mov x27, #127", "mov x28, #128",
            "mov x9, #208", "fmov d8, x9", "mov x9, #209", "fmov d9, x9", "mov x9, #210", "fmov d10, x9", "mov x9, #211", "fmov d11, x9",
            "mov x9, #212", "fmov d12, x9", "mov x9, #213", "fmov d13, x9", "mov x9, #214", "fmov d14, x9", "mov x9, #215", "fmov d15, x9",
            "blr x10",
            "ldr x9, [sp, #144]",
            "stp x19, x20, [x9, #0]", "stp x21, x22, [x9, #16]", "stp x23, x24, [x9, #32]", "stp x25, x26, [x9, #48]", "stp x27, x28, [x9, #64]",
            "stp d8, d9, [x9, #80]", "stp d10, d11, [x9, #96]", "stp d12, d13, [x9, #112]", "stp d14, d15, [x9, #128]",
            "ldp x19, x20, [sp, #0]", "ldp x21, x22, [sp, #16]", "ldp x23, x24, [sp, #32]", "ldp x25, x26, [sp, #48]", "ldp x27, x28, [sp, #64]",
            "ldp d8, d9, [sp, #80]", "ldp d10, d11, [sp, #96]", "ldp d12, d13, [sp, #112]", "ldp d14, d15, [sp, #128]",
            "ldr x30, [sp, #152]",
            "add sp, sp, #176",
            in("x10") call_parser as extern "C" fn(),
            in("x11") after.as_mut_ptr(),
            clobber_abi("C"),
        );
    }
    after
}

#[test]
fn a_call_that_throws_keeps_the_callee_saved_registers() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/reference-corpus");
    let Ok(text) = std::fs::read_to_string(dir.join("messy-93.tja")) else { return };
    TEXT.set(text).unwrap();
    let marks: [u64; 18] = [119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 208, 209, 210, 211, 212, 213, 214, 215];
    for round in 0..3 {
        assert_eq!(registers_after_call(), marks, "x19–x28, then d8–d15, round {round}");
    }
}
