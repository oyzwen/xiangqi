import { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX } from 'react';
import { Check, Copy, Eraser, RotateCcw, Swords, Trash2 } from 'lucide-react';
import {
  Color,
  KING,
  colOf,
  makePiece,
  pieceColor,
  pieceType,
  rowOf,
  sq,
} from '@xq/core';
import { PieceArtwork, PieceHighlightGradient, PieceIcon } from './Board';
import { GLYPHS } from '../lib/boardGlyphs';
import { useBoardTheme } from '../lib/boardTheme';
import {
  MAX_PIECE_COUNT,
  PALETTE_TYPES,
  PIECE_NAMES,
  boardToFen,
  canPlacePiece,
  countBoardPieces,
  initialEditorState,
  kingsOnlyEditorState,
  parseEditorFen,
  placementHint,
  validateCustomPosition,
} from '../lib/customPosition';

const CELL = 60;
const PAD = 40;
const W = PAD * 2 + CELL * 8;
const H = PAD * 2 + CELL * 9;
const R = 26;

type DragState =
  | {
      source: 'palette';
      color: Color;
      type: number;
      startX: number;
      startY: number;
      clientX: number;
      clientY: number;
      moved: boolean;
    }
  | {
      source: 'board';
      from: number;
      color: Color;
      type: number;
      startX: number;
      startY: number;
      clientX: number;
      clientY: number;
      moved: boolean;
    };

type ActiveTool =
  | { kind: 'piece'; color: Color; type: number }
  | { kind: 'erase' }
  | null;

interface BoardEditorProps {
  board: Int8Array;
  turn: Color;
  onChange: (board: Int8Array, turn: Color) => void;
  onStart: (fen: string) => void;
}

function GlyphPath({ char, x = 0, y = 0 }: { char: string; x?: number; y?: number }) {
  const glyph = GLYPHS[char];
  const scale = 26 / 1000;
  return (
    <g transform={`translate(${x} ${y}) scale(${scale} ${-scale}) translate(${-glyph.centerX} ${-glyph.centerY})`}>
      <path d={glyph.path} />
    </g>
  );
}

