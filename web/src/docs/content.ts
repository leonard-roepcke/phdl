export type DocBlock =
  | { type: 'text'; html: string }
  | { type: 'code'; code: string; runnable?: boolean }
  | { type: 'table'; rows: [string, string][] };

export interface DocSection {
  id: string;
  title: string;
  lead: string;
  blocks: DocBlock[];
}

export const DOC_SECTIONS: DocSection[] = [
  {
    id: 'basics',
    title: 'Chips',
    lead: 'A chip is a reusable circuit with named input and output ports.',
    blocks: [
      { type: 'text', html: 'Blocks are indentation based, just like Python. The header lists inputs in parentheses and outputs after <code>-&gt;</code>. Everything is lowered to primitive gates, and <code>nand</code> is the one primitive you can build all others from.' },
      { type: 'code', runnable: true, code: 'chip Not(a) -> out:\n    out = nand(a, a)\n\nchip And(a, b) -> out:\n    out = Not(nand(a, b))' },
      { type: 'text', html: 'Multiple outputs are written as a tuple. The schematic simulates the <b>first chip</b> in the file. Pick another one with the chip picker in its top-left corner, by double-clicking a chip name in the editor, or with a <code># top: Name</code> comment.' },
      { type: 'code', runnable: true, code: 'chip FullAdder(a, b, cin) -> (sum, cout):\n    sum = a ^ b ^ cin\n    cout = (a & b) | (cin & (a ^ b))' },
    ],
  },
  {
    id: 'buses',
    title: 'Buses & widths',
    lead: 'Every value is a bus of 1 to 4096 bits. Bit 0 is the least significant.',
    blocks: [
      { type: 'text', html: 'Give a port a width with <code>name[W]</code>. Widths can be expressions over generic parameters. Index with <code>x[i]</code> and slice with Python half-open ranges <code>x[lo:hi]</code>; negative indices count from the top.' },
      { type: 'code', code: 'chip Swap(x[8]) -> y[8]:\n    y = cat(x[4:8], x[0:4])' },
      { type: 'table', rows: [
        ['cat(lo, hi, …)', 'concatenate, first argument is least significant'],
        ['rep(x, n)', 'repeat a bus n times'],
        ['zext(x, W) · sext(x, W)', 'zero / sign extend to W bits'],
        ['len(x)', 'width of x as a compile-time int'],
      ] },
      { type: 'text', html: 'Integer literals like <code>42</code>, <code>0b1010</code>, <code>0xff</code> are unsized and adopt the width of the other operand. Width mismatches are compile errors that show both widths.' },
    ],
  },
  {
    id: 'operators',
    title: 'Operators',
    lead: 'Familiar Python operators, each lowered to a gate network.',
    blocks: [
      { type: 'table', rows: [
        ['a & b · a | b · a ^ b · ~a', 'bitwise AND, OR, XOR, NOT'],
        ['a + b · a - b', 'ripple add / subtract, wraps at max width'],
        ['a == b · a != b', '1-bit equality'],
        ['a < b · a <= b · a > b · a >= b', 'unsigned compare, 1 bit'],
        ['a << 2 · a >> 2', 'shift by a constant, zero fill'],
        ['x if sel else y', 'multiplexer, sel is 1 bit'],
        ['and · or · not', 'logic on 1-bit values or compile-time ints'],
        ['reduce_and/or/xor(x)', '1-bit reductions'],
      ] },
      { type: 'text', html: 'Gate functions <code>nand nor and_ or_ xor xnor not_ buf</code> accept two or more same-width arguments.' },
      { type: 'code', runnable: true, code: 'chip Mux4(sel[2], d[4]) -> out:\n    lo = d[0] if sel[0] == 0 else d[1]\n    hi = d[2] if sel[0] == 0 else d[3]\n    out = lo if sel[1] == 0 else hi' },
    ],
  },
  {
    id: 'generics',
    title: 'Generics & loops',
    lead: 'Parameters are compile-time integers; loops and ifs are unrolled.',
    blocks: [
      { type: 'text', html: 'Declare parameters in square brackets. Unspecified parameters are inferred from argument widths, or pass them explicitly: <code>Add[16](a, b, 0)</code>.' },
      { type: 'code', runnable: true, code: 'chip FullAdder(a, b, cin) -> (sum, cout):\n    sum = a ^ b ^ cin\n    cout = (a & b) | (cin & (a ^ b))\n\nchip Add[N=8](a[N], b[N], cin) -> (sum[N], cout):\n    carry = cin\n    for i in range(N):\n        sum[i], carry = FullAdder(a[i], b[i], carry)\n    cout = carry' },
      { type: 'text', html: '<code>for i in range(a, b, step)</code>, <code>if / elif / else</code> on compile-time conditions, and <code>assert cond, "msg"</code> generate hardware. Recursion with parameters is allowed up to depth 64.' },
    ],
  },
  {
    id: 'wires',
    title: 'Wires & feedback',
    lead: 'Variables are rebound; wires are driven. Feedback always goes through a register.',
    blocks: [
      { type: 'text', html: 'Output ports and names declared with <code>x: Wire[8]</code> are wires. Each wire bit is driven exactly once, but can be read before it is driven.' },
      { type: 'text', html: 'Like in Nand2Tetris, a loop must pass through <code>reg()</code>, which plays the role of the DFF. A loop made only of gates is a compile error.' },
      { type: 'code', runnable: true, code: 'chip Toggle(en) -> q:\n    q = reg(~q, en=en)' },
      { type: 'text', html: 'Bits can be driven separately: <code>out[0] = a</code>, <code>out[2:6] = b</code>. Undriven declared wires read 0 and produce a warning.' },
    ],
  },
  {
    id: 'state',
    title: 'Registers & memory',
    lead: 'Clocked state on the global clock’s rising edge.',
    blocks: [
      { type: 'table', rows: [
        ['reg(d, init=0, en=1)', 'D register, same width as d'],
        ['ram(addr, din, we)', 'async read, write on clock edge; depth 2**len(addr)'],
        ['rom(addr, [v0, v1, …], width=W)', 'async read-only memory'],
      ] },
      { type: 'code', runnable: true, code: 'chip Counter(en) -> count[4]:\n    count = reg(count + 1, en=en)' },
      { type: 'text', html: 'Top-level inputs named <code>clk</code> or <code>clock</code> are driven by the simulator. Sub-chips that need the clock declare a <code>clk</code> input and receive it explicitly; <code>reg</code> never needs it.' },
    ],
  },
  {
    id: 'simulation',
    title: 'Simulation',
    lead: 'Zero-delay, two-valued logic compiled to a levelized netlist in WebAssembly.',
    blocks: [
      { type: 'text', html: 'One <b>cycle</b> samples every register, raises the clock, applies writes, settles, then lowers the clock and settles again. Combinational loops do not exist: every feedback path goes through <code>reg()</code>, so each settle is a single pass.' },
      { type: 'text', html: 'The simulation runs by itself at full speed. Turn on <b>Top bar &amp; manual run</b> in the menu, or press <kbd>Space</kbd> to step, to control it yourself.' },
      { type: 'text', html: 'The waveform records every top-level port and named signal after each cycle and each input change, up to 10,000 samples.' },
    ],
  },
  {
    id: 'testing',
    title: 'Tests',
    lead: 'A test file sets inputs, advances the clock and asserts outputs of any chip in a design.',
    blocks: [
      { type: 'text', html: 'Every design has a test file next to it: open the <b>Tests</b> tab above the editor. It is prefilled for the current design the first time you open it. Press <b>Run tests</b> or <kbd>Ctrl</kbd> <kbd>Enter</kbd>; tests also rerun as you type. Failures show up on their line, and the schematic shows the state of the first failing test.' },
      { type: 'code', code: 'test FullAdder "1 + 1 carries":\n    a = 1, b = 1, cin = 0\n    assert sum == 0, cout == 1\n\ntest Top "counter counts":\n    step 3\n    assert ticks == 3' },
      { type: 'table', rows: [
        ['test Chip "name":', 'start a test; each one begins from a fresh simulation of Chip'],
        ['a = 5, b = 0x3', 'set inputs (decimal, 0x, 0b, true/false)'],
        ['step · step N', 'advance the clock by 1 or N cycles'],
        ['reset', 'reset all registers'],
        ['use "other.phdl"', 'test the phdl design of another project instead of this one'],
        ['assert out == 7 · assert out != 0', 'check an output; several separated by commas'],
      ] },
    ],
  },
  {
    id: 'languages',
    title: 'Languages',
    lead: 'Write a project in phdl, Nand2Tetris HDL or VHDL and switch between them at any time.',
    blocks: [
      { type: 'text', html: 'The name at the top left is a <b>project folder</b>. It holds <code>X.phdl</code> and <code>X.test.phdl</code>, <code>X.hdl</code> with its test script <code>X.tst</code> and compare file <code>X.cmp</code>, <code>X.vhd</code> with its testbench <code>X_tb.vhd</code>, and <code>X.layout.json</code>, which keeps the schematic block positions for every language. Open its menu to see and open the files or to download the whole project as a .zip.' },
      { type: 'text', html: 'Switch with <b>phdl · HDL · VHDL</b> above the editor, <kbd>Alt</kbd> <kbd>L</kbd> or <code>:lang hdl</code> in Vim. The language you edited last is the original: the others are translated from it when you switch, and switching back without editing gives you your exact text again. If the design does not compile, the switch stops and tells you why. Compiling, the schematic, the waveform and visual editing work the same in every language.' },
      { type: 'code', code: 'CHIP HalfAdder {\n    IN a, b;\n    OUT sum, carry;\n    PARTS:\n    Xor(a=a, b=b, out=sum);\n    And(a=a, b=b, out=carry);\n}' },
      { type: 'table', rows: [
        ['HDL', 'CHIP, IN, OUT, PARTS, buses like a[16] and a[0..7], true/false, the built-in chips (Nand, DFF, …), // and /* */ comments'],
        ['VHDL', 'entity + architecture with std_logic / std_logic_vector ports, signals, concurrent assignments, entity instances and processes on rising_edge(clk); names that are reserved words are written \\out\\'],
        ['X.tst + X.cmp', 'load X.hdl, output-list a b out, set a %B0101, eval, output, tick, tock, repeat N { … } and reset'],
        ['X_tb.vhd', "one testbench per test: a <= '1'; clk <= '1'; wait for 5 ns; …; assert out = '1' report \"…\" severity error;"],
      ] },
      { type: 'text', html: 'In a compare file every <code>output</code> checks the next row; <code>*</code> matches anything. Tests run against the design in the current language, and translate between the formats just like designs.' },
    ],
  },
  {
    id: 'shortcuts',
    title: 'Shortcuts',
    lead: 'Keep your hands on the keyboard.',
    blocks: [
      { type: 'table', rows: [
        ['Ctrl / ⌘ + Enter', 'compile the design, or run the tests on the Tests tab'],
        ['Ctrl + J · Ctrl + K', 'next / previous pane (editor, schematic, waveform)'],
        ['h j k l · + − · 0', 'pan, zoom and fit when the schematic has focus'],
        ['Space', 'step one clock cycle'],
        ['Shift + Space', 'step 10 cycles'],
        ['R', 'run / pause'],
        ['Shift + R', 'reset simulation'],
        ['F', 'fit schematic to view'],
        ['Backspace', 'go up one hierarchy level'],
        ['L', 'toggle this reference'],
        ['Alt + L', 'switch the language: phdl → HDL → VHDL'],
        ['?', 'keyboard help'],
      ] },
    ],
  },
  {
    id: 'vim',
    title: 'Vim mode',
    lead: 'Turn on Vim in the status bar for modal editing with LazyVim-style keys.',
    blocks: [
      { type: 'table', rows: [
        ['Esc · i · v / V', 'normal, insert and visual mode; the mode shows next to the run button'],
        [':w · :make', 'save · compile or run tests'],
        ['H · L', 'previous / next editor tab (also [b and ]b)'],
        [':lang hdl', 'switch the project language (phdl, hdl, vhdl; no name cycles)'],
        ['Ctrl + h j k l', 'move between editor, schematic and waveform'],
        ['gd', 'simulate the chip under the cursor'],
        ['Space Space · Space f f', 'open the project browser'],
        ['Space c c', 'compile or run tests'],
      ] },
    ],
  },
  {
    id: 'visual',
    title: 'Visual editing',
    lead: 'Build circuits in the schematic; the code is written for you.',
    blocks: [
      { type: 'table', rows: [
        ['double-click an empty spot', 'open the parts there (or right-click, or press A)'],
        ['+ Input · + Output', 'add a port to the chip shown in the schematic, with the number of bits chosen next to them'],
        ['bits', 'select an input or output first to change its width'],
        ['chip menu · + New chip', 'create an empty chip and open it'],
        ['AND … NOT · + Chip', 'add a gate or an instance of another chip'],
        ['+ New block', 'name your own block; it is placed here, select it and press Open (or double-click it) to build what is inside'],
        ['drag output → input', 'connect them; the target port glows when you are close enough'],
        ['tap a block', 'select it; right-click for Open and the bin, or press Delete'],
        ['drag a wire\'s end', 'move it to another input, or drop it in empty space to remove it'],
        ['undo arrow', 'undo the last change (or Ctrl + Z)'],
        ['two fingers', 'zoom and move the schematic on a touchscreen'],
        ['touch without a keyboard', 'keys for block names and a number pad for inputs appear on screen'],
      ] },
      { type: 'text', html: 'New parts start with open inputs, written <code>_</code>. Connected gates are written as operators (<code>out = a | b</code>). Select a block and press <kbd>Delete</kbd> to remove it; whatever it fed becomes <code>_</code>. Adding or removing a port also updates every place that calls the chip. Only named signals can be wired; give an expression a name in the code first.' },
    ],
  },
];
