#!/bin/sh
# Builds the browser version into target/web: the player's wasm (one thread, stable Rust) with
# wasm-bindgen's glue, TJAParser as a .NET wasm module, and the pages in web/. Needs `rustup target add wasm32-unknown-unknown`; wasm-bindgen's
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
"$bindgen" --target web --out-dir target/web --no-typescript target/wasm32-unknown-unknown/release/ourtaiko-view.wasm
cp web/index.html web/host.html target/web/
# TJAParser as a .NET wasm module (needs dotnet with the wasm-tools workload).
# Published files carry a hash in their names: an earlier build's are cleared away first.
rm -rf dotnet/wasm/bin/Release/net10.0/publish
dotnet publish dotnet/wasm/tjaparser_wasm.csproj --configuration Release --nologo --verbosity quiet
cp -R dotnet/wasm/bin/Release/net10.0/publish/wwwroot/_framework target/web/
ls -l target/web
