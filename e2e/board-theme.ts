import { BASE, assert, boardFen, clickMove, launch } from './helpers';

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.goto(BASE + '#/profile');
  const wood = page.getByRole('button', { name: '木质' });
  const horn = page.getByRole('button', { name: '牛角' });
  assert(await horn.getAttribute('aria-pressed') === 'true', '牛角应为默认样式');
  assert(await page.getByText('服务器地址（留空使用默认）').count() === 0, '设置页不应显示服务器地址选项');

  await horn.click();
  assert(await horn.getAttribute('aria-pressed') === 'true', '牛角按钮应显示选中');
  assert(await page.evaluate(() => localStorage.getItem('xq.boardTheme')) === 'horn', '牛角选择应保存');
  const preview = page.locator('.theme-piece-preview.horn');
  assert(await preview.locator('.piece-face').count() === 1, '牛角预览应绘制完整棋子');
  const previewGlyph = await preview.locator('.piece-text path').getAttribute('d');
  await page.screenshot({ path: '/private/tmp/xiangqi-theme-settings.png' });

  await page.goto(BASE + '#/custom');
  const board = page.locator('svg.board');
  assert(await board.getAttribute('data-theme') === 'horn', '对局应使用牛角样式');
  assert(previewGlyph === await board.locator('[data-square="4"] .piece-text path').getAttribute('d'), '预览应复用棋盘黑将字形');
  const hornLighting = await board.locator('[data-square="54"]').evaluate((piece) => ({
    shadow: getComputedStyle(piece.querySelector('.piece-face')!).filter,
    highlightPath: piece.querySelector('.piece-highlight')!.getAttribute('d'),
    highlightFilter: getComputedStyle(piece.querySelector('.piece-highlight')!).filter,
  }));
  await board.screenshot({ path: '/private/tmp/xiangqi-horn-desktop.png' });
  const before = await boardFen(page);
  await clickMove(page, 'h2e2');
  assert((await boardFen(page)) !== before, '牛角样式不应妨碍走棋');

  await page.reload();
  assert(await board.getAttribute('data-theme') === 'horn', '重新载入后应保留牛角样式');
  await page.setViewportSize({ width: 390, height: 844 });
  await board.screenshot({ path: '/private/tmp/xiangqi-horn-mobile.png' });

  await page.goto(BASE + '#/profile');
  await page.getByRole('button', { name: '木质' }).click();
  const woodPreview = page.locator('.theme-piece-preview.wood');
  assert(await woodPreview.locator('.piece-face').count() === 1 && await woodPreview.locator('.piece-ring.red').count() === 1, '木质预览应绘制完整红帅棋子');
  const woodPreviewGlyph = await woodPreview.locator('.piece-text path').getAttribute('d');
  await page.locator('.card', { hasText: '象棋样式' }).screenshot({ path: '/private/tmp/xiangqi-theme-settings-mobile-wood.png' });
  await page.goto(BASE + '#/custom');
  assert(await board.getAttribute('data-theme') === 'wood', '切回木质应恢复原样式');
  assert(woodPreviewGlyph === await board.locator('[data-square="85"] .piece-text path').getAttribute('d'), '木质预览应复用棋盘红帅字形');
  await board.screenshot({ path: '/private/tmp/xiangqi-wood-desktop.png' });
  const woodAppearance = await board.evaluate((svg) => {
    const piece = svg.querySelector('[data-square="54"]')!;
    return {
      background: getComputedStyle(svg.querySelector('.board-bg')!).fill,
      faceRadius: piece.querySelector('.piece-face')!.getAttribute('r'),
      ringRadius: piece.querySelector('.piece-ring')!.getAttribute('r'),
      glyphTransform: piece.querySelector('.piece-text')!.getAttribute('transform'),
      redText: getComputedStyle(piece.querySelector('.piece-text')!).fill,
      blackText: getComputedStyle(svg.querySelector('[data-square="4"] .piece-text')!).fill,
    };
  });

  await page.goto(BASE + '#/profile');
  const jade = page.getByRole('button', { name: '白玉' });
  await jade.click();
  assert(await jade.getAttribute('aria-pressed') === 'true', '白玉按钮应显示选中');
  const jadePreview = page.locator('.theme-piece-preview.jade');
  assert(await jadePreview.locator('.piece-face').count() === 1 && await jadePreview.locator('.piece-highlight').count() === 2, '白玉预览应显示左上与右下两段高光');
  const jadePreviewGlyph = await jadePreview.locator('.piece-text path').getAttribute('d');
  await page.goto(BASE + '#/custom');
  assert(await board.getAttribute('data-theme') === 'jade', '对局应使用白玉样式');
  assert(jadePreviewGlyph === await board.locator('[data-square="54"] .piece-text path').getAttribute('d'), '白玉预览应复用棋盘红兵字形');
  const jadeAppearance = await board.evaluate((svg) => {
    const piece = svg.querySelector('[data-square="54"]')!;
    return {
      background: getComputedStyle(svg.querySelector('.board-bg')!).fill,
      faceRadius: piece.querySelector('.piece-face')!.getAttribute('r'),
      ringRadius: piece.querySelector('.piece-ring')!.getAttribute('r'),
      glyphTransform: piece.querySelector('.piece-text')!.getAttribute('transform'),
      redText: getComputedStyle(piece.querySelector('.piece-text')!).fill,
      blackText: getComputedStyle(svg.querySelector('[data-square="4"] .piece-text')!).fill,
      faceColor: getComputedStyle(piece.querySelector('.piece-face')!).fill,
      faceStroke: getComputedStyle(piece.querySelector('.piece-face')!).stroke,
      shadow: getComputedStyle(piece.querySelector('.piece-face')!).filter,
      highlightPath: piece.querySelector('.piece-highlight')!.getAttribute('d'),
      lowerHighlightPath: piece.querySelector('.piece-highlight-lower')?.getAttribute('d'),
      blackHighlightCount: svg.querySelectorAll('[data-square="4"] .piece-highlight').length,
      highlightFilter: getComputedStyle(piece.querySelector('.piece-highlight')!).filter,
      ringDisplay: getComputedStyle(piece.querySelector('.piece-ring')!).display,
      blackFaceColor: getComputedStyle(svg.querySelector('[data-square="4"] .piece-face')!).fill,
      centerColor: svg.querySelector('radialGradient[id$="-jade-face"] stop:first-child')?.getAttribute('stop-color'),
      edgeColor: svg.querySelector('radialGradient[id$="-jade-face"] stop:last-child')?.getAttribute('stop-color'),
    };
  });
  assert(jadeAppearance.background === woodAppearance.background && jadeAppearance.faceRadius === woodAppearance.faceRadius
    && jadeAppearance.ringRadius === woodAppearance.ringRadius && jadeAppearance.glyphTransform === woodAppearance.glyphTransform
    && jadeAppearance.redText === woodAppearance.redText && jadeAppearance.blackText === woodAppearance.blackText, '白玉应沿用木质棋盘视角、棋子尺寸和文字颜色');
  assert(jadeAppearance.shadow === hornLighting.shadow && jadeAppearance.highlightPath === hornLighting.highlightPath
    && !!jadeAppearance.lowerHighlightPath && jadeAppearance.highlightFilter === hornLighting.highlightFilter,
  '白玉应保留牛角的投影与左上、右下高光');
  assert(jadeAppearance.faceColor.startsWith('url(') && jadeAppearance.blackFaceColor === jadeAppearance.faceColor
    && jadeAppearance.blackHighlightCount === 2
    && jadeAppearance.faceStroke === 'none' && jadeAppearance.ringDisplay === 'none'
    && jadeAppearance.centerColor === '#f6f6f4' && jadeAppearance.edgeColor === '#e4e5e2',
  '白玉应保留中心到外沿的渐变并隐藏文字圆圈');
  await page.setViewportSize({ width: 1100, height: 900 });
  await board.screenshot({ path: '/private/tmp/xiangqi-jade-desktop.png' });
  const jadeBefore = await boardFen(page);
  await clickMove(page, 'h2e2');
  assert(await boardFen(page) !== jadeBefore, '白玉样式不应妨碍走棋');
  await page.reload();
  assert(await board.getAttribute('data-theme') === 'jade', '重新载入后应保留白玉样式');
  await page.setViewportSize({ width: 390, height: 844 });
  await board.screenshot({ path: '/private/tmp/xiangqi-jade-mobile.png' });
} finally {
  await browser.close();
}
