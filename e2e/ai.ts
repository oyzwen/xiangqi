// 人机对战端到端测试：npx tsx e2e/ai.ts（需先启动 web 开发服务器）
import { BASE, assert, boardFen, clickMove, launch, pickMove, waitTurn, watchErrors } from './helpers';

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
const errors = watchErrors(page, 'ai');

await page.goto(BASE + '#/ai');
// 等待引擎加载（首次需下载 50MB 权重）
await page.getByRole('button', { name: '开始对局' }).and(page.locator(':not([disabled])')).waitFor({ timeout: 120000 });
await page.getByRole('button', { name: '中级' }).click();
await page.getByRole('button', { name: '执红先走' }).click();
await page.getByRole('button', { name: '开始对局' }).click();
await page.locator('svg.board').waitFor();

let plies = 0;
for (let i = 0; i < 12; i++) {
  await waitTurn(page, 'r');
  if (await page.locator('.modal').count()) break;
  const fen = await boardFen(page);
  const mv = pickMove(fen);
  if (!mv) break;
  await clickMove(page, mv);
  // 我方走完后局面应该轮到黑方，再等电脑回应
  await page.waitForFunction((f) => document.querySelector('svg.board')?.getAttribute('data-fen') !== f, fen, { timeout: 5000 });
  plies++;
  if (await page.locator('.modal').count()) break;
}
await page.screenshot({ path: 'e2e/out-ai.png' });
const moveCount = await page.locator('.move-list .mv').count();
console.log(`我方走了 ${plies} 步，着法列表共 ${moveCount} 格`);
assert(plies >= 3, '至少应完成 3 个回合');

// 若已终局，关掉结果框；悔棋后可继续下
if (await page.locator('.modal').count()) await page.getByRole('button', { name: '关闭' }).click();
// 悔棋：退回到我方走棋
const before = await boardFen(page);
await page.getByRole('button', { name: '悔棋' }).click();
await waitTurn(page, 'r');
assert((await boardFen(page)) !== before, '悔棋后局面应改变');

// 提示：应显示一个提示圈
await page.getByRole('button', { name: '提示' }).click();
await page.locator('circle.hint').first().waitFor({ timeout: 15000 });

await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('人机对战 e2e 通过');
