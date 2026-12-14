import type { CompileSuccess, Engine, PortInfo, SourceMessage } from '../engine/types.ts';
import { formatHex, maskFor, parseHex } from '../util/hex.ts';
import type { TestCase, TestStep, TestSuite } from './parse.ts';

export interface TestResult {
  test: TestCase;
  failure: SourceMessage | null;
  step: TestStep | null;
}

interface CaseOutcome {
  failure: SourceMessage | null;
  step: TestStep | null;
  design: CompileSuccess | null;
}

export interface SuiteResult {
  results: TestResult[];
  last: CompileSuccess | null;
}

function failure(line: number, msg: string): SourceMessage {
  return { line, col: 1, msg };
}

function sameName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function findPort<T extends PortInfo>(ports: T[], name: string): T | undefined {
  return ports.find((port) => port.name === name) ?? ports.find((port) => sameName(port.name, name));
}

function describe(value: bigint, width: number): string {
  return width === 1 ? value.toString() : `${value} (${formatHex(value, width)})`;
}

async function readPort(engine: Engine, name: string): Promise<{ value: bigint; width: number } | null> {
  const port = findPort((await engine.view(''))?.ports ?? [], name);
  return port ? { value: parseHex(port.value), width: port.width } : null;
}

async function runStep(engine: Engine, design: CompileSuccess, step: TestStep): Promise<SourceMessage | null> {
  if (step.kind === 'reset') {
    await engine.reset();
    return null;
  }
  if (step.kind === 'step') {
    await engine.step(step.count);
    return null;
  }
  if (step.kind === 'set') return setInput(engine, design.inputs, design.clock, step);
  const port = await readPort(engine, step.name);
  if (!port) return failure(step.line, `${design.top} has no port '${step.name}'`);
  const expected = step.value & maskFor(port.width);
  if ((port.value === expected) === step.equal) return null;
  const relation = step.equal ? `expected ${describe(expected, port.width)}` : `expected anything but ${describe(expected, port.width)}`;
  return failure(step.line, `${step.name}: ${relation}, got ${describe(port.value, port.width)}`);
}

async function setInput(engine: Engine, inputs: PortInfo[], clock: string | null | undefined, step: Extract<TestStep, { kind: 'set' }>): Promise<SourceMessage | null> {
  if (clock && sameName(step.name, clock)) return failure(step.line, `'${step.name}' is the clock; use 'step' instead`);
  const port = findPort(inputs, step.name);
  if (!port) return failure(step.line, `no input named '${step.name}'`);
  if (step.value > maskFor(port.width)) return failure(step.line, `${step.value} does not fit in ${step.name}[${port.width}]`);
  await engine.setInput(port.name, formatHex(step.value, port.width), port.width);
  return null;
}

async function runTest(engine: Engine, design: TestedDesign, test: TestCase): Promise<CaseOutcome> {
  const compiled = await engine.compileLang(design.lang, design.source, test.chip);
  if (!compiled.ok) return { failure: failure(test.line, `design does not compile: line ${compiled.errors[0]?.line ?? 1}: ${compiled.errors[0]?.msg ?? 'unknown error'}`), step: null, design: null };
  if (!sameName(compiled.top, test.chip)) return { failure: failure(test.line, `no chip named '${test.chip}' in the design`), step: null, design: null };
  for (const step of test.steps) {
    const problem = await runStep(engine, compiled, step);
    if (problem) return { failure: problem, step, design: compiled };
  }
  return { failure: null, step: null, design: compiled };
}

export interface TestedDesign {
  lang: number;
  source: string;
}

export async function runSuite(engine: Engine, design: TestedDesign, suite: TestSuite, isStale: () => boolean = () => false): Promise<SuiteResult> {
  const results: TestResult[] = [];
  let last: CompileSuccess | null = null;
  for (const test of suite.tests) {
    if (isStale()) return { results, last };
    const outcome = await runTest(engine, design, test);
    results.push({ test, failure: outcome.failure, step: outcome.step });
    last = outcome.design ?? last;
  }
  const firstFailed = results.find((result) => result.failure);
  if (!firstFailed || firstFailed === results.at(-1)) return { results, last };
  const replay = await runTest(engine, design, firstFailed.test);
  return { results, last: replay.design ?? last };
}
