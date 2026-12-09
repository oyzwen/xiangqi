// 残局闯关端到端测试：npx tsx e2e/puzzles.ts（需先启动 web 开发服务器）
import { Position, moveFrom, moveTo, rowOf, colOf } from '@xq/core';
import { BASE, assert, boardFen, clickMove, launch, watchErrors } from './helpers';

function pickWrongMove(fen: string, rightUci: string): string {
  const pos = Position.fromFen(fen);
  const sq = (s: number) => 'abcdefghi'[colOf(s)] + (9 - rowOf(s));
  for (const m of pos.legalMoves()) {
    const uci = sq(moveFrom(m)) + sq(moveTo(m));
    if (uci !== rightUci) return uci;
  }
  throw new Error('找不到可用于测试的错误着法');
}

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = watchErrors(page, 'puzzles');

  await page.goto(BASE);
  await page.evaluate(() => localStorage.removeItem('xq.puzzles'));
  await page.locator('.home-grid').waitFor({ timeout: 120000 });
  await page.getByRole('link', { name: /残局闯关/ }).click();

  await page.locator('.puzzle-grid').waitFor();
  assert(await page.locator('.puzzle-cell').count() === 40, '应展示全部 40 道残局关卡');
  assert(await page.locator('.puzzle-cell.locked').count() === 39, '初始应有 39 关未解锁');

  await page.locator('.puzzle-cell[data-level="1"]').click();
  await page.locator('svg.board').waitFor();

  // 提示应显示引导箭头
  await page.getByRole('button', { name: '提示' }).click();
  await page.locator('circle.hint').first().waitFor({ timeout: 5000 });

  // 走错棋应给出提示并自动回退到原局面
  const startFen = await boardFen(page);
  const wrongUci = pickWrongMove(startFen, 'a2a9');
  await clickMove(page, wrongUci);
  await page.locator('.puzzle-feedback.error').waitFor({ timeout: 10000 });
  await page.waitForFunction((f) => document.querySelector('svg.board')?.getAttribute('data-fen') === f, startFen, { timeout: 5000 });

  // 走对第 1 步正解 a2a9，等待黑方应招 d9e8 后走第 2 步 b6b9 绝杀通关
  await clickMove(page, 'a2a9');
  await page.waitForFunction((f) => {
    const cur = document.querySelector('svg.board')?.getAttribute('data-fen');
    return !!cur && cur !== f && cur.includes(' w ');
  }, startFen, { timeout: 5000 });
  await clickMove(page, 'b6b9');
  await page.getByRole('heading', { name: '第 1 关通关！' }).waitFor({ timeout: 5000 });
  const saved = await page.evaluate(() => localStorage.getItem('xq.puzzles'));
  assert(saved && JSON.parse(saved).solved.includes(1), '通关后应保存第 1 关进度');
  assert(await page.locator('.modal button').count() === 1, '通关弹窗只显示挑战下一关按钮');

  // 通过唯一的通关按钮直接挑战第 2 关
  await page.locator('.modal').getByRole('button', { name: '挑战下一关' }).click();
  await page.getByRole('heading', { name: /第 2 关/ }).waitFor();
  await page.locator('svg.board').waitFor();
  assert(await page.locator('.puzzle-actions button').count() === 2, '对局侧栏只显示提示和返回列表');
  assert(await page.getByRole('button', { name: '提示' }).count() === 1, '侧栏应显示提示按钮');
  assert(await page.getByRole('button', { name: '返回列表' }).count() === 1, '侧栏应显示返回列表按钮');
  const actionWidth = await page.locator('.puzzle-actions').evaluate((el) => el.getBoundingClientRect().width);
  const hintWidth = (await page.getByRole('button', { name: '提示' }).boundingBox())?.width ?? 0;
  const listWidth = (await page.getByRole('button', { name: '返回列表' }).boundingBox())?.width ?? 0;
  const gap = await page.locator('.puzzle-actions').evaluate((el) => Number.parseFloat(getComputedStyle(el).columnGap));
  assert(Math.abs(hintWidth - listWidth) < 1 && Math.abs(actionWidth - hintWidth - listWidth - gap) < 2, '提示和返回列表按钮应并排等宽并占满侧栏');

  // 返回关卡列表，第 2 关应已解锁
  await page.getByRole('button', { name: '返回列表' }).click();
  await page.locator('.puzzle-grid').waitFor();
  assert(await page.locator('.puzzle-cell.done').count() === 1, '第 1 关应标记为已通关');
  assert(await page.locator('.puzzle-cell.locked').count() === 38, '通关第 1 关后应解锁第 2 关');

  assert(errors.length === 0, errors.join('\n'));
  console.log('残局闯关 e2e 通过');
} finally {
  await browser.close();
}
