import { useId, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import {
  ADVISOR, KING, PAWN, ROOK, Color, Position, colOf, encodeMove, moveFrom, moveTo, moveToUci, pieceColor, pieceType, rowOf, sq,
} from '@xq/core';
import { QUALITY_LABEL, type MoveQuality } from '../lib/moveQuality';
import { QualitySymbol } from './QualitySymbol';
import { useBoardTheme, type BoardTheme } from '../lib/boardTheme';
import { GLYPHS } from '../lib/boardGlyphs';

const CELL = 60;
const PAD = 40;
const W = PAD * 2 + CELL * 8;
const H = PAD * 2 + CELL * 9;
const R = 26;
export const MOVE_ANIMATION_MS = 800;
const PIECE_LABELS: Record<Color, string[]> = {
  r: ['', '帥', '仕', '相', '馬', '車', '炮', '兵'],
  b: ['', '將', '士', '象', '馬', '車', '炮', '卒'],
};

function GlyphPath({ char, x = 0, y = 0, className }: {
  char: string; x?: number; y?: number; className?: string;
}) {
  const glyph = GLYPHS[char];
  const scale = 26 / 1000;
  return (
    <g className={className} transform={`translate(${x} ${y}) scale(${scale} ${-scale}) translate(${-glyph.centerX} ${-glyph.centerY})`}>
      <path d={glyph.path} />
    </g>
  );
}

function PieceGlyph({ char, x = 0, baseline, color, size }: { char: string; x?: number; baseline: number; color: Color; size: number }) {
  return (
    <g className={`piece-text ${color === 'r' ? 'red' : 'black'}`} transform={`translate(${x} ${baseline}) scale(${size / 1000} ${-size / 1000}) translate(-500 0)`}>
      <path d={GLYPHS[char].path} />
    </g>
  );
}

export function PieceHighlightGradient({ id }: { id: string }) {
  return (
    <>
      <linearGradient id={id} x1="0%" y1="100%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="white" stopOpacity="0" />
        <stop offset="48%" stopColor="white" stopOpacity="0.55" />
        <stop offset="100%" stopColor="white" stopOpacity="0" />
      </linearGradient>
      <radialGradient id={`${id}-jade-face`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#f6f6f4" />
        <stop offset="65%" stopColor="#f4f4f2" />
        <stop offset="100%" stopColor="#e4e5e2" />
      </radialGradient>
    </>
  );
}

export function PieceArtwork({ color, type, theme, highlightId, lastMove = false }: {
  color: Color; type: number; theme: BoardTheme; highlightId: string; lastMove?: boolean;
}) {
  const red = color === 'r';
  const label = PIECE_LABELS[color][type];
  const size = theme === 'horn' ? 34 : 30;
  const textOffset = (red && (type === KING || type === ADVISOR) ? 0.31 : 0.27) * size;
  const textY = type === ROOK || (!red && (type === ADVISOR || type === PAWN)) ? 1 : 0;
  return (
    <>
      <circle
        r={R}
        className={`piece-face ${lastMove ? 'last-move-piece' : ''}`}
        style={theme === 'horn' ? { fill: red ? '#bb2028' : '#333333' }
          : theme === 'jade' ? { fill: `url(#${highlightId}-jade-face)` } : undefined}
      />
      {(theme === 'horn' || theme === 'jade') && <path d="M -23 -7 A 24 24 0 0 1 -7 -23" className="piece-highlight" stroke={`url(#${highlightId})`} />}
      {theme === 'jade' && <path d="M 23 7 A 24 24 0 0 1 7 23" className="piece-highlight piece-highlight-lower" stroke={`url(#${highlightId})`} />}
      <circle r={R - 4} className={red ? 'piece-ring red' : 'piece-ring black'} />
      <PieceGlyph char={label} x={label === '象' ? 1 : 0} baseline={textY + textOffset - (label === '仕' ? 1 : 0)} color={color} size={size} />
    </>
  );
}

export function PieceIcon({ color, type, theme, className = '', label }: {
  color: Color; type: number; theme: BoardTheme; className?: string; label?: string;
}) {
  const highlightId = useId().replaceAll(':', '') + '-piece-icon';
  return (
    <svg
      className={['piece-icon', theme, className].filter(Boolean).join(' ')}
      viewBox="-27 -27 54 54"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs><PieceHighlightGradient id={highlightId} /></defs>
      <g className="piece-body"><PieceArtwork color={color} type={type} theme={theme} highlightId={highlightId} /></g>
    </svg>
  );
}

export interface BoardProps {
  pos: Position;
  /** 可以操作的一方；null 表示只读 */
  movable: Color | null;
  flipped?: boolean;
  lastMove?: number | null;
  hint?: string | null;
  moveQuality?: MoveQuality | null;
  onMove?: (uci: string) => void;
}

export function Board({ pos, movable, flipped = false, lastMove, hint, moveQuality, onMove }: BoardProps) {
  const theme = useBoardTheme((state) => state.theme);
  const gradientId = useId().replaceAll(':', '');
  const [selected, setSelected] = useState<number | null>(null);
  const [drag, setDrag] = useState<{
    from: number; startX: number; startY: number; x: number; y: number; moved: boolean;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const previousBoard = useRef(pos.board.slice());
  const arrivalFrom = useRef<{ move: number; x: number; y: number } | null>(null);
  const fenKey = pos.toFen();
  const [qualityReadyFen, setQualityReadyFen] = useState<string | null>(fenKey);

  const legal = useMemo(() => {
    if (!movable || pos.turn !== movable) return [];
    return pos.legalMoves();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fenKey, movable]);

  const targets = useMemo(
    () => (selected === null ? [] : legal.filter((m) => moveFrom(m) === selected).map(moveTo)),
    [legal, selected],
  );

  const toXY = (s: number) => {
    let r = rowOf(s);
    let c = colOf(s);
    if (flipped) {
      r = 9 - r;
      c = 8 - c;
    }
    return { x: PAD + c * CELL, y: PAD + r * CELL };
  };

  useLayoutEffect(() => {
    const before = previousBoard.current;
    previousBoard.current = pos.board.slice();
    if (lastMove == null) {
      setQualityReadyFen(fenKey);
      return;
    }
    const from = moveFrom(lastMove);
    const to = moveTo(lastMove);
    if (!before[from] || before[from] !== pos.board[to] || before[to] === pos.board[to]) {
      setQualityReadyFen(fenKey);
      return;
    }
    const piece = svgRef.current?.querySelector<SVGGElement>(`[data-square="${to}"] .piece-motion`);
    if (!piece) {
      setQualityReadyFen(fenKey);
      return;
    }
    const start = arrivalFrom.current?.move === lastMove ? arrivalFrom.current : toXY(from);
    arrivalFrom.current = null;
    const end = toXY(to);
    setQualityReadyFen(null);
    const animation = piece.animate(
      [{ transform: `translate(${start.x - end.x}px, ${start.y - end.y}px)` }, { transform: 'translate(0px, 0px)' }],
      { duration: MOVE_ANIMATION_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    const markerTimer = window.setTimeout(() => setQualityReadyFen(fenKey), MOVE_ANIMATION_MS - 380);
    return () => {
      window.clearTimeout(markerTimer);
      animation.cancel();
    };
  }, [fenKey, lastMove, flipped]);

  const pointToSquare = (clientX: number, clientY: number): number | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    let c = Math.round((x - PAD) / CELL);
    let r = Math.round((y - PAD) / CELL);
    if (c < 0 || c > 8 || r < 0 || r > 9) return null;
    if (flipped) {
      r = 9 - r;
      c = 8 - c;
    }
    return sq(r, c);
  };

  const svgPoint = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: ((clientX - rect.left) / rect.width) * W, y: ((clientY - rect.top) / rect.height) * H };
  };

  const tryMove = (from: number, to: number, release?: { x: number; y: number }) => {
    const m = encodeMove(from, to);
    if (legal.includes(m)) {
      const start = release ?? toXY(from);
      arrivalFrom.current = { move: m, ...start };
      onMove?.(moveToUci(m));
      setSelected(null);
      return true;
    }
    return false;
  };

  const ownPiece = (s: number) => {
    const p = pos.board[s];
    return !!p && !!movable && pos.turn === movable && pieceColor(p) === movable;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const s = pointToSquare(e.clientX, e.clientY);
    if (s === null) return;
    if (selected !== null && selected !== s && tryMove(selected, s)) return;
    if (ownPiece(s)) {
      setSelected(s);
      const p = svgPoint(e.clientX, e.clientY);
      const center = toXY(s);
      setDrag({ from: s, startX: p.x, startY: p.y, x: center.x, y: center.y, moved: false });
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } else {
      setSelected(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = svgPoint(e.clientX, e.clientY);
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    const center = toXY(drag.from);
    setDrag({ ...drag, x: center.x + dx, y: center.y + dy, moved: drag.moved || Math.hypot(dx, dy) >= 6 });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag) return;
    const s = pointToSquare(e.clientX, e.clientY);
    if (s !== null && s !== drag.from) {
      const point = svgPoint(e.clientX, e.clientY);
      const center = toXY(drag.from);
      tryMove(drag.from, s, { x: center.x + point.x - drag.startX, y: center.y + point.y - drag.startY });
    }
    setDrag(null);
  };

  const lines: JSX.Element[] = [];
  for (let r = 0; r < 10; r++) {
    lines.push(<line key={`h${r}`} x1={PAD} y1={PAD + r * CELL} x2={PAD + 8 * CELL} y2={PAD + r * CELL} />);
  }
  for (let c = 0; c < 9; c++) {
    if (c === 0 || c === 8) {
      lines.push(<line key={`v${c}`} x1={PAD + c * CELL} y1={PAD} x2={PAD + c * CELL} y2={PAD + 9 * CELL} />);
    } else {
      lines.push(<line key={`vt${c}`} x1={PAD + c * CELL} y1={PAD} x2={PAD + c * CELL} y2={PAD + 4 * CELL} />);
      lines.push(<line key={`vb${c}`} x1={PAD + c * CELL} y1={PAD + 5 * CELL} x2={PAD + c * CELL} y2={PAD + 9 * CELL} />);
    }
  }
  // 九宫斜线
  for (const top of [0, 7]) {
    lines.push(<line key={`p1${top}`} x1={PAD + 3 * CELL} y1={PAD + top * CELL} x2={PAD + 5 * CELL} y2={PAD + (top + 2) * CELL} />);
    lines.push(<line key={`p2${top}`} x1={PAD + 5 * CELL} y1={PAD + top * CELL} x2={PAD + 3 * CELL} y2={PAD + (top + 2) * CELL} />);
  }
  // 兵炮位置的标记
  const marks: JSX.Element[] = [];
  const markAt = (r: number, c: number) => {
    const x = PAD + c * CELL;
    const y = PAD + r * CELL;
    const d = 5;
    const l = 10;
    for (const sx of [-1, 1]) {
      if ((sx === -1 && c === 0) || (sx === 1 && c === 8)) continue;
      for (const sy of [-1, 1]) {
        marks.push(
          <polyline
            key={`m${r}${c}${sx}${sy}`}
            points={`${x + sx * d},${y + sy * (d + l)} ${x + sx * d},${y + sy * d} ${x + sx * (d + l)},${y + sy * d}`}
            fill="none"
          />,
        );
      }
    }
  };
  for (const c of [1, 7]) {
    markAt(2, c);
    markAt(7, c);
  }
  for (const c of [0, 2, 4, 6, 8]) {
    markAt(3, c);
    markAt(6, c);
  }

  const hintMove = hint ? parseUciSquares(hint) : null;
  const hintArrow = hintMove ? (() => {
    const from = toXY(hintMove[0]);
    const to = toXY(hintMove[1]);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return null;
    const ux = dx / length;
    const uy = dy / length;
    const baseX = to.x - ux * 18;
    const baseY = to.y - uy * 18;
    return {
      from,
      to,
      baseX,
      baseY,
      head: `${to.x},${to.y} ${baseX - uy * 9},${baseY + ux * 9} ${baseX + uy * 9},${baseY - ux * 9}`,
    };
  })() : null;
  const lastMoveDestination = lastMove == null ? null : moveTo(lastMove);
  const lastMoveOrigin = lastMove == null ? null : toXY(moveFrom(lastMove));
  const pieces: JSX.Element[] = [];
  for (let s = 0; s < 90; s++) {
    const p = pos.board[s];
    if (!p) continue;
    const dragging = drag?.from === s && drag.moved;
    const { x, y } = dragging ? { x: drag!.x, y: drag!.y } : toXY(s);
    pieces.push(
      <g key={s} data-square={s} transform={`translate(${x},${y})`} className={`piece ${dragging ? 'dragging' : ''}`}>
        <g className="piece-motion">
          <g className={`piece-body ${selected === s && !dragging ? 'selected' : ''}`}>
            <PieceArtwork color={pieceColor(p)} type={pieceType(p)} theme={theme} highlightId={`${gradientId}-highlight`} lastMove={s === lastMoveDestination} />
          </g>
          {s === lastMoveDestination && moveQuality && qualityReadyFen === fenKey && (
            <foreignObject x={15} y={-34} width={22} height={22} className="quality-marker">
              <div className={`quality-marker-icon ${moveQuality}`} title={QUALITY_LABEL[moveQuality]}>
                <QualitySymbol quality={moveQuality} size={12} />
              </div>
            </foreignObject>
          )}
        </g>
      </g>,
    );
  }
  if (lastMoveDestination != null) {
    const movedIndex = pieces.findIndex((piece) => piece.key === String(lastMoveDestination));
    if (movedIndex !== -1) pieces.push(...pieces.splice(movedIndex, 1));
  }

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      className={`board ${theme}`}
      data-theme={theme}
      data-fen={fenKey}
      data-flipped={flipped ? '1' : '0'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      style={{ touchAction: 'none' }}
    >
      <defs>
        <PieceHighlightGradient id={`${gradientId}-highlight`} />
      </defs>
      <rect x={0} y={0} width={W} height={H} rx={12} className="board-bg" />
      <rect x={PAD - 6} y={PAD - 6} width={CELL * 8 + 12} height={CELL * 9 + 12} className="board-frame" />
      <g className="board-lines">
        {lines}
        {marks}
      </g>
      <g role="img" aria-label="楚河汉界" className="river-glyphs">
        <g transform={flipped ? `rotate(180 ${PAD + 2 * CELL} ${PAD + 4.5 * CELL})` : undefined}>
          <GlyphPath char="楚" x={PAD + 2 * CELL - 28} y={PAD + 4.5 * CELL} />
          <GlyphPath char="河" x={PAD + 2 * CELL + 28} y={PAD + 4.5 * CELL} />
        </g>
        <g transform={flipped ? `rotate(180 ${PAD + 6 * CELL} ${PAD + 4.5 * CELL})` : undefined}>
          <GlyphPath char="汉" x={PAD + 6 * CELL - 28} y={PAD + 4.5 * CELL} />
          <GlyphPath char="界" x={PAD + 6 * CELL + 28} y={PAD + 4.5 * CELL} />
        </g>
      </g>
      {lastMoveOrigin && <circle cx={lastMoveOrigin.x} cy={lastMoveOrigin.y} r={5} className="last-move-origin" />}
      {hintMove &&
        hintMove.map((s, i) => {
          const { x, y } = toXY(s);
          return <circle key={`hint${i}`} cx={x} cy={y} r={R + 1} className={i === 1 ? 'hint hint-target' : 'hint'} />;
        })}
      {pieces}
      {targets.map((s) => {
        const { x, y } = toXY(s);
        return pos.board[s] ? (
          <circle key={`t${s}`} cx={x} cy={y} r={R + 1} className="target capture" />
        ) : (
          <circle key={`t${s}`} cx={x} cy={y} r={8} className="target" />
        );
      })}
      {hintArrow && (
        <g className="hint-arrow">
          <line x1={hintArrow.from.x} y1={hintArrow.from.y} x2={hintArrow.baseX} y2={hintArrow.baseY} />
          <polygon points={hintArrow.head} />
        </g>
      )}
    </svg>
  );
}

function parseUciSquares(u: string): [number, number] | null {
  if (!/^[a-i][0-9][a-i][0-9]$/.test(u)) return null;
  const f = (i: number) => sq(9 - Number(u[i + 1]), u.charCodeAt(i) - 97);
  return [f(0), f(2)];
}
