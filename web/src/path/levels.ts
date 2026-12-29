import { chipNames } from '../visual/source.ts';

export interface LevelRow {
  set: Record<string, number>;
  expect: Record<string, number>;
}

export interface Level {
  chip: string;
  title: string;
  goal: string;
  hints: string[];
  gates: string[];
  chips: string[];
  header: string;
  clocked: boolean;
  rows: LevelRow[];
  solution: string[];
  reward: string;
}

function table(inputs: string[], outputs: string[], values: number[][]): LevelRow[] {
  const pick = (names: string[], row: number[], from: number) => Object.fromEntries(names.map((name, i) => [name, row[from + i]]));
  return values.map((row) => ({ set: pick(inputs, row, 0), expect: pick(outputs, row, inputs.length) }));
}

const GIVEN: Record<string, string> = {
  Add8: 'chip Add8(a[8], b[8]) -> sum[8]:\n    sum = a + b',
  And8: 'chip And8(a[8], b[8]) -> x[8]:\n    x = a & b',
  Mux8: 'chip Mux8(a[8], b[8], sel) -> x[8]:\n    x = b if sel else a',
  Reg: 'chip Reg(d) -> q:\n    q = reg(d)',
  Reg8: 'chip Reg8(d[8]) -> q[8]:\n    q = reg(d)',
  Program: 'chip Program(line[8]) -> (value[8], op):\n    word = rom(line[0:3], [5, 3, 9, 256 + 16, 26, 0, 0, 0], width=9)\n    value = word[0:8]\n    op = word[8]',
};

