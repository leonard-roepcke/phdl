# phdl — specification (internal contract between engine and web UI)

phdl = "Python-style HDL". Users describe digital logic in an indentation based,
Python-looking language. A Rust engine (compiled to WebAssembly) parses,
elaborates and simulates it fast enough to run user-built CPUs in the browser.

Repo layout:

```
engine/            Rust crate `phdl-engine` (lib, cdylib). Native tests + wasm32 build.
engine/src/...     lexer, parser, ast, elaborate, netlist, sim, api (wasm exports)
engine/tests/      integration tests (gates, adders, latches, JK flip-flop, CPU)
examples/*.phdl    example designs (also bundled into the web UI)
web/               Vite + TypeScript site (no UI framework), CodeMirror 6 editor
web/public/phdl_engine.wasm   copied build artifact (gitignored, built in CI)
scripts/build-wasm.sh          cargo build --release --target wasm32-unknown-unknown + copy
.github/workflows/pages.yml    build engine + web, deploy GitHub Pages
```

## 1. Language

### 1.1 Lexical
- Indentation-based blocks like Python (spaces; tabs = 4 spaces). `#` comments.
- Integer literals: `0`, `1`, `42`, `0b1010`, `0xff`, `0o17`, underscores allowed.
- Identifiers `[A-Za-z_][A-Za-z0-9_]*`. Keywords: `chip`, `for`, `in`, `if`, `elif`,
  `else`, `and`, `or`, `not`, `return`, `pass`, `assert`.
- Operators: `& | ^ ~ + - * == != < <= > >= << >> = : , . ( ) [ ] -> **`.

### 1.2 Chips
```python
chip Not(a) -> out:
    out = nand(a, a)

chip FullAdder(a, b, cin) -> (sum, cout):
    sum = a ^ b ^ cin
    cout = (a & b) | (cin & (a ^ b))

chip Add[N=8](a[N], b[N], cin) -> (sum[N], cout):
    carry = cin
    for i in range(N):
        sum[i], carry = FullAdder(a[i], b[i], carry)
    cout = carry
```
- `chip Name[P=default, Q](ports) -> outs:` . Generic params optional (`[...]`).
  Params are compile-time ints. A param without default must be inferable.
- Port: `name` (1 bit) or `name[W]` where W is an int expression over params.
- Outputs: a single port or a parenthesised tuple.
- When instantiating, unspecified params are inferred by unifying a port width that
  is exactly a param name with the actual argument width. Explicit: `Add[16](a, b, 0)`.
- Chip names are capitalized by convention (not required). Chips may be declared in
  any order; recursion (with params) is allowed but depth-limited (64).

### 1.3 Values and wires
- Every runtime value is a **bus** (vector of 1..=4096 bits, bit 0 = LSB).
- Python-style variables: `x = expr` binds name `x` to the bus produced by `expr`.
  Rebinding is allowed (`carry = ...` inside a loop).
- **Wires** are names that are *driven* instead of rebound: output ports and names
  declared with an annotation `x: Wire` / `x: Wire[8]` (Wire[W], W an int expr).
  `out = expr` connects expr to the wire. `out[i] = expr`, `out[2:6] = expr`
  drive bits. Each wire bit may be driven exactly once (error otherwise).
  Undriven output bits are an error; undriven declared wire bits are a warning and read 0.
- Input ports are read-only buses.
- Wires can be read before they are driven → this is how feedback is written:
```python
chip SRLatch(s_n, r_n) -> (q, q_n):
    q = nand(s_n, q_n)
    q_n = nand(r_n, q)
```
- Integer literals are "unsized" and take the width of the other operand / the
  target; standalone they get the minimal width (≥1). Out-of-range → error.
- Width mismatch in binary bitwise ops / assignment → error with both widths
  (exception: unsized literals). `zext(x, W)`, `sext(x, W)` resize explicitly.

