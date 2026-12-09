import { BASE, assert, launch } from './helpers';

const user = {
  id: 'profile-layout-test', name: '测试用户名长度测试示例', rating: 1500,
  guest: false, games: 0, wins: 0, losses: 0, draws: 0, createdAt: 0,
  avatar: null as string | null,
};
const opponent = { id: 'profile-opponent', name: '黑方棋手', rating: 1500, guest: false };
const games = Array.from({ length: 35 }, (_, index) => ({
  id: `profile-game-${index}`,
  red: { ...user, name: '红方棋手' },
  black: opponent,
  result: '1-0', reason: 'resign', rated: false, tc: '20+0', moveCount: 28,
  createdAt: Date.UTC(2026, 10, 27, 11, 16, 9) - index * 60_000,
}));

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.addInitScript((profile) => {
    localStorage.setItem('xq.user', JSON.stringify(profile));
    localStorage.setItem('xq.token', 'profile-layout-test-token');
  }, user);
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/me/avatar' && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { avatar: string };
      user.avatar = body.avatar;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user }) });
    }
    const response = url.pathname === '/api/me' ? { user }
      : url.pathname.endsWith('/games') ? url.searchParams.has('before')
        ? { games: games.slice(30), next: null }
        : { games: games.slice(0, 30), next: 5 }
      : { users: [] };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
  });

  await page.goto(BASE + '#/profile');
  await page.getByRole('button', { name: '退出登录' }).waitFor();
  const avatar = page.getByRole('button', { name: '更换头像' });
  assert(await avatar.locator('svg').count() === 1, '未设置头像时应显示灰色默认头像');
  assert((await avatar.evaluate((button) => getComputedStyle(button).backgroundColor)) === 'rgb(217, 217, 217)', '默认头像应为灰色');
  const stats = await page.locator('.profile-account-stats').innerText();
  assert(stats.includes('等级分：1500') && stats.includes('对局：0') && stats.includes('胜率：0%'), '账号卡应显示带冒号的等级分、对局与胜率');
  const list = page.getByRole('region', { name: '最近对局' });
  await list.locator('.profile-game-item').nth(29).waitFor();
  const first = list.locator('.profile-game-item').first();
  const firstText = await first.innerText();
  assert(!firstText.includes('（红）') && !firstText.includes('（黑）'), '最近对局不应显示红黑括号');
  assert(!firstText.includes('20+0') && !firstText.includes('28 步'), '对局时间下方不应显示步数和时限');
  const expectedTime = await page.evaluate((createdAt) => new Date(createdAt).toLocaleString(), games[0].createdAt);
  assert(await first.locator('time').innerText() === expectedTime, '时间文字应只包含日期和时间');
  const colors = await first.evaluate((item) => ({
    red: getComputedStyle(item.querySelector('.profile-game-name.red')!).color,
    black: getComputedStyle(item.querySelector('.profile-game-name.black')!).color,
  }));
  assert(colors.red === 'rgb(179, 38, 30)' && colors.black === 'rgb(31, 26, 23)', '双方用户名应按红黑颜色显示');
  const listSize = await list.evaluate((element) => ({ height: element.clientHeight, total: element.scrollHeight }));
  assert(listSize.height <= 353 && listSize.total > listSize.height, '列表应只显示约五条并允许滚动');

  for (const [width, height, label] of [[1100, 800, 'desktop'], [390, 844, 'mobile']] as const) {
    await page.setViewportSize({ width, height });
    const boxes = await page.locator('.profile-account').evaluate((card) => {
      const header = card.querySelector('.profile-account-header')!;
      const title = header.querySelector('h3')!.getBoundingClientRect();
      const avatar = card.querySelector('.profile-avatar')!.getBoundingClientRect();
      const stats = card.querySelector('.profile-account-stats')!.getBoundingClientRect();
      const cardBox = card.getBoundingClientRect();
      const logout = document.querySelector('.profile-logout-desktop')!.getBoundingClientRect();
      const mobileLogout = document.querySelector('.profile-logout button')!.getBoundingClientRect();
      return {
        avatarRight: avatar.right,
        avatarBottom: avatar.bottom,
        titleRight: title.right,
        titleLeft: title.left,
        titleTop: title.top,
        statsTop: stats.top,
        logoutTop: logout.top,
        logoutLeft: logout.left,
        logoutRight: logout.right,
        mobileLogoutTop: mobileLogout.top,
        mobileLogoutLeft: mobileLogout.left,
        mobileLogoutRight: mobileLogout.right,
        mobileLogoutWidth: mobileLogout.width,
        cardRight: cardBox.right,
        cardBottom: cardBox.bottom,
      };
    });
    assert(boxes.avatarRight + 8 <= boxes.titleLeft, `${label} 头像应在用户名左侧`);
    if (width <= 560) {
      assert(boxes.statsTop < boxes.avatarBottom, '手机上统计应在头像右侧');
      assert(boxes.logoutRight === 0 && boxes.mobileLogoutTop > boxes.cardBottom, '手机上退出按钮应位于页面底部');
      assert(boxes.mobileLogoutWidth > width - 40 && boxes.mobileLogoutRight <= width, '手机上退出按钮应占满内容宽度');
    } else {
      assert(boxes.statsTop < boxes.avatarBottom, '桌面上统计应在头像右侧');
      assert(boxes.mobileLogoutWidth === 0 && boxes.logoutLeft > boxes.titleRight, '宽屏退出按钮应在账号信息右侧');
      assert(boxes.logoutRight <= boxes.cardRight - 10, '宽屏退出按钮应留在账号卡内');
    }
    await page.locator('.card').first().screenshot({ path: `/private/tmp/xiangqi-profile-layout-${label}.png` });
    const players = await first.locator('.profile-game-players').boundingBox();
    const time = await first.locator('.profile-game-time').boundingBox();
    assert(!!players && !!time, `${label} 对局名称与时间应可见`);
    if (width > 760) assert(Math.abs(players.y + players.height / 2 - time.y - time.height / 2) < 5, '宽屏名称与时间应同一行');
    else assert(time.y >= players.y + players.height - 1, '窄屏时间应位于用户名下方');
    await page.locator('.card', { hasText: '最近对局' }).screenshot({ path: `/private/tmp/xiangqi-profile-games-${label}.png` });
  }
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  await list.locator('.profile-game-item').nth(34).waitFor();
  assert(await list.locator('.profile-game-item').count() === 35, '滚动到底应加载更早对局');

  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 192;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#9c7358';
    context.fillRect(0, 0, 192, 192);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[aria-label="选择头像图片"]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
  await avatar.locator('img').waitFor();
  assert(user.avatar?.startsWith('data:image/jpeg;base64,'), '上传前应转换为缩小的 JPEG');
  await page.reload();
  await avatar.locator('img').waitFor();
} finally {
  await browser.close();
}
