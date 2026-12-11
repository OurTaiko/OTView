#!/bin/sh
# Checks the wrapper against the C# TJAParser's own answers. tools/reference (C#, compiling
# ../TJAParser's sources) writes TJAParser's synthetic corpus (640 files) plus any TJA files
# given as arguments, with every block's hash; the wrapper's test then parses each block
# through the native library and compares the hash, and the hash of the chart as it arrived
# on the Rust side. Needs dotnet (net10) and cargo. Nothing is written outside this repository.
set -e
cd "$(dirname "$0")/.."
out=target/reference-corpus
rm -rf "$out"
dotnet run --project tools/reference -c Release -- "$PWD/$out" "$@"
cargo test --release -p tjaparser -- --nocapture
