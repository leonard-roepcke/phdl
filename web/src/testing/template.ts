import type { CompileSuccess, PortInfo } from '../engine/types';

function assignments(ports: PortInfo[], keyword: string, operator: string): string[] {
  if (ports.length === 0) return [];
  return [`    ${keyword}${ports.map((port) => `${port.name} ${operator} 0`).join(', ')}`];
}

export function testTemplate(designName: string, design: CompileSuccess | null): string {
  const header = [
    `# Tests for ${designName}. Press Ctrl+Enter or "Run tests" to run them.`,
    '# Each test simulates one chip from the design, starting from a fresh state.',
    '#   name = value, …       set inputs (decimal, 0x.., 0b..)',
    '#   step / step N          advance the clock',
    '#   reset                  reset all registers',
    '#   assert name == value   check an output (or !=)',
    `#   use "other.phdl"        test a different design file`,
    '',
  ];
  if (!design) return [...header, 'test Main "describe what it does":', '    a = 0', '    assert out == 0', ''].join('\n');
  const inputs = design.inputs.filter((port) => port.name !== design.clock);
  const body = [...assignments(inputs, '', '='), ...(design.clock ? ['    step'] : []), ...assignments(design.outputs, 'assert ', '==')];
  return [...header, `test ${design.top} "all zero":`, ...(body.length > 0 ? body : ['    step']), ''].join('\n');
}
