import type { TestStep, TestSuite } from './parse.ts';

export type StepShape =
  | { kind: 'set'; name: string; value: bigint }
  | { kind: 'step'; count: number }
  | { kind: 'reset' }
  | { kind: 'assert'; name: string; equal: boolean; value: bigint };

function stepShape(step: TestStep): StepShape {
  if (step.kind === 'set') return { kind: 'set', name: step.name, value: step.value };
  if (step.kind === 'step') return { kind: 'step', count: step.count };
  if (step.kind === 'reset') return { kind: 'reset' };
  return { kind: 'assert', name: step.name, equal: step.equal, value: step.value };
}

export function suiteShape(suite: TestSuite): { chip: string; title: string; steps: StepShape[] }[] {
  return suite.tests.map((test) => ({ chip: test.chip, title: test.title, steps: test.steps.map(stepShape) }));
}