### 1.4 Expressions (all lowered to primitive gates)
| syntax | meaning |
|---|---|
| `a & b`, `a \| b`, `a ^ b`, `~a` | bitwise AND/OR/XOR/NOT |
| `a + b`, `a - b` | ripple add/sub, result width = max width (wraps) |
| `a == b`, `a != b` | 1-bit equality |
| `a < b` etc. | unsigned compare, 1 bit |
| `a << 2`, `a >> 2` | shift by compile-time constant (zero fill) |
| `x if sel else y` | mux (sel 1 bit) |
| `a[i]`, `a[lo:hi]` | bit / slice (Python half-open, compile-time ints, negative ok) |
| `cat(lo, hi, ...)` | concatenation, first arg = least significant bits |
| `rep(x, n)` | repeat |
| `len(x)` | width (compile-time int) |
| `and`, `or`, `not` | same as `&`, `\|`, `~` on 1-bit values; on ints: compile-time logic |
| `reduce_and(x)`, `reduce_or(x)`, `reduce_xor(x)` | 1-bit reductions |
| compile-time int arithmetic | `+ - * // % ** << >>`, comparisons, in params, ranges, widths |

Built-in gate functions (1-bit or same-width buses, bitwise, 2+ args where it makes
sense): `nand, nor, and_, or_, xor, xnor, not_, buf`.
`nand` is *the* primitive users are encouraged to build everything else from.

Compile-time statements:
- `for i in range(a[, b[, step]]):` unrolled.
- `if cond:` / `elif` / `else` where cond is a compile-time int (generate).
- `assert cond, "message"` compile-time.
- `pass`.

Hierarchy: calling a chip `Name(args...)` (positional and/or keyword) creates an
instance. Returns the bus for a single output, or a tuple for multiple outputs.
Tuples can be unpacked (`s, c = FullAdder(...)`, targets can be names, wires or
indexed wires) or accessed by output name: `fa = FullAdder(x, y, z)` then `fa.sum`.

`_` is an open (unconnected) value: as an argument it reads as 0 and draws no
constant in the schematic (`x = or_(_, a)`); as an assignment target it discards
the value (`s, _ = Half(a, b)`).

Instance names in the hierarchy: `<ChipName>_<n>` unless bound to a single
variable via `name = Chip(...)` in which case the variable name is used.

### 1.5 State
- `reg(d, init=0, en=1)` → D register, same width as d, captures `d` on the rising
  edge of the global clock when `en` is 1. Reading it before d exists → use a wire:
```python
chip Counter(en) -> count[4]:
    count = reg(count + 1, en=en)
```
  (works because `count` is an output wire; `count + 1` reads its current value).
- `ram(addr, din, we)` → dout (async read, write on clock rising edge), depth = 2**len(addr), width = len(din).
- `rom(addr, [v0, v1, ...], width=W)` → dout async read. Missing entries read 0.
  Optionally `rom(addr, "program_name")` is NOT needed — keep lists only.
- `rom(addr, data, width=W)`: `width` is optional (default: minimal width of the largest
  value). `data` is any list/tuple of compile-time ints (e.g. built in a `for` loop).
- Gate-level storage (SR latches, D latches, master-slave JK flip-flops built from
  `nand`) works through combinational feedback, see simulation.

### 1.6 Clock
- The simulator has a global clock. Top-level input ports named `clk` or `clock`
  (1 bit) are driven by the simulator automatically and are not user-settable.
- One `cycle()`:
  1. (circuit is settled with clk=0)
  2. sample all `reg` d/en values and ram write ports
  3. set clk=1, update reg outputs, apply ram writes, settle
  4. set clk=0, settle
  Sub-chips can declare a `clk` input and must be passed `clk` explicitly; `reg`
  never needs it.

### 1.7 Top chip
The top chip is the chip named in a `# top: Name` comment if present, otherwise the
**last** chip in the file. It must have no params without defaults.
Chips that are not reachable from the top and whose params all have defaults are
elaborated too (in a scratch context), so errors in unused chips are still reported.

### 1.8 Implemented extensions and details (engine)
- Top-level integer constants: `NAME = expr` outside chips (compile-time ints, visible in
  every chip; e.g. opcode names in the CPU example).
- Compile-time lists: `[a, b]`, indexing, slicing, `len()`, and `+` concatenation
  (`picked = picked + [x]`). Lists may hold buses (used to build mux trees in loops).
- `for x in <list|tuple|bus>` iterates elements (bus → its 1-bit signals).
- `return expr` drives the output(s) (tuple for several outputs) and ends the body.
- Extra builtins: `min`, `max`, `abs`, `clog2` (ints), `range(...)` also as a list value.
- `+ -` and comparisons zero-extend the narrower bus operand; `& | ^`, mux arms and
  assignments require equal widths (unsized ints adapt). `and`/`or`/`not` on buses need
  1 bit. On ints `and`/`or` short-circuit (Python semantics).
