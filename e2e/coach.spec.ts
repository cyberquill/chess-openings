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

const awaiting = (page: Page, fen: string) => page.locator(`.study co-board[data-awaiting="${fen}"]`);
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ENGINE_TIMEOUT = 45_000;

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => {
    throw e;
  });
  await page.addInitScript(() => {
    localStorage.setItem('co.sound', 'off');
    localStorage.setItem('co.eval', 'off');
  });
});

test('practice: a non-book move gets a coach card and Try again restores the position', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/#/o/london/lines?mode=practice');
  const c = new Chess();
  c.move('d4');
  c.move('d5');
  const beforeFen = c.fen();
  await expect(awaiting(page, START)).toHaveCount(1);
  await move(page, 'd2', 'd4');
  await expect(awaiting(page, beforeFen)).toHaveCount(1);

  await move(page, 'b1', 'c3');
  await expect(page.locator('[data-testid="coach-card"] .vbadge')).toBeVisible({ timeout: ENGINE_TIMEOUT });
  await expect(page.locator('[data-testid="coach-card"] .coachcard__source')).toBeVisible();
  // The learner's move stays on the board until they act.
  await expect(page.locator('.study cg-board piece.knight.white').first()).toBeVisible();

  await page.locator('[data-action="retry"]').click();
  await expect(awaiting(page, beforeFen)).toHaveCount(1);
  await move(page, 'c1', 'f4');
  await expect(page.locator('.ml__move[aria-label="Bf4"]')).toBeVisible();
  expect(errors.filter((e) => !/favicon|404/.test(e))).toEqual([]);
});

test('learn: playing off-book opens the What-if sandbox, the opponent replies, Back to the line restores', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/#/o/london/lines');
  await expect(awaiting(page, START)).toHaveCount(1);
  await move(page, 'e2', 'e4');

  const crumbs = page.locator('[data-testid="sandbox-crumbs"]');
  await expect(crumbs).toContainText('Main line');
  await expect(crumbs).toContainText('your idea');
  await expect(page.locator('[data-testid="coach-card"] .vbadge')).toBeVisible({ timeout: ENGINE_TIMEOUT });
  // 1.e4 + the engine's reply
  await expect(page.locator('.var .var__move')).toHaveCount(2, { timeout: ENGINE_TIMEOUT });
  await expect(page.locator('.crumbs ~ .coach .coachcard__foot')).toContainText('replies', { timeout: 5_000 });

  await page.locator('[data-action="back"]').click();
  await expect(page.locator('[data-testid="sandbox-crumbs"]')).toHaveCount(0);
  await expect(awaiting(page, START)).toHaveCount(1);
  await expect(page.locator('.ml__move.is-current')).toHaveCount(0);
});

test('learn: playing the next book move just advances the line', async ({ page }) => {
  await page.goto('/#/o/london/lines');
  await expect(awaiting(page, START)).toHaveCount(1);
  await move(page, 'd2', 'd4');
  await expect(page.locator('[data-testid="sandbox-crumbs"]')).toHaveCount(0);
  await expect(page.locator('.ml__move.is-current')).toContainText('d4');
});

test('tactics: a wrong move shows a coach card with Try again', async ({ page }) => {
  test.setTimeout(90_000);
  const o = OPENINGS.find((x) => x.id === 'london')!;
  const t = o.tactics[0];
  await page.goto('/#/o/london/tactics?puzzle=0');
  const c = new Chess();
  if (t.moves) for (const san of t.moves.split(/\s+/)) c.move(san);
  else c.load(t.fen!);
  const fen = c.fen();
  const solution = c.move(t.solution[0]);
  c.undo();
  const wrong = c.moves({ verbose: true }).find((m) => m.san !== solution.san && !m.san.endsWith('#') && !m.san.includes('x') && !m.san.includes('+'))!;
  await expect(awaiting(page, fen)).toHaveCount(1);
  await move(page, wrong.from, wrong.to);
  await expect(page.locator('[data-testid="coach-card"] .vbadge')).toBeVisible({ timeout: ENGINE_TIMEOUT });
  await page.locator('[data-action="retry"]').click();
  await expect(awaiting(page, fen)).toHaveCount(1);
});