export const LEVELS: readonly Level[] = [
  {
    chip: 'Wire', title: 'Light it up', goal: 'Drag from the dot on a to the dot on x.', hints: [],
    gates: [], chips: [], header: 'Wire(a) -> x', clocked: false,
    rows: table(['a'], ['x'], [[0, 0], [1, 1]]),
    solution: ['x = a'], reward: 'Now you get one part: NAND. It is all you need.',
  },
  {
    chip: 'Not', title: 'Opposite', goal: 'Make x the opposite of a.',
    hints: ['Add a NAND and click a to see what it does.', 'One wire can go to two places.'],
    gates: ['nand'], chips: [], header: 'Not(a) -> x', clocked: false,
    rows: table(['a'], ['x'], [[0, 1], [1, 0]]),
    solution: ['x = nand(a, a)'], reward: 'Your Not is now a part you can use.',
  },
  {
    chip: 'And', title: 'Both', goal: 'x is 1 only when both are 1.',
    hints: ['Compare the table with what a NAND does.'],
    gates: ['nand'], chips: ['Not'], header: 'And(a, b) -> x', clocked: false,
    rows: table(['a', 'b'], ['x'], [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1]]),
    solution: ['n = nand(a, b)', 'x = Not(n)'], reward: 'New part: And.',
  },
  {
    chip: 'Or', title: 'At least one', goal: 'x is 1 when a or b is 1.',
    hints: ['When is x 0? Only in one row.', 'Flip something before the NAND.'],
    gates: ['nand'], chips: ['Not', 'And'], header: 'Or(a, b) -> x', clocked: false,
    rows: table(['a', 'b'], ['x'], [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 1]]),
    solution: ['na = Not(a)', 'nb = Not(b)', 'x = nand(na, nb)'], reward: 'New part: Or.',
  },
  {
    chip: 'Xor', title: 'Different', goal: 'x is 1 when a and b are different.',
    hints: ['It is almost an Or. Which row is wrong?', 'Combine an Or and a NAND.'],
    gates: ['nand'], chips: ['Not', 'And', 'Or'], header: 'Xor(a, b) -> x', clocked: false,
    rows: table(['a', 'b'], ['x'], [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]]),
    solution: ['some = Or(a, b)', 'notboth = nand(a, b)', 'x = And(some, notboth)'], reward: 'New part: Xor.',
  },
  {
    chip: 'Mux', title: 'Choose', goal: 'sel picks: 0 shows a, 1 shows b.',
    hints: ['An And can block a signal.', 'Block a with one And and b with another.'],
    gates: ['nand'], chips: ['Not', 'And', 'Or'], header: 'Mux(a, b, sel) -> x', clocked: false,
    rows: table(['a', 'b', 'sel'], ['x'], [[0, 0, 0, 0], [1, 0, 0, 1], [0, 1, 0, 0], [1, 1, 0, 1], [0, 0, 1, 0], [1, 0, 1, 0], [0, 1, 1, 1], [1, 1, 1, 1]]),
    solution: ['keep = Not(sel)', 'left = And(a, keep)', 'right = And(b, sel)', 'x = Or(left, right)'], reward: 'New part: Mux.',
  },
  {
    chip: 'HalfAdder', title: '1 + 1', goal: 'Add a and b. In binary, 1 + 1 is 10.',
    hints: ['Look at each output alone. You built both already.'],
    gates: [], chips: ['Not', 'And', 'Or', 'Xor'], header: 'HalfAdder(a, b) -> (carry, sum)', clocked: false,
    rows: table(['a', 'b'], ['carry', 'sum'], [[0, 0, 0, 0], [0, 1, 0, 1], [1, 0, 0, 1], [1, 1, 1, 0]]),
    solution: ['sum = Xor(a, b)', 'carry = And(a, b)'], reward: 'Your gates can calculate.',
  },
  {
    chip: 'FullAdder', title: '1 + 1 + 1', goal: 'Add three bits.',
    hints: ['Add two of them first, then the third.', 'Either half can carry.'],
    gates: [], chips: ['And', 'Or', 'Xor', 'HalfAdder'], header: 'FullAdder(a, b, c) -> (carry, sum)', clocked: false,
    rows: table(['a', 'b', 'c'], ['carry', 'sum'], [[0, 0, 0, 0, 0], [0, 0, 1, 0, 1], [0, 1, 0, 0, 1], [0, 1, 1, 1, 0], [1, 0, 0, 0, 1], [1, 0, 1, 1, 0], [1, 1, 0, 1, 0], [1, 1, 1, 1, 1]]),
    solution: ['first = HalfAdder(a, b)', 'second = HalfAdder(first.sum, c)', 'sum = second.sum', 'carry = Or(first.carry, second.carry)'], reward: 'Chain these to add numbers of any size.',
  },
  {
    chip: 'Add2', title: 'Bigger numbers', goal: 'Add two 2-bit numbers: a1 a0 + b1 b0 = s2 s1 s0.',
    hints: ['Start on the right, like on paper.', 'The carry goes to the next column.'],
    gates: [], chips: ['HalfAdder', 'FullAdder'], header: 'Add2(a1, a0, b1, b0) -> (s2, s1, s0)', clocked: false,
    rows: table(['a1', 'a0', 'b1', 'b0'], ['s2', 's1', 's0'], [[0, 0, 0, 1, 0, 0, 1], [0, 1, 0, 1, 0, 1, 0], [1, 0, 0, 1, 0, 1, 1], [1, 0, 1, 0, 1, 0, 0], [0, 1, 1, 1, 1, 0, 0], [1, 1, 1, 1, 1, 1, 0]]),
    solution: ['low = HalfAdder(a0, b0)', 'high = FullAdder(a1, b1, low.carry)', 's0 = low.sum', 's1 = high.sum', 's2 = high.carry'], reward: 'Six more of these make Add8. You get it for free.',
  },
  {
    chip: 'Keep', title: 'Remember', goal: 'load 1: store d. load 0: keep the old value.',
    hints: ['Reg shows its input one tick later.', 'To keep a value, feed it back in.'],
    gates: [], chips: ['Not', 'And', 'Or', 'Mux', 'Reg'], header: 'Keep(d, load) -> q', clocked: true,
    rows: table(['d', 'load'], ['q'], [[1, 1, 1], [0, 0, 1], [0, 1, 0], [1, 0, 0], [1, 1, 1], [1, 0, 1]]),
    solution: ['next: Wire', 'q = Reg(next)', 'next = Mux(q, d, load)'], reward: 'That is one bit of memory.',
  },
  {
    chip: 'Counter', title: 'Count', goal: 'Add step to count on every tick.',
    hints: ['Remember the old count, then add to it.'],
    gates: [], chips: ['Add8', 'Reg8'], header: 'Counter(step[8]) -> count[8]', clocked: true,
    rows: table(['step'], ['count'], [[1, 1], [1, 2], [1, 3], [5, 8], [0, 8]]),
    solution: ['next: Wire[8]', 'count = Reg8(next)', 'next = Add8(count, step)'], reward: 'It moves on its own now.',
  },
  {
    chip: 'Alu', title: 'Calculate', goal: 'op 0: a + b. op 1: a AND b.',
    hints: ['Do both. Then choose.'],
    gates: [], chips: ['Add8', 'And8', 'Mux8'], header: 'Alu(a[8], b[8], op) -> x[8]', clocked: false,
    rows: table(['a', 'b', 'op'], ['x'], [[2, 3, 0, 5], [100, 50, 0, 150], [12, 10, 1, 8], [255, 7, 1, 7]]),
    solution: ['total = Add8(a, b)', 'both = And8(a, b)', 'x = Mux8(total, both, op)'], reward: 'The heart of every computer.',
  },
  {
    chip: 'Computer', title: 'Your computer', goal: 'Run the program: every tick, do its next line to result.',
    hints: ['Counter picks the line. Program tells you value and op.', 'Alu works on the old result. Reg8 remembers the new one.'],
    gates: [], chips: ['Counter', 'Program', 'Alu', 'Reg8'], header: 'Computer(step[8]) -> result[8]', clocked: true,
    rows: table(['step'], ['result'], [[1, 5], [1, 8], [1, 17], [1, 16], [1, 42], [1, 42]]),
    solution: ['next: Wire[8]', 'result = Reg8(next)', 'line = Counter(step)', 'now = Program(line)', 'next = Alu(result, now.value, now.op)'], reward: 'You built a computer out of NAND gates.',
  },
];

export function levelOf(chip: string): Level | null {
  return LEVELS.find((level) => level.chip === chip) ?? null;
}

export function solvedChip(level: Level): string {
  return `chip ${level.header}:\n${level.solution.map((line) => `    ${line}`).join('\n')}`;
}

export function openOutputs(level: Level): string[] {
  return Object.keys(level.rows[0].expect);
}

export function emptyChip(level: Level): string {
  return `chip ${level.header}:\n${openOutputs(level).map((name) => `    ${name} = _`).join('\n')}`;
}

function neededChips(chips: string[], found: ReadonlySet<string> = new Set()): ReadonlySet<string> {
  return chips.reduce((all, chip) => {
    if (all.has(chip)) return all;
    return neededChips(levelOf(chip)?.chips ?? [], new Set([...all, chip]));
  }, found);
}

export function withLevel(source: string, level: Level): string {
  const existing = new Set(chipNames(source));
  const missing = [...neededChips(level.chips)].filter((chip) => !existing.has(chip));
  const parts = missing.map((chip) => {
    const earlier = levelOf(chip);
    return earlier ? solvedChip(earlier) : GIVEN[chip];
  });
  const own = existing.has(level.chip) ? [] : [emptyChip(level)];
  return `${[source.trim(), ...parts, ...own].filter(Boolean).join('\n\n')}\n`;
}
