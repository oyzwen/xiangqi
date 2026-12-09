// 启动页进度测试：pnpm exec tsx e2e/engine-loading.ts（需先启动 web 开发服务器）
import { BASE, assert, launch, watchErrors } from './helpers';

const browser = await launch();
const context = await browser.newContext();
const page = await context.newPage();
const errors = watchErrors(page, 'engine-loading');
const cdp = await context.newCDPSession(page);
await cdp.send('Network.enable');
await cdp.send('Network.emulateNetworkConditions', {
  offline: false,
  latency: 0,
  downloadThroughput: 12 * 1024 * 1024,
  uploadThroughput: 12 * 1024 * 1024,
});

await page.goto(BASE);
const download = page.getByRole('progressbar', { name: '引擎下载进度' });
await download.waitFor({ timeout: 30000 });
const pieces = page.locator('.engine-loading-pieces svg.engine-loading-piece');
assert(await pieces.count() === 2, '加载动画应使用两枚实际棋子 SVG');
const fills = await pieces.evaluateAll((icons) => icons.map((icon) => ({
  horn: icon.classList.contains('horn'),
  face: getComputedStyle(icon.querySelector('.piece-face')!).fill,
  glyph: !!icon.querySelector('.piece-text path'),
})));
assert(fills[0].horn && fills[1].horn && fills[0].glyph && fills[1].glyph
  && fills[0].face === 'rgb(187, 32, 40)' && fills[1].face === 'rgb(51, 51, 51)',
'加载动画应为牛角红帅和黑将');
await pieces.evaluateAll((icons) => icons.forEach((icon) => {
  const animation = icon.getAnimations()[0];
  animation?.pause();
  if (animation) animation.currentTime = 675;
}));
const collision = await pieces.evaluateAll((icons) => icons.map((icon) => {
  const box = icon.querySelector('.piece-face')!.getBoundingClientRect();
  return { left: box.left, right: box.right };
}));
assert(collision[1].left - collision[0].right < 0, '加载棋子相向运动后应相撞');
await page.screenshot({ path: '/private/tmp/xiangqi-engine-collision.png' });
await page.waitForFunction(() => {
  const bar = document.querySelector('[aria-label="引擎下载进度"]');
  const value = Number(bar?.getAttribute('aria-valuenow'));
  return value > 0 && value < 100;
}, { timeout: 30000 });
const percent = Number(await download.getAttribute('aria-valuenow'));
assert(await page.getByText(`正在下载引擎 ${percent}%`).isVisible(), '下载提示应与进度条数值一致');
await page.screenshot({ path: '/private/tmp/xiangqi-engine-download.png' });
await page.locator('.home-grid').waitFor({ timeout: 120000 });
const logo = page.getByRole('img', { name: '牛角红相棋子' });
assert(await logo.evaluate((element) => element.classList.contains('horn'))
  && await logo.locator('.piece-face').count() === 1 && await logo.locator('.piece-text path').count() === 1,
'首页应使用实际牛角红相棋子');
const desktopLogo = (await logo.boundingBox())!;
const desktopText = (await page.locator('.home .logo > div').boundingBox())!;
assert(Math.round(desktopLogo.width) === 48 && Math.abs(desktopLogo.height - desktopText.height) <= 6, '桌面首页 Logo 应与两行文字高度接近');
await page.screenshot({ path: '/private/tmp/xiangqi-home-desktop.png' });
await page.setViewportSize({ width: 390, height: 844 });
const mobileLogo = (await logo.boundingBox())!;
const mobileText = (await page.locator('.home .logo > div').boundingBox())!;
assert(Math.round(mobileLogo.width) === 44 && Math.abs(mobileLogo.height - mobileText.height) <= 6, '手机首页 Logo 应与两行文字高度接近');
await page.screenshot({ path: '/private/tmp/xiangqi-home-mobile.png' });
await page.setViewportSize({ width: 1280, height: 720 });

await cdp.send('Network.emulateNetworkConditions', {
  offline: false,
  latency: 0,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
await page.reload();
const cached = page.getByRole('progressbar', { name: '准备进度' });
await cached.waitFor();
await page.waitForFunction(() => {
  const bar = document.querySelector('[aria-label="准备进度"]');
  const value = Number(bar?.getAttribute('aria-valuenow'));
  return value > 0 && value < 100;
});
assert(await page.getByText('正在下载引擎', { exact: false }).count() === 0, '缓存命中时不应提示下载');
await page.screenshot({ path: '/private/tmp/xiangqi-engine-cached.png' });
await page.locator('.home-grid').waitFor({ timeout: 30000 });
await page.getByRole('link', { name: /人机对战/ }).click();
await page.getByRole('button', { name: '开始对局' }).click();
await page.locator('svg.board').waitFor({ timeout: 10000 });

await browser.close();
assert(errors.length === 0, errors.join('\n'));
console.log('启动页下载及缓存进度通过');