- A chip body may be a single statement on the header line (`chip X(a) -> y: y = ~a`).
- Instance naming: `name = Chip(...)` uses `name` (also when `name` is an output/wire);
  duplicates fall back to `<Chip>_<n>` (counter per chip name per parent).
- Locals whose name starts with `_` are not traced (`q, _ = DLatch(...)`).
- Limits (errors, never panics): bus width ≤ 4096, instance depth ≤ 64, parser nesting
  ≤ 100, memory ≤ 2^24 bits and ≤ 20 address bits, elaboration work ≤ 10M steps.

## 2. Simulation semantics (engine)
- Flatten the hierarchy to a netlist of 1-bit primitive gates (NAND, AND, OR, XOR,
  NOT, NOR, XNOR, BUF, CONST0/1), plus multi-bit blocks REG (per bit is fine),
  RAM, ROM. Keep a hierarchy tree for the UI (see API).
- Zero-delay, two-valued (0/1) logic. Build gate dependency graph (REG outputs and
  clocked RAM state are sources; RAM/ROM read is combinational). Tarjan SCCs,
  topological order. Acyclic gates are evaluated once in levelized order per settle.
  Each cyclic SCC is iterated (in a fixed order) until stable; if not stable
  after 2*size+8 iterations → mark `oscillating` (reported in state) and stop.
  Implementation: the fixed order inside an SCC is a producers-first DFS order and
  gates are updated in place (Gauss–Seidel), which resolves symmetric start states of
  latches deterministically. Acyclic gates are sorted by level then by op, and run in
  tight per-op loops. The netlist is constant-folded during elaboration and wires/aliases
  are collapsed, so stats count real gates. A settle is skipped when no input, register,
  RAM word or used clock net changed (`dirty` flag).
- Timed settle: a design with cyclic SCCs (gate-level latches) is settled event-driven
  after power-up, so short pulses (glitches) reach the latches: an edge detector like
  `out = inp & ~inp` pulses for one step. Each step, acyclic gates read the previous
  step's values (unit delay); each changed SCC runs one Gauss–Seidel sweep in which gates
  with an input from outside the SCC come first, so a pulse enters a loop once per step.
  Power-up and designs without cyclic SCCs use the zero-delay levelized settle (same
  result, no glitches). Not stable after 2*nodes+64 steps → `oscillating`.
- Gate delay mode (`set_gate_delay(on)`, toggle in the top bar): inputs no longer settle
  instantly; each `cycle()` tick evaluates every gate once from the previous values
  (one gate delay). A tick on a quiet circuit advances the clock by one edge instead
  (rising: registers/RAM update). The cycle counter counts ticks; oscillators just run.
  Turning it off settles the circuit.
  Metastability: if a feedback loop (SCC) keeps changing for more than size+2 ticks while
  none of its outside inputs change, it is treated as metastable and resolved with a
  Gauss–Seidel settle (like a real latch falling to one side). Loops that cannot settle
  (odd number of inversions, e.g. a ring oscillator) keep oscillating.
- Make it fast: flat `Vec<u8>` or bit-packed values, gates in a compact struct-of-
  arrays sorted by level, no allocation in the hot loop. Optional optimization:
  only re-settle when an input changed. Target: ≥ 1M gate-evals… ideally > 100M
  gate evals/s natively. Provide a native benchmark test (ignored by default).
- Waveform history: the engine records, per `cycle()` (after the full cycle) and per
  `set_input`, the values of all *traced* signals. Traced = top-level ports + top-level
  named locals/wires. History capped at 10_000 samples (ring buffer).
  One sample is also recorded right after compile and after `reset()`.
  Named tuple values at top level are traced per field as `name.field`.

## 3. WebAssembly API (raw exports, no wasm-bindgen)
Build: `cargo build --release --target wasm32-unknown-unknown -p phdl-engine`
→ `phdl_engine.wasm`. Exports (all strings UTF-8, JSON for structured data):