export function BoardEditor({ board, turn, onChange, onStart }: BoardEditorProps) {
  const theme = useBoardTheme((state) => state.theme);
  const gradientId = useId().replaceAll(':', '');
  const svgRef = useRef<SVGSVGElement>(null);

  const [tool, setTool] = useState<ActiveTool>(null);
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [hoverSquare, setHoverSquare] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const liveFen = useMemo(() => boardToFen(board, turn), [board, turn]);
  const [fenDraft, setFenDraft] = useState(liveFen);
  const [fenEditing, setFenEditing] = useState(false);

  useEffect(() => {
    if (!fenEditing) setFenDraft(liveFen);
  }, [liveFen, fenEditing]);

  const counts = useMemo(() => countBoardPieces(board), [board]);

  const toXY = (s: number) => ({
    x: PAD + colOf(s) * CELL,
    y: PAD + rowOf(s) * CELL,
  });

  const pointToSquare = useCallback((clientX: number, clientY: number): number | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    const c = Math.round((x - PAD) / CELL);
    const r = Math.round((y - PAD) / CELL);
    if (c < 0 || c > 8 || r < 0 || r > 9) return null;
    return sq(r, c);
  }, []);

  const updateBoard = useCallback(
    (mutate: (next: Int8Array) => void) => {
      const next = board.slice();
      mutate(next);
      onChange(next, turn);
      setNotice(null);
    },
    [board, onChange, turn],
  );

  const placeFromPalette = useCallback(
    (color: Color, type: number, target: number): boolean => {
      const piece = makePiece(color, type);
      if (board[target] === piece) return true;
      if (!canPlacePiece(color, type, target)) {
        setNotice(placementHint(color, type));
        return false;
      }
      const existingSame = board[target] === piece ? 1 : 0;
      const used = counts[color][type] - existingSame;
      if (used >= MAX_PIECE_COUNT[type]) {
        setNotice(`${PIECE_NAMES[color][type]}最多只能放 ${MAX_PIECE_COUNT[type]} 个`);
        return false;
      }
      updateBoard((next) => {
        next[target] = piece;
      });
      if (used + 1 >= MAX_PIECE_COUNT[type]) {
        setTool((cur) => (cur?.kind === 'piece' && cur.color === color && cur.type === type ? null : cur));
      }
      return true;
    },
    [board, counts, updateBoard],
  );

  const moveOnBoard = useCallback(
    (from: number, target: number): boolean => {
      const piece = board[from];
      if (!piece || from === target) return false;
      const color = pieceColor(piece);
      const type = pieceType(piece);
      if (!canPlacePiece(color, type, target)) {
        setNotice(placementHint(color, type));
        return false;
      }
      updateBoard((next) => {
        next[target] = piece;
        next[from] = 0;
      });
      return true;
    },
    [board, updateBoard],
  );

  const removeSquare = useCallback(
    (s: number) => {
      if (!board[s]) return;
      updateBoard((next) => {
        next[s] = 0;
      });
      if (selectedSquare === s) setSelectedSquare(null);
    },
    [board, selectedSquare, updateBoard],
  );

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const moved = cur.moved || Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) >= 6;
      const next: DragState = { ...cur, clientX: e.clientX, clientY: e.clientY, moved };
      dragRef.current = next;
      setDrag(next);
      if (moved) {
        setHoverSquare(pointToSquare(e.clientX, e.clientY));
      }
    };
    const finish = (e: PointerEvent | null) => {
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      setHoverSquare(null);
      if (!cur || !e) return;

      if (cur.source === 'palette') {
        if (cur.moved) {
          const target = pointToSquare(e.clientX, e.clientY);
          if (target !== null) placeFromPalette(cur.color, cur.type, target);
        } else {
          setSelectedSquare(null);
          setNotice(null);
          setTool((prev) =>
            prev?.kind === 'piece' && prev.color === cur.color && prev.type === cur.type
              ? null
              : { kind: 'piece', color: cur.color, type: cur.type },
          );
        }
        return;
      }

      // source === 'board'
      if (cur.moved) {
        const target = pointToSquare(e.clientX, e.clientY);
        setSelectedSquare(null);
        if (target === null) {
          removeSquare(cur.from);
        } else if (target !== cur.from) {
          moveOnBoard(cur.from, target);
        }
      } else {
        setSelectedSquare((prev) => (prev === cur.from ? null : cur.from));
      }
    };
    const onUp = (e: PointerEvent) => finish(e);
    const onCancel = () => finish(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [drag !== null, moveOnBoard, placeFromPalette, pointToSquare, removeSquare]);

  const startPaletteDrag = (color: Color, type: number, e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const remaining = MAX_PIECE_COUNT[type] - counts[color][type];
    if (remaining <= 0) {
      if (type === KING) {
        const target = makePiece(color, KING);
        for (let s = 0; s < 90; s++) {
          if (board[s] === target) {
            setTool(null);
            setSelectedSquare(s);
            setNotice(`已选中${PIECE_NAMES[color][KING]}，点击或拖动到目标九宫格即可移动`);
            return;
          }
        }
      }
      setNotice(`${PIECE_NAMES[color][type]}数量已达上限`);
      return;
    }
    const next: DragState = {
      source: 'palette',
      color,
      type,
      startX: e.clientX,
      startY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
    dragRef.current = next;
    setDrag(next);
  };

  const onBoardPointerDown = (e: React.PointerEvent) => {
    const s = pointToSquare(e.clientX, e.clientY);
    if (s === null) return;
    if (e.button === 2) {
      e.preventDefault();
      removeSquare(s);
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (tool?.kind === 'erase') {
      removeSquare(s);
      return;
    }
    if (tool?.kind === 'piece') {
      const targetPiece = makePiece(tool.color, tool.type);
      if (board[s] === targetPiece) {
        removeSquare(s);
      } else {
        placeFromPalette(tool.color, tool.type, s);
      }
      return;
    }

    if (selectedSquare !== null && selectedSquare !== s) {
      if (moveOnBoard(selectedSquare, s)) {
        setSelectedSquare(null);
        return;
      }
      // 如果目标格本身有棋子且不能移动到那里，则改为选中目标格棋子
      if (board[s]) {
        setSelectedSquare(s);
        return;
      }
      return;
    }

    const p = board[s];
    if (p) {
      e.preventDefault();
      const next: DragState = {
        source: 'board',
        from: s,
        color: pieceColor(p),
        type: pieceType(p),
        startX: e.clientX,
        startY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        moved: false,
      };
      dragRef.current = next;
      setDrag(next);
    } else {
      setSelectedSquare(null);
    }
  };

  // 当前正在摆放或移动的棋子，用于在棋盘上提示合法落点
  const placementPreview = useMemo<{ color: Color; type: number } | null>(() => {
    if (drag) return { color: drag.color, type: drag.type };
    if (tool?.kind === 'piece') return { color: tool.color, type: tool.type };
    if (selectedSquare !== null && board[selectedSquare]) {
      const p = board[selectedSquare];
      return { color: pieceColor(p), type: pieceType(p) };
    }
    return null;
  }, [drag, tool, selectedSquare, board]);

  const validSquares = useMemo(() => {
    if (!placementPreview) return [];
    const out: number[] = [];
    for (let s = 0; s < 90; s++) {
      if (canPlacePiece(placementPreview.color, placementPreview.type, s)) out.push(s);
    }
    return out;
  }, [placementPreview]);

  const applyFenDraft = () => {
    setFenEditing(false);
    const trimmed = fenDraft.trim();
    if (trimmed === liveFen) return;
    try {
      const parsed = parseEditorFen(trimmed);
      setSelectedSquare(null);
      setTool(null);
      setNotice(null);
      onChange(parsed.board, parsed.turn);
    } catch (e) {
      setNotice((e as Error).message);
      setFenDraft(liveFen);
    }
  };

  const copyFen = async () => {
    try {
      await navigator.clipboard.writeText(liveFen);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setNotice('复制失败，请手动选中 FEN 文本复制');
    }
  };

  const handleClear = () => {
    const cleared = kingsOnlyEditorState(turn);
    setSelectedSquare(null);
    setTool(null);
    setNotice(null);
    onChange(cleared.board, cleared.turn);
  };

  const handleReset = () => {
    const initial = initialEditorState();
    setSelectedSquare(null);
    setTool(null);
    setNotice(null);
    onChange(initial.board, initial.turn);
  };

  const handleStart = () => {
    const res = validateCustomPosition(board, turn);
    if (!res.ok) {
      setNotice(res.error);
      return;
    }
    setNotice(null);
    onStart(res.fen);
  };

  const renderPalette = (color: Color) => (
    <div className={`editor-palette ${color}`} aria-label={color === 'r' ? '红方棋子栏' : '黑方棋子栏'}>
      {PALETTE_TYPES.map((type) => {
        const remaining = MAX_PIECE_COUNT[type] - counts[color][type];
        const active = tool?.kind === 'piece' && tool.color === color && tool.type === type;
        const exhausted = remaining <= 0;
        return (
          <button
            key={`${color}-${type}`}
            type="button"
            className={`editor-slot ${active ? 'active' : ''} ${exhausted ? 'exhausted' : ''}`}
            aria-label={`${PIECE_NAMES[color][type]}，剩余 ${remaining} 个`}
            aria-pressed={active}
            title={`${PIECE_NAMES[color][type]}（剩余 ${remaining}）`}
            onPointerDown={(e) => startPaletteDrag(color, type, e)}
            style={{ touchAction: 'none' }}
          >
            <PieceIcon color={color} type={type} theme={theme} className="editor-slot-piece" />
            <span className="editor-slot-count" aria-hidden="true">{remaining}</span>
          </button>
        );
      })}
    </div>
  );

  // 绘制棋盘线与兵炮位标记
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
  for (const top of [0, 7]) {
    lines.push(<line key={`p1${top}`} x1={PAD + 3 * CELL} y1={PAD + top * CELL} x2={PAD + 5 * CELL} y2={PAD + (top + 2) * CELL} />);
    lines.push(<line key={`p2${top}`} x1={PAD + 5 * CELL} y1={PAD + top * CELL} x2={PAD + 3 * CELL} y2={PAD + (top + 2) * CELL} />);
  }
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

  const pieces: JSX.Element[] = [];
  for (let s = 0; s < 90; s++) {
    const p = board[s];
    if (!p) continue;
    const hidingDraggedOrigin = drag?.source === 'board' && drag.from === s && drag.moved;
    const { x, y } = toXY(s);
    pieces.push(
      <g
        key={s}
        data-square={s}
        transform={`translate(${x},${y})`}
        className={`piece ${hidingDraggedOrigin ? 'editor-piece-ghost-origin' : ''}`}
      >
        <g className={`piece-body ${selectedSquare === s && !hidingDraggedOrigin ? 'selected' : ''}`}>
          <PieceArtwork color={pieceColor(p)} type={pieceType(p)} theme={theme} highlightId={`${gradientId}-highlight`} />
        </g>
      </g>,
    );
  }

  const showHover =
    drag?.moved &&
    hoverSquare !== null &&
    canPlacePiece(drag.color, drag.type, hoverSquare);

  return (
    <div className="editor-shell">
      <div className="editor-stage">
        {renderPalette('b')}
        <div className="editor-board-wrap">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className={`board ${theme} ${tool?.kind === 'erase' ? 'editor-erasing' : ''}`}
            data-theme={theme}
            data-fen={liveFen}
            data-flipped="0"
            onPointerDown={onBoardPointerDown}
            onContextMenu={(e) => e.preventDefault()}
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
              <GlyphPath char="楚" x={PAD + 2 * CELL - 28} y={PAD + 4.5 * CELL} />
              <GlyphPath char="河" x={PAD + 2 * CELL + 28} y={PAD + 4.5 * CELL} />
              <GlyphPath char="汉" x={PAD + 6 * CELL - 28} y={PAD + 4.5 * CELL} />
              <GlyphPath char="界" x={PAD + 6 * CELL + 28} y={PAD + 4.5 * CELL} />
            </g>
            {placementPreview &&
              validSquares.length <= 15 &&
              validSquares.map((s) => {
                const { x, y } = toXY(s);
                return <circle key={`v${s}`} cx={x} cy={y} r={7} className="editor-valid-dot" />;
              })}
            {showHover && hoverSquare !== null && (() => {
              const { x, y } = toXY(hoverSquare);
              return <circle cx={x} cy={y} r={R + 2} className="editor-hover-ring" />;
            })()}
            {pieces}
          </svg>
        </div>
        {renderPalette('r')}
      </div>

      <p className="muted editor-tip">拖拽或点击两侧棋子即可摆盘；将棋盘上的棋子拖出棋盘、右键或使用“移除”工具可删子。</p>

      {notice && (
        <div className="banner editor-notice" role="alert">
          {notice}
        </div>
      )}

      <div className="editor-fen-bar">
        <button type="button" className="editor-fen-copy" onClick={() => void copyFen()} aria-label="复制 FEN" title="复制 FEN">
          {copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
        </button>
        <input
          type="text"
          className="editor-fen-input"
          aria-label="当前局面 FEN"
          value={fenDraft}
          onFocus={() => setFenEditing(true)}
          onChange={(e) => setFenDraft(e.target.value)}
          onBlur={applyFenDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          spellCheck={false}
        />
      </div>

      <div className="editor-toolbar">
        <button
          type="button"
          className={`icon-label-button ${tool?.kind === 'erase' ? 'on' : ''}`}
          aria-pressed={tool?.kind === 'erase'}
          onClick={() => {
            setSelectedSquare(null);
            setTool((cur) => (cur?.kind === 'erase' ? null : { kind: 'erase' }));
          }}
        >
          <Eraser size={16} aria-hidden="true" />
          移除
        </button>
        <button type="button" className="icon-label-button" onClick={handleClear}>
          <Trash2 size={16} aria-hidden="true" />
          清空
        </button>
        <button type="button" className="icon-label-button" onClick={handleReset}>
          <RotateCcw size={16} aria-hidden="true" />
          重设
        </button>
        <button type="button" className="primary icon-label-button editor-start-btn" onClick={handleStart}>
          <Swords size={16} aria-hidden="true" />
          完成编辑
        </button>
      </div>

      {drag?.moved && (
        <div
          className="editor-drag-ghost"
          style={{ left: drag.clientX, top: drag.clientY }}
          aria-hidden="true"
        >
          <PieceIcon color={drag.color} type={drag.type} theme={theme} className="editor-drag-piece" />
        </div>
      )}
    </div>
  );
}
