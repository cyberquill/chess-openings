import { expect, test, type Page } from '@playwright/test';
import { Chess } from 'chess.js';
import { OPENINGS } from '../src/data';

/** Click-move on the chessground board, honouring orientation. */
async function move(page: Page, from: string, to: string) {
  const board = page.locator('.study cg-board');
  const box = (await board.boundingBox())!;
  const flipped = await page.locator('.study .cg-wrap.orientation-black').count();
  const at = (sq: string) => {
    let f = sq.charCodeAt(0) - 97;
    let r = Number(sq[1]) - 1;
    if (flipped) [f, r] = [7 - f, 7 - r];
    const s = box.width / 8;
    return { x: box.x + s * f + s / 2, y: box.y + s * (7 - r) + s / 2 };
  };
  const a = at(from);
  const b = at(to);
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => {
    throw e;
  });
  await page.addInitScript(() => {
    localStorage.setItem('co.sound', 'off');
    localStorage.setItem('co.eval', 'off');
  });
});

test('home lists all eight openings', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.ocard')).toHaveCount(8);
});

for (const o of OPENINGS) {
  test(`${o.name}: every tab renders and steps through`, async ({ page }) => {
    await page.goto(`/#/o/${o.id}/lines`);
    await expect(page.locator('.panel__opening h1')).toHaveText(o.name);
    await page.locator('.controls [aria-label^="End"]').click();
    await expect(page.locator('.ml__move.is-current')).toHaveCount(1);
    for (const tab of ['ideas', 'tactics', 'game']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      await expect(page.locator('.panel__body')).not.toBeEmpty();
    }
  });
}

test('practice mode completes the London main line', async ({ page }) => {
  const o = OPENINGS.find((x) => x.id === 'london')!;
  await page.goto('/#/o/london/lines?mode=practice');
  const c = new Chess();
  for (const step of o.mainLine.moves) {
    const m = c.move(step.san);
    if (m.color === 'w') {
      await expect(page.locator(`.study co-board[data-awaiting="${m.before}"]`)).toHaveCount(1);
      await move(page, m.from, m.to);
    }
  }
  await expect(page.locator('.coach__bubble--success')).toContainText('Perfect');
});

test('first tactic of every opening is solvable', async ({ page }) => {
  for (const o of OPENINGS) {
    const t = o.tactics[0];
    await page.goto(`/#/o/${o.id}/tactics?puzzle=0`);
    const c = new Chess();
    if (t.moves) for (const san of t.moves.split(/\s+/)) c.move(san);
    else c.load(t.fen!);
    for (let i = 0; i < t.solution.length; i++) {
      const m = c.move(t.solution[i]);
      if (i % 2 === 0) {
        // The board accepts input only once the opponent's scripted reply has landed.
        await expect(page.locator(`.study co-board[data-awaiting="${m.before}"]`)).toHaveCount(1);
        await move(page, m.from, m.to);
      }
    }
    await expect(page.locator('.coach__bubble--success'), o.name).toContainText('Solved');
  }
});