```
alloc(len: u32) -> *mut u8
dealloc(ptr: *mut u8, len: u32)
compile(src_ptr, src_len) -> u32            // 1 ok, 0 error; result JSON in out buffer
set_input(name_ptr, name_len, value_lo: u32, value_hi: u32) -> u32   // up to 64-bit values
set_input_bits(name_ptr, name_len, hex_ptr, hex_len) -> u32         // any width, hex string
cycle(n: u32) -> u32                        // run n clock cycles, returns 1 / 0 (oscillation)
reset() -> void                             // regs to init, ram cleared, inputs 0, history cleared
state() -> u32                              // writes state JSON to out buffer
view(path_ptr, path_len) -> u32             // schematic JSON for one hierarchy node
history(from: u32) -> u32                   // waveform JSON from sample index
bench(cycles: u32) -> u32                   // runs cycles, JSON {"cycles":n,"gate_evals":m}
out_ptr() -> *const u8 ; out_len() -> u32   // last JSON result
```
JS measures time for bench itself (bench records history like `cycle`).
Pointer arguments are plain wasm32 `i32` addresses.

- `set_input` / `set_input_bits`: the value is masked to the port width (hex may have a
  `0x` prefix and `_` separators). Success → 1 and `{"ok":true}`; unknown input, the
  clock input, invalid hex or nothing compiled → 0 and `{"ok":false,"error":"..."}`.
- `cycle` returns 0 when the design is oscillating (or nothing is compiled).
- `view` with an unknown path → 0 and `{"ok":false,"error":"..."}`.
- A failed `compile` keeps the previously compiled design loaded (state/view/cycle keep
  working on it).

### compile result
```json
{"ok":true,
 "top":"Cpu",
 "chips":[{"name":"Add","line":6,"inputs":[{"name":"a","width":"N"}],"outputs":[...],
           "params":[{"name":"N","default":null}]}],
 "inputs":[{"name":"a","width":8}],
 "outputs":[{"name":"sum","width":8}],
 "clock":"clk",
 "signals":[{"name":"a","width":8,"kind":"input|output|wire|local|reg"}],
 "stats":{"gates":123,"regs":8,"mem_bits":0,"nets":456,"depth":17,"instances":42,"cyclic_sccs":0},
 "warnings":[{"line":3,"col":5,"end_col":9,"msg":"..."}]}
{"ok":false,"errors":[{"line":3,"col":5,"end_col":9,"msg":"width mismatch: 8 vs 4"}],"warnings":[]}
```
- `chips[].line` is the 1-based line of the chip header (for "jump to chip").
- `chips[].inputs/outputs[].width` is an int when it can be computed from param defaults
  and top-level constants, otherwise the width expression as a string (e.g. `"N"`).
- `chips[].params[].default` is an int or `null` (no default / not a simple constant).
- `inputs` lists the user-settable top inputs; the clock port (if any) is excluded from
  `inputs`, named in `clock` (`null` if none) and still listed in `signals`.
- `signals` order: inputs, outputs, then wires/locals in order of first appearance.
- Currently at most one error is reported (the first one found).
Line/col are 1-based. Errors in instantiated chips point to the source location in
that chip, message prefixed with the instance path, e.g. `in Cpu/Alu_0: ...`.

### state
```json
{"cycle":12,"oscillating":false,
 "values":{"a":"0x0f","sum":"0x10", ...},   // all traced signals, hex, lowercase, zero-padded to width
 "settle_iters":3}
```

### view(path)
Path "" = top. Child path = "Alu_0" or "Alu_0/FullAdder_3". Returns the schematic of
that hierarchy node:
```json
{"path":"Alu_0","chip":"Alu",
 "ports":[{"name":"a","dir":"in","width":8,"value":"0x0f"}],
 "nodes":[
   {"id":"n0","kind":"chip","label":"FullAdder_3","chip":"FullAdder","path":"Alu_0/FullAdder_3",
    "inputs":[{"name":"a","width":1}],"outputs":[{"name":"sum","width":1}]},
   {"id":"n1","kind":"gate","op":"nand","inputs":[...],"outputs":[{"name":"out","width":1}]},
   {"id":"n2","kind":"reg"|"ram"|"rom"|"const"|"mux"|"add"|..., ...}
 ],
 "edges":[{"from":{"node":"n0","port":"sum"},"to":{"node":"n1","port":"a"},"width":1,"value":"0x1"}]}
```
Node "port" of the chip's own ports uses node id `"in"` / `"out"` (`{"node":"in","port":"a"}`).

