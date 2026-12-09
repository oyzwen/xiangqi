import { BASE, assert, launch } from './helpers';

const browser = await launch();
try {
  const name = `头像验证${Date.now().toString(36).slice(-6)}`;
  const password = 'avatar-test-password';
  const context = await browser.newContext();
  const page = await context.newPage();
  const registered = await page.request.post(BASE + 'api/auth/register', { data: { name, password } });
  assert(registered.ok(), '本地测试账号应注册成功');
  const initial = await registered.json() as { token: string; user: object };
  await page.addInitScript(({ token, user }) => {
    localStorage.setItem('xq.token', token);
    localStorage.setItem('xq.user', JSON.stringify(user));
  }, initial);
  await page.goto(BASE + '#/profile');
  const avatar = page.getByRole('button', { name: '更换头像' });
  await avatar.waitFor();

  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 200;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#687aa3';
    ctx.fillRect(0, 0, 300, 200);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[aria-label="选择头像图片"]').setInputFiles({
    name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  });
  await avatar.locator('img').waitFor({ timeout: 10000 });
  assert(await page.getByText('Not Found').count() === 0, '上传不应返回 Not Found');
  await page.reload();
  await avatar.locator('img').waitFor();

  const second = await browser.newContext();
  const otherDevice = await second.newPage();
  const login = await otherDevice.request.post(BASE + 'api/auth/login', { data: { name, password } });
  assert(login.ok(), '另一设备应能登录');
  const credentials = await login.json() as { token: string; user: { avatar: string | null } };
  assert(credentials.user.avatar?.startsWith('data:image/jpeg;base64,'), '登录响应应包含已保存头像');
  await otherDevice.addInitScript(({ token, user }) => {
    localStorage.setItem('xq.token', token);
    localStorage.setItem('xq.user', JSON.stringify(user));
  }, credentials);
  await otherDevice.goto(BASE + '#/profile');
  await otherDevice.getByRole('button', { name: '更换头像' }).locator('img').waitFor();
} finally {
  await browser.close();
}
