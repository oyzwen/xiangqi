import type { Color } from '@xq/core';

export type MoveQuality = 'correct' | 'brilliant' | 'soft' | 'missed' | 'losing';

export const QUALITY_LABEL: Record<MoveQuality, string> = {
  correct: '正着',
  brilliant: '优秀',
  soft: '软着',
  missed: '漏着',
  losing: '败着',
};

// 评分以红方视角的厘兵为单位；截断杀棋分数，避免极值淹没普通失误。
export function classifyMove(before: number, after: number, mover: Color, alternative = false): MoveQuality {
  const boundedBefore = Math.max(-1500, Math.min(1500, before));
  const boundedAfter = Math.max(-1500, Math.min(1500, after));
  const loss = (boundedBefore - boundedAfter) * (mover === 'r' ? 1 : -1);
  if (!alternative) return 'correct';
  if (loss <= 80) return 'brilliant';
  if (loss <= 180) return 'soft';
  if (loss <= 350) return 'missed';
  return 'losing';
}
