//! On a native target: publishes dotnet/native (TJAParser compiled ahead of time into a shared
//! library) and links it. In a browser the parser is a .NET wasm module the page loads
//! (dotnet/wasm, built by tools/build-web.sh), so there is nothing to build here.

use std::path::PathBuf;
use std::process::Command;

fn main() {
    let target_family = std::env::var("CARGO_CFG_TARGET_FAMILY").unwrap_or_default();
    if target_family.split(',').any(|family| family == "wasm") {
        return;
    }
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let project = manifest.join("../../dotnet/native");
    let parser = manifest.join("../../../TJAParser/Runtime");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("dotnet");
    let core = manifest.join("../../../OurTaikoPlay/Assets/OurTaiko/Runtime/Core");
    for watched in [project.clone(), manifest.join("../../dotnet/Shared"), parser, core] {
        println!("cargo:rerun-if-changed={}", watched.display());
    }
    println!("cargo:rerun-if-env-changed=TJAPARSER");
    println!("cargo:rerun-if-env-changed=OURTAIKOPLAY");

    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap();
    let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    let rid = format!(
        "{}-{}",
        match os.as_str() {
            "macos" => "osx",
            "windows" => "win",
            other => other,
        },
        match arch.as_str() {
            "aarch64" => "arm64",
            "x86_64" => "x64",
            other => other,
        }
    );
    let mut publish = Command::new("dotnet");
    publish
        .arg("publish")
        .arg(project.join("tjaparser_native.csproj"))
        .args(["--configuration", "Release", "--runtime", &rid, "--nologo", "--verbosity", "quiet"])
        .arg(format!("-p:PublishDir={}/", out.display()));
    // Another checkout of TJAParser than the sibling one.
    if let Ok(parser) = std::env::var("TJAPARSER") {
        publish.arg(format!("-p:TjaParser={parser}"));
    }
    if let Ok(game) = std::env::var("OURTAIKOPLAY") {
        publish.arg(format!("-p:OurTaikoPlay={game}"));
    }
    let status = publish.status().expect("dotnet is needed to build TJAParser's native library");
    assert!(status.success(), "dotnet publish of dotnet/native failed");

    // The linker looks for lib<name>; on macOS the library also says where it is found at run time.
    let (built, linked) = match os.as_str() {
        "macos" => ("tjaparser_native.dylib", "libtjaparser_native.dylib"),
        "windows" => ("tjaparser_native.dll", "tjaparser_native.dll"),
        _ => ("tjaparser_native.so", "libtjaparser_native.so"),
    };
    std::fs::copy(out.join(built), out.join(linked)).expect("the published library");
    if os == "macos" {
        let renamed = Command::new("install_name_tool").args(["-id", "@rpath/libtjaparser_native.dylib"]).arg(out.join(linked)).status();
        assert!(renamed.is_ok_and(|status| status.success()), "install_name_tool failed");
    }
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=dylib=tjaparser_native");
    println!("cargo:dir={}", out.display());
}
