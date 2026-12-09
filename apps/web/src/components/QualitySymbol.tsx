import { Star, ThumbsUp } from 'lucide-react';
import type { MoveQuality } from '../lib/moveQuality';

export function QualitySymbol({ quality, size = 15 }: { quality: MoveQuality; size?: number }) {
  if (quality === 'correct') return <Star size={size} fill="currentColor" strokeWidth={1.5} aria-hidden="true" />;
  if (quality === 'brilliant') return <ThumbsUp size={size} fill="currentColor" strokeWidth={1.5} aria-hidden="true" />;
  return <span aria-hidden="true">{quality === 'soft' ? '?!' : quality === 'missed' ? '?' : '??'}</span>;
}
