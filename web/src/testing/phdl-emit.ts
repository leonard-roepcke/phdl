import type { TestCase, TestStep, TestSuite } from './parse.ts';
import { unsigned, widthIn, type PortTable } from './ports.ts';

function literal(value: bigint, width: number): string {
  const plain = unsigned(value, width);
  return plain < 256n ? plain.toString() : `0x${plain.toString(16)}`;
}

function stepLine(group: TestStep[], test: TestCase, ports: PortTable): string {
  const width = (name: string) => widthIn(ports.get(test.chip), name);
  const first = group[0];
  if (first.kind === 'reset') return 'reset';
  if (first.kind === 'step') return first.count === 1 ? 'step' : `step ${first.count}`;
  if (first.kind === 'set') return group.map((step) => (step.kind === 'set' ? `${step.name} = ${literal(step.value, width(step.name))}` : '')).join(', ');
  const asserts = group.map((step) => (step.kind === 'assert' ? `${step.name} ${step.equal ? '==' : '!='} ${literal(step.value, width(step.name))}` : ''));
  return `assert ${asserts.join(', ')}`;
}

function grouped(steps: TestStep[]): TestStep[][] {
  const groups: TestStep[][] = [];
  for (const step of steps) {
    const last = groups.at(-1);
    const joins = last && (step.kind === 'set' || step.kind === 'assert') && last[0].kind === step.kind;
    if (joins) last.push(step);
    else groups.push([step]);
  }
  return groups;
}

function emitCase(test: TestCase, ports: PortTable): string[] {
  const title = test.title === test.chip ? '' : ` "${test.title.replace(/"/g, "'")}"`;
  const body = grouped(test.steps).map((group) => `    ${stepLine(group, test, ports)}`);
  return [`test ${test.chip}${title}:`, ...body, ''];
}

export function emitPhdlTests(suite: TestSuite, ports: PortTable): string {
  const head = suite.design ? [`use "${suite.design}"`, ''] : [];
  return [...head, ...suite.tests.flatMap((test) => emitCase(test, ports))].join('\n');
}
