import { BASE, assert, launch, watchErrors } from './helpers';

const browser = await launch();
try {
  const a = await browser.newPage();
  const b = await browser.newPage();
  const errors = [...watchErrors(a, 'A'), ...watchErrors(b, 'B')];
  await a.goto(BASE + '#/lobby');
  await a.getByRole('button', { name: '创建房间' }).click();
  await a.waitForURL(/#\/room\/\d{6}/);
  await b.goto(a.url());
  await b.locator('svg.board').waitFor();
  await a.getByRole('button', { name: '认输' }).waitFor();
  await b.getByRole('button', { name: '认输' }).waitFor();

  await a.getByRole('textbox', { name: '聊天消息' }).fill('聊天中结束对局');
  await a.getByRole('button', { name: '发送消息' }).click();
  await a.locator('.room-chat-message', { hasText: '聊天中结束对局' }).waitFor();
  await b.locator('.room-chat-message', { hasText: '聊天中结束对局' }).waitFor();
  const sender = a.locator('.room-chat-message', { hasText: '聊天中结束对局' }).locator('b');
  assert((await sender.textContent())?.endsWith('：'), '聊天用户名后应显示冒号');

  b.once('dialog', (dialog) => dialog.accept());
  await b.getByRole('button', { name: '认输' }).click();
  await a.getByRole('heading', { name: '你赢了' }).waitFor({ timeout: 5000 });
  await b.getByRole('heading', { name: '你输了' }).waitFor({ timeout: 5000 });
  assert(errors.length === 0, `页面错误：${errors.join('; ')}`);
} finally {
  await browser.close();
}
