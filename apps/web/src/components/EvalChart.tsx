import { advantage } from '../lib/evaluation';
import { QUALITY_LABEL, type MoveQuality } from '../lib/moveQuality';

export function EvalChart({ scores, qualities, current, onSelect }: {
  scores: (number | null)[];
  qualities: (MoveQuality | null)[];
  current: number;
  onSelect: (ply: number) => void;
}) {
  const width = 300;
  const height = 130;
  const count = Math.max(scores.length - 1, 1);
  const x = (index: number) => 7 + (index / count) * (width - 14);
  const y = (score: number) => height / 2 - advantage(score) * (height / 2 - 12) / 100;
  const paths: string[] = [];
  let path = '';
  let previous: { x: number; y: number } | null = null;
  scores.forEach((score, index) => {
    if (score == null) {
      if (path) paths.push(path);
      path = '';
      previous = null;
      return;
    }
    const point = { x: x(index), y: y(score) };
    if (!previous) path = `M ${point.x} ${point.y}`;
    else {
      const middle = (previous.x + point.x) / 2;
      path += ` C ${middle} ${previous.y}, ${middle} ${point.y}, ${point.x} ${point.y}`;
    }
    previous = point;
  });
  if (path) paths.push(path);

  const candidates = scores.flatMap((score, index) => {
    const before = scores[index - 1];
    if (index === 0 || score == null || before == null) return [];
    const swing = Math.abs(advantage(score) - advantage(before));
    const quality = qualities[index - 1];
    if (swing < 18 && quality !== 'brilliant' && quality !== 'missed' && quality !== 'losing') return [];
    return [{ index, score, swing, quality }];
  });
  const selected: typeof candidates = [];
  for (const candidate of [...candidates].sort((a, b) => b.swing - a.swing)) {
    if (selected.every((other) => Math.abs(x(other.index) - x(candidate.index)) >= 16)) selected.push(candidate);
  }

  return (
    <svg
      className="eval-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="对局优势变化曲线，点击可跳转到对应步数"
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const position = ((event.clientX - rect.left) / rect.width * width - 7) / (width - 14);
        onSelect(Math.max(0, Math.min(count, Math.round(position * count))));
      }}
    >
      <line x1={0} y1={height / 2} x2={width} y2={height / 2} className="eval-chart-midline" />
      {paths.map((segment, index) => <path key={index} d={segment} className="eval-chart-line" />)}
      {scores[1] != null && !selected.some((candidate) => candidate.index === 1) && (
        <circle cx={x(1)} cy={y(scores[1])} r={3.5} className="eval-chart-dot start">
          <title>第 1 步</title>
        </circle>
      )}
      {selected.map(({ index, score, quality }) => (
        <circle key={index} cx={x(index)} cy={y(score)} r={4} className={`eval-chart-dot ${quality ?? 'swing'}`}>
          <title>{`第 ${index} 步 · ${quality ? QUALITY_LABEL[quality] : '局势转折'}`}</title>
        </circle>
      ))}
      <line x1={x(current)} y1={0} x2={x(current)} y2={height} className="eval-chart-cursor" />
    </svg>
  );
}
