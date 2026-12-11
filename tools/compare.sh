#!/bin/sh
# Compares the Rust port with the C# TJAParser in ../TJAParser: the C# library writes its own
# synthetic corpus (640 files) plus any TJA files given as arguments, with every block's hash;
# the Rust port then hashes the same files. Needs dotnet (net10) and cargo. Nothing is written
# outside this repository.
set -e
cd "$(dirname "$0")/.."
out=target/reference-corpus
rm -rf "$out"
dotnet run --project tools/reference -c Release -- "$PWD/$out" "$@"
cargo run --release -q -p ourtaiko-tja --bin tja -- check "$out"
