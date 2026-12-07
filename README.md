<div align="center">

# phdl

**Hardware, written like Python.**

Build logic gates, group them into chips, wire up your own flip-flops and simulate whole CPUs right in your browser, on a Rust engine compiled to WebAssembly.

[**▶ Open the playground**](https://leonard-roepcke.github.io/phdl/) · [Language spec](SPEC.md) · [Examples](examples/)

</div>

---

```python
chip FullAdder(a, b, cin) -> (sum, cout):
    sum = a ^ b ^ cin
    cout = (a & b) | (cin & (a ^ b))

chip Add[N=8](a[N], b[N], cin) -> (sum[N], cout):
    carry = cin
    for i in range(N):
        sum[i], carry = FullAdder(a[i], b[i], carry)
    cout = carry

chip SRLatch(s_n, r_n) -> (q, q_n):
    q = nand(s_n, q_n)
    q_n = nand(r_n, q)

chip Counter(en) -> count[8]:
    count = reg(count + 1, en=en)
```

## Features

- **Python-style syntax.** Indentation, `for i in range(N)`, tuple unpacking, keyword arguments and `x if sel else y` muxes.
- **Real hierarchy.** Chips are reusable components with generic widths (`Add[16]`, or inferred from the arguments).
- **Gate-level storage.** Feedback loops are first-class, so SR latches, D latches and master–slave JK flip-flops built from `nand` simulate correctly. Oscillating loops are detected.
- **Built-in state.** `reg`, `ram` and `rom` let you build CPUs quickly.
- **Fast Rust engine.** It flattens the design to a netlist and evaluates it in levels, with SCC iteration for feedback loops. The included 8-bit CPU runs at about **1 M cycles/s** (≈270 M gate evaluations/s natively, ≈200 M in WebAssembly).
- **Live IDE.** Editor with inline errors, an interactive schematic you can dive into, I/O switches and LEDs, a waveform viewer, a full-speed run mode and shareable links.

## Examples

| | |
|---|---|
| `01_gates_from_nand` | every gate from NAND |
| `02_full_adder` | half and full adders |
| `03_ripple_adder_generic` | generic N-bit adder |
| `04_mux_and_decoder` | multiplexers and decoders |
| `05_sr_latch` / `06_d_latch_and_flipflop` / `07_jk_flipflop` | storage from gates |
| `08_counter` | register-based counter |
| `09_alu` | ALU |
| `10_cpu8` | 8-bit accumulator CPU that computes Fibonacci numbers |

## Development

```bash
cargo test                 # engine tests
bash scripts/build-wasm.sh # build engine -> web/public/phdl_engine.wasm
cd web && npm install && npm run dev
```

Layout: `engine/` (Rust: lexer, parser, elaborator, simulator, wasm API), `web/` (Vite + TypeScript + CodeMirror 6, engine runs in a Web Worker), `examples/`.

Every push to `main` is deployed to GitHub Pages.

## License

MIT
