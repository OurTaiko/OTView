#!/bin/sh
# Builds the browser version into target/web: the player's wasm (one thread, stable Rust) with
# wasm-bindgen's glue and the pages in web/. Needs `rustup target add wasm32-unknown-unknown`; wasm-bindgen's
# command-line tool is installed into target/tools at the version Cargo.lock names.
# Serve target/web with any static server (python3 -m http.server).
set -e
cd "$(dirname "$0")/.."
version=$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/[^0-9.]/, ""); print; exit }' Cargo.lock)
bindgen=target/tools/bin/wasm-bindgen
if ! "$bindgen" --version 2>/dev/null | grep -q " $version\$"; then
    cargo install wasm-bindgen-cli --version "$version" --root target/tools --locked
fi
cargo build --release --target wasm32-unknown-unknown
rm -rf target/web
"$bindgen" --target web --out-dir target/web --no-typescript target/wasm32-unknown-unknown/release/ourusttaiko.wasm
cp web/index.html web/host.html target/web/
# The backdrop and the title font are fetched by the page: read from the game's checkout, as the
# skin is (only target/web, which is not in the repository, has the copies).
game=../OurTaikoPlay/Assets/OurTaiko
cp -R "${OURTAIKO_STAGE:-$game/Resources/Stage}" target/web/stage
find target/web/stage -name '*.meta' -delete
mkdir target/web/fonts
cp "$game/Fonts/大江户勘亭流.otf" target/web/fonts/title.otf
ls -l target/web
