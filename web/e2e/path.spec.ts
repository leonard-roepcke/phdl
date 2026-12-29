import { expect, test } from '@playwright/test';
import { addPart, chooseLevel, connect } from './helpers';

const SOLUTIONS: { chip: string; parts: string[]; wires: [string, string][] }[] = [
  { chip: 'Wire', parts: [], wires: [['a', 'x']] },
  { chip: 'Not', parts: ['NAND'], wires: [['a', 'nand1.0'], ['a', 'nand1.1'], ['nand1', 'x']] },
  { chip: 'And', parts: ['NAND', 'Not'], wires: [['a', 'nand1.0'], ['b', 'nand1.1'], ['nand1', 'not1'], ['not1', 'x']] },
  { chip: 'Or', parts: ['Not', 'Not', 'NAND'], wires: [['a', 'not1'], ['b', 'not2'], ['not1', 'nand1.0'], ['not2', 'nand1.1'], ['nand1', 'x']] },
  { chip: 'Xor', parts: ['Or', 'NAND', 'And'], wires: [['a', 'or1.0'], ['b', 'or1.1'], ['a', 'nand1.0'], ['b', 'nand1.1'], ['or1', 'and1.0'], ['nand1', 'and1.1'], ['and1', 'x']] },
  { chip: 'Mux', parts: ['Not', 'And', 'And', 'Or'], wires: [['sel', 'not1'], ['a', 'and1.0'], ['not1', 'and1.1'], ['b', 'and2.0'], ['sel', 'and2.1'], ['and1', 'or1.0'], ['and2', 'or1.1'], ['or1', 'x']] },
  { chip: 'HalfAdder', parts: ['Xor', 'And'], wires: [['a', 'xor1.0'], ['b', 'xor1.1'], ['a', 'and1.0'], ['b', 'and1.1'], ['xor1', 'sum'], ['and1', 'carry']] },
  { chip: 'FullAdder', parts: ['HalfAdder', 'HalfAdder', 'Or'], wires: [['a', 'halfAdder1.0'], ['b', 'halfAdder1.1'], ['halfAdder1.1', 'halfAdder2.0'], ['c', 'halfAdder2.1'], ['halfAdder1.0', 'or1.0'], ['halfAdder2.0', 'or1.1'], ['halfAdder2.1', 'sum'], ['or1', 'carry']] },
  { chip: 'Add2', parts: ['HalfAdder', 'FullAdder'], wires: [['a0', 'halfAdder1.0'], ['b0', 'halfAdder1.1'], ['a1', 'fullAdder1.0'], ['b1', 'fullAdder1.1'], ['halfAdder1.0', 'fullAdder1.2'], ['halfAdder1.1', 's0'], ['fullAdder1.1', 's1'], ['fullAdder1.0', 's2']] },
  { chip: 'Keep', parts: ['Mux', 'Reg'], wires: [['mux1', 'reg1'], ['reg1', 'mux1.0'], ['d', 'mux1.1'], ['load', 'mux1.2'], ['reg1', 'q']] },
  { chip: 'Counter', parts: ['Add8', 'Reg8'], wires: [['add81', 'reg81'], ['reg81', 'add81.0'], ['step', 'add81.1'], ['reg81', 'count']] },
  { chip: 'Alu', parts: ['Add8', 'And8', 'Mux8'], wires: [['a', 'add81.0'], ['b', 'add81.1'], ['a', 'and81.0'], ['b', 'and81.1'], ['add81', 'mux81.0'], ['and81', 'mux81.1'], ['op', 'mux81.2'], ['mux81', 'x']] },
  { chip: 'Computer', parts: ['Counter', 'Program', 'Alu', 'Reg8'], wires: [['step', 'counter1'], ['counter1', 'program1'], ['alu1', 'reg81'], ['reg81', 'alu1.0'], ['program1.0', 'alu1.1'], ['program1.1', 'alu1.2'], ['reg81', 'result']] },
];

test('a beginner builds a computer from NAND gates by dragging wires', async ({ page }) => {
  await chooseLevel(page, 'beginner');
  const card = page.locator('.path-card');
  for (const { chip, parts, wires } of SOLUTIONS) {
    await test.step(chip, async () => {
      await expect(card).toHaveAttribute('data-chip', chip);
      await expect(card).not.toHaveClass(/is-solved/);
      for (const part of parts) await addPart(page, part);
      for (const [from, to] of wires) await connect(page, from, to);
      await expect(card).toHaveClass(/is-solved/);
      await card.locator('.path-next').click();
    });
  }
  await expect(card).toHaveCount(0);
  await expect(page.locator('.chip-select')).toHaveValue('Main');
  await expect(page.locator('.visual-palette')).toBeHidden();
});

test('progress, hints, the overview and starting over work', async ({ page }) => {
  await chooseLevel(page, 'beginner');
  const card = page.locator('.path-card');
  await connect(page, 'a', 'x');
  await card.locator('.path-next').click();
  await expect(card).toHaveAttribute('data-chip', 'Not');
  await expect(page.locator('.palette-parts button')).toHaveText(['NAND']);
  await card.locator('.path-hint').click();
  await expect(card.locator('.path-hints p')).toHaveCount(1);
  await addPart(page, 'NAND');
  await expect(card.locator('.path-hints p')).toHaveCount(1);
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(card).toHaveAttribute('data-chip', 'Not');
  await expect(card.locator('.mn-steps__bar .is-done')).toHaveCount(1);
  await expect(page.locator('.world .node')).toHaveCount(3);
  await card.getByLabel('Start this puzzle over').click();
  await expect(page.locator('.world .node')).toHaveCount(2);
  await card.locator('.path-head').click();
  await page.locator('.path-stop[data-chip="HalfAdder"]').click();
  await expect(card).toHaveAttribute('data-chip', 'HalfAdder');
  await card.locator('tr[data-row="3"]').click();
  await expect(card.locator('tr[data-row="3"]')).toHaveClass(/is-now/);
});