Implemented shapes (all op nodes have `id, kind, op, label, name, inputs, outputs`;
`outputs[]` entries also carry the current `value`; `name` is the local/wire name the
result was assigned to, or `null`):

| kind | op / label | inputs → outputs |
|---|---|---|
| `chip` | (has `label`, `chip`, `path`) | the chip's ports |
| `gate` | `nand`,`nor`,`and_`,`or_`,`xor`,`xnor`,`not_`,`buf` | `a`,`b`,`c`… → `out` |
| `and` `or` `xor` | `&` `\|` `^` (`and`/`or` keywords map here too) | `a`,`b` → `out` |
| `not` | `~` or `not` | `a` → `out` |
| `neg` | `-` | `a` → `out` |
| `add` `sub` | `+` `-` | `a`,`b` → `out` |
| `eq` | `==` `!=` | `a`,`b` → `out` (1 bit) |
| `cmp` | `<` `<=` `>` `>=` | `a`,`b` → `out` (1 bit) |
| `shl` `shr` | label `<< 2` / `>> 2` | `a` → `out` |
| `mux` | `mux` | `sel`,`then`,`else` → `out` |
| `reduce` | `&/` `\|/` `^/` | `a` → `out` |
| `const` | label = decimal value | → `out` |
| `reg` | label `reg` / `reg init=5` | `d`[,`en`] → `q` |
| `ram` | label `ram 16x8` | `addr`,`din`,`we` → `dout` |
| `rom` | label `rom 15x12` | `addr` → `dout` |

Slices, `cat`, `rep`, `zext`/`sext` and plain renames do not create nodes: they show up
as edges. Each edge connects one source port to one destination port and carries the
bits of the destination that come from that source; an optional `"label"` such as
`"[3]"`, `"[0:4]"` or `"[...]"` tells which bits of the *source* port are used (absent
when the whole source port is used in order). A destination fed by several sources
(e.g. a `cat`) gets several edges. Constant padding bits (zero extension) have no edge.
For readability operators should appear as their own node kinds (`and`, `or`, `xor`,
`not`, `add`, `sub`, `eq`, `mux`, `shl`, `cmp`, `slice`, `cat`...) at bus level
(not exploded into bits) — the engine keeps a per-hierarchy-node "operator graph"
recorded during elaboration in addition to the flat bit netlist. Slices/cat may be
represented as edges with labels instead of nodes if simpler. Values are current
simulation values (hex).

### history(from)
```json
{"from":0,"to":57,"signals":["clk","a","sum"],"widths":[1,8,8],
 "samples":[{"cycle":0,"v":["0x0","0x0f","0x10"]}, ...]}
```
`from`/`to` are absolute sample indices: `to` = total samples recorded so far
(exclusive end), `from` = the requested index clamped to the oldest retained sample.
Poll incrementally with `history(previous_to)`; a full 10k-sample dump can be MBs.
`signals` are the traced signals in `compile().signals` order (the clock samples as 0,
since samples are taken after the full cycle).

## 4. Web UI
Single-page app, dark, premium ("looks like a $10k product"): think Linear / Vercel /
Raycast aesthetic. Inter + JetBrains Mono. Panels:
- Top bar: logo "phdl", example picker, Run/Compile status pill, cycle controls
  (step, run/pause with speed slider incl. "max"), cycle counter, Hz meter, share button
  (encodes source in URL hash, compressed), GitHub link.
- Left: CodeMirror 6 editor with custom phdl syntax highlighting (Python-like),
  inline error diagnostics (squiggles + gutter), autocompile on change (debounced).
- Right top: Schematic of the current hierarchy node (SVG, auto layered layout,
  smooth orthogonal/bezier wires, wire colour shows value: 1 = accent glow, 0 = dim,
  buses show hex value label). Breadcrumb for hierarchy, double click chip to dive in.
  Pan/zoom.
- Right side panel: I/O — inputs as toggle switches (1 bit) or hex/dec input + bit
  toggles (buses); outputs as LEDs / hex; register/locals list.
- Bottom: waveform viewer (canvas), scrollable/zoomable, digital traces for 1-bit,
  hex boxes for buses.
- Docs drawer / "Learn" panel: language reference with copyable snippets.
- Chip library list: all chips in the file with port signatures, click → jump.
Engine runs in a Web Worker so "max speed" doesn't block the UI.
