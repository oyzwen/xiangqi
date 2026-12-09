export function advantage(score: number): number {
  if (Math.abs(score) > 20000) return score > 0 ? 100 : -100;
  return Math.round(100 * Math.tanh(score / 400));
}
