import { BASE, assert, launch } from './helpers';

const expected = [
  ['5+5', '超快：5分钟 + 每步5秒'],
  ['15+15', '快棋：15分钟 + 每步15秒'],
  ['30+30', '慢棋：30分钟 + 每步30秒'],
  ['10+0', '10分钟包干'],
  ['20+0', '20分钟包干'],
  ['30+0', '30分钟包干'],
];

const browser = await launch();
try {
  const fresh = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await fresh.goto(BASE + '#/lobby');
  const trigger = fresh.getByRole('button', { name: '选择时限' });
  await trigger.waitFor();
  assert(await trigger.getAttribute('data-value') === '15+15', '首次进入应默认快棋');
  await trigger.click();
  const actual = await fresh.getByRole('menuitemradio').evaluateAll((options) =>
    options.map((option) => [option.getAttribute('data-value'), option.textContent?.trim()]),
  );
  assert(JSON.stringify(actual) === JSON.stringify(expected), `下拉选项与顺序不正确：${JSON.stringify(actual)}`);
  const arrowInset = await trigger.evaluate((button) =>
    button.getBoundingClientRect().right - button.querySelector('svg')!.getBoundingClientRect().right,
  );
  assert(arrowInset >= 14, '下拉箭头应与右边框保留间距');
  const colors = await trigger.evaluate((button) => ({
    border: getComputedStyle(button).borderTopColor,
    arrow: getComputedStyle(button.querySelector('svg')!).color,
    check: getComputedStyle(document.querySelector('.time-control-check svg')!).color,
  }));
  assert(colors.arrow === colors.border && colors.check === colors.border, '箭头和对勾应使用描边颜色');
  await fresh.screenshot({ path: '/private/tmp/xiangqi-time-dropdown-mobile.png' });
  const menuBox = await fresh.getByRole('menu', { name: '时限' }).boundingBox();
  assert(!!menuBox && menuBox.x >= 0 && menuBox.x + menuBox.width <= 375, '移动端菜单应在视口内');
  await fresh.getByRole('menuitemradio', { name: '慢棋：30分钟 + 每步30秒' }).click();
  assert(await trigger.getAttribute('data-value') === '30+30', '选择菜单项后应更新时限');
  const box = await trigger.boundingBox();
  assert(!!box && box.x >= 0 && box.x + box.width <= 375, '移动端下拉框应在视口内');

  const legacy = await browser.newPage();
  await legacy.addInitScript(() => localStorage.setItem('xq.tc', '5+3'));
  await legacy.goto(BASE + '#/lobby');
  assert(await legacy.getByRole('button', { name: '选择时限' }).getAttribute('data-value') === '15+15', '旧时限应回退到快棋');
  await legacy.getByRole('button', { name: '选择时限' }).click();
  await legacy.screenshot({ path: '/private/tmp/xiangqi-time-dropdown-desktop.png' });

  const saved = await browser.newPage();
  await saved.addInitScript(() => localStorage.setItem('xq.tc', '20+0'));
  await saved.goto(BASE + '#/lobby');
  assert(await saved.getByRole('button', { name: '选择时限' }).getAttribute('data-value') === '20+0', '有效的旧偏好应保留');
} finally {
  await browser.close();
}
