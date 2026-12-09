// 在线对局端到端测试：npx tsx e2e/online.ts
// 需要先启动：服务端（端口 3000）与网页开发服务器（端口 5173，已代理 /api 与 /socket.io）
import type { Page } from 'playwright';
import { BASE, assert, boardFen, clickMove, launch, waitTurn, watchErrors } from './helpers';

const stamp = Date.now().toString(36).slice(-5);
const browser = await launch();
const ctxA = await browser.newContext({ viewport: { width: 1100, height: 800 } });
const ctxB = await browser.newContext({ viewport: { width: 1100, height: 800 } });
const A = await ctxA.newPage();
const B = await ctxB.newPage();
const errors = [...watchErrors(A, 'A'), ...watchErrors(B, 'B')];
// 刷新页面时 socket 正常断开会打印连接错误，测试只关心页面异常
const realErrors = () => errors.filter((e) => !e.includes('WebSocket') && !e.includes('ERR_CONNECTION'));

async function register(page: Page, name: string) {
  await page.goto(BASE + '#/profile');
  await page.getByRole('button', { name: '没有账号？注册' }).click();
  await page.getByPlaceholder('用户名').fill(name);
  await page.getByPlaceholder('密码').fill('secret123');
  await page.getByRole('button', { name: '注册', exact: true }).click();
  await page.getByRole('button', { name: '退出登录' }).waitFor();
  const text = await page.locator('.card').first().innerText();
  assert(text.includes('1500'), `${name} 初始等级分应为 1500`);
}

async function play(page: Page, uci: string) {
  const before = await boardFen(page);
  await clickMove(page, uci);
  await page.waitForFunction((f) => document.querySelector('svg.board')?.getAttribute('data-fen') !== f, before, { timeout: 5000 });
}

/** 返回 page 执哪方 */
async function myColor(page: Page): Promise<'r' | 'b'> {
  return (await page.locator('svg.board').getAttribute('data-flipped')) === '1' ? 'b' : 'r';
}

const nameA = `甲${stamp}`;
const nameB = `乙${stamp}`;
console.log('1. 注册两个账号');
await register(A, nameA);
await register(B, nameB);

console.log('2. 随机匹配');
for (const p of [A, B]) {
  await p.goto(BASE + '#/lobby');
  await p.getByRole('button', { name: '选择时限' }).click();
  await p.getByRole('menuitemradio', { name: '10分钟包干' }).click();
}
await A.getByRole('button', { name: '开始匹配' }).click();
await A.getByText('正在寻找对手').waitFor();
await B.getByRole('button', { name: '开始匹配' }).click();
await A.waitForURL(/#\/room\/\d{6}/, { timeout: 10000 });
await B.waitForURL(/#\/room\/\d{6}/, { timeout: 10000 });
assert(A.url() === B.url(), '两人应进入同一房间');
await A.locator('svg.board').waitFor();
await B.locator('svg.board').waitFor();
await A.getByText(/排位/).first().waitFor();

const colorA = await myColor(A);
const red = colorA === 'r' ? A : B;
const black = colorA === 'r' ? B : A;
const redName = colorA === 'r' ? nameA : nameB;
console.log(`   红方 ${redName}`);

console.log('3. 走子同步、悔棋');
await waitTurn(red, 'r');
await play(red, 'b2b4');
await waitTurn(black, 'b');
// 黑方请求悔棋前得先走一步；这里改为红方请求悔棋，黑方同意
await red.getByRole('button', { name: '悔棋' }).click();
await black.getByText('对方请求悔棋').waitFor();
await black.getByRole('button', { name: '同意' }).click();
await waitTurn(red, 'r');
assert((await boardFen(red)).startsWith('rnbakabnr/9/1c5c1'), '悔棋后应回到初始局面');
assert((await boardFen(black)) === (await boardFen(red)), '双方局面一致');

console.log('4. 断线重连');
await play(red, 'b2b4');
await waitTurn(black, 'b');
const url = black.url();
await black.goto(BASE + '#/');
await red.getByText(/断线，\d+ 秒后判负/).waitFor({ timeout: 5000 });
await black.goto(url);
await black.locator('svg.board').waitFor();
await waitTurn(black, 'b');
assert((await boardFen(black)) === (await boardFen(red)), '重连后局面恢复');
await red.waitForFunction(() => !document.body.innerText.match(/断线，\d+ 秒后判负/), null, { timeout: 5000 });

console.log('5. 走完速杀，检查结算');
const rest = ['a9a8', 'b4c4', 'f9e8', 'c4c9'];
for (let i = 0; i < rest.length; i++) {
  const p = i % 2 === 0 ? black : red;
  await waitTurn(p, i % 2 === 0 ? 'b' : 'r');
  await play(p, rest[i]);
}
await red.getByRole('heading', { name: '你赢了' }).waitFor({ timeout: 5000 });
await black.getByRole('heading', { name: '你输了' }).waitFor({ timeout: 5000 });
await red.getByText(/等级分 \+\d+/).waitFor({ timeout: 5000 });
await red.screenshot({ path: 'e2e/out-online.png' });

console.log('6. 战绩与复盘');
await red.goto(BASE + '#/profile');
await red.getByText('最近对局').waitFor();
await red.locator('.list-item', { hasText: '胜' }).first().waitFor({ timeout: 5000 });
const card = await red.locator('.card').first().innerText();
assert(/胜 1/.test(card), '红方战绩应为胜 1');
assert(!card.includes('等级分 1500'), '红方等级分应已变化');
await red.locator('.list-item', { hasText: '胜' }).first().click();
await red.waitForURL(/#\/replay\/online\//);
await red.getByText('第 5 / 5 步').waitFor({ timeout: 10000 });

console.log('7. 好友房间号 + 观战');
await A.goto(BASE + '#/lobby');
await A.getByRole('button', { name: '创建房间' }).click();
await A.waitForURL(/#\/room\/\d{6}/);
const roomId = A.url().match(/room\/(\d{6})/)![1];
await A.getByText('等待对手加入').waitFor();
await B.goto(BASE + '#/lobby');
await B.getByPlaceholder('输入 6 位房间号').fill(roomId);
await B.getByRole('button', { name: '加入 / 观战' }).click();
await B.locator('svg.board').waitFor();
await A.getByText(/轮到你走|等待对方走棋/).waitFor({ timeout: 5000 });
// 第三人观战（游客）
const ctxC = await browser.newContext();
const C = await ctxC.newPage();
await C.goto(BASE + `#/room/${roomId}`);
await C.getByText('观战中').waitFor({ timeout: 10000 });
await A.getByText('观战 1').waitFor({ timeout: 5000 });
// 认输
const resigner = (await myColor(A)) === 'r' ? A : B;
resigner.once('dialog', (d) => d.accept());
await resigner.getByRole('button', { name: '认输' }).click();
await C.getByRole('heading', { name: /红方胜|黑方胜/ }).waitFor({ timeout: 5000 });

await browser.close();
if (realErrors().length) {
  console.error(realErrors().join('\n'));
  process.exit(1);
}
console.log('在线对局 e2e 通过');
