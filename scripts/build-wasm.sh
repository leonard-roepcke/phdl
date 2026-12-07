#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

cargo build --release --target wasm32-unknown-unknown -p phdl-engine

mkdir -p web/public
cp target/wasm32-unknown-unknown/release/phdl_engine.wasm web/public/phdl_engine.wasm

if command -v wasm-opt >/dev/null 2>&1; then
    wasm-opt -O3 --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
        web/public/phdl_engine.wasm -o web/public/phdl_engine.wasm
fi

echo "web/public/phdl_engine.wasm: $(wc -c < web/public/phdl_engine.wasm) bytes"
