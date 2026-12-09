import { chromium, type Browser, type Page } from 'playwright';
import { Position, moveFrom, moveTo, rowOf, colOf, uciToMove } from '@xq/core';

export const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function launch(): Promise<Browser> {
  return chromium.launch({ executablePath: CHROME, headless: true });
}

/** 收集页面错误，测试结束时检查 */
export function watchErrors(page: Page, tag: string): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[${tag}] console: ${m.text()}`);
  });
  return errors;
}

export async function boardFen(page: Page, nth = 0): Promise<string> {
  const fen = await page.locator('svg.board').nth(nth).getAttribute('data-fen');
  if (!fen) throw new Error('找不到棋盘');
  return fen;
}

/** 通过点击两个格子走一步 */
export async function clickMove(page: Page, uci: string, nth = 0) {
  const board = page.locator('svg.board').nth(nth);
  const box = (await board.boundingBox())!;
  const flipped = (await board.getAttribute('data-flipped')) === '1';
  const m = uciToMove(uci)!;
  for (const s of [moveFrom(m), moveTo(m)]) {
    let r = rowOf(s);
    let c = colOf(s);
    if (flipped) {
      r = 9 - r;
      c = 8 - c;
    }
    const x = box.x + ((40 + c * 60) / 560) * box.width;
    const y = box.y + ((40 + r * 60) / 620) * box.height;
    await page.mouse.click(x, y);
  }
}

/** 等待轮到某方走棋 */
export async function waitTurn(page: Page, color: 'r' | 'b', timeout = 30000) {
  const want = color === 'r' ? ' w ' : ' b ';
  await page.waitForFunction(
    (w) => document.querySelector('svg.board')?.getAttribute('data-fen')?.includes(w),
    want,
    { timeout },
  );
}

/** 随机挑一个合法着法（优先吃子，让对局更快结束） */
export function pickMove(fen: string): string | null {
  const pos = Position.fromFen(fen);
  const moves = pos.legalMoves();
  if (!moves.length) return null;
  const caps = moves.filter((m) => pos.board[moveTo(m)]);
  const pool = caps.length && Math.random() < 0.7 ? caps : moves;
  const m = pool[Math.floor(Math.random() * pool.length)];
  const sq = (s: number) => 'abcdefghi'[colOf(s)] + (9 - rowOf(s));
  return sq(moveFrom(m)) + sq(moveTo(m));
}

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('断言失败：' + msg);
}
