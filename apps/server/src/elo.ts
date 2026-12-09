/** 新手（前 20 盘）K=40，之后 K=32；等级分 2400 以上 K=16 */
export function kFactor(rating: number, games: number) {
  if (games < 20) return 40;
  if (rating >= 2400) return 16;
  return 32;
}

export function expected(a: number, b: number) {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}

/** score: 红方得分 1 / 0.5 / 0；返回双方等级分变化 */
export function eloDelta(
  red: { rating: number; games: number },
  black: { rating: number; games: number },
  score: number,
): { r: number; b: number } {
  const er = expected(red.rating, black.rating);
  const r = Math.round(kFactor(red.rating, red.games) * (score - er));
  const b = Math.round(kFactor(black.rating, black.games) * (1 - score - (1 - er)));
  return { r, b };
}
