//! The desktop player finds TJAParser's native library (crates/tjaparser builds it) beside
//! itself or where the build left it.

fn main() {
    if let Ok(dir) = std::env::var("DEP_TJAPARSER_NATIVE_DIR") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path");
        println!("cargo:rustc-link-arg=-Wl,-rpath,{dir}");
    }
}
