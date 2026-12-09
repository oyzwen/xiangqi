import {
  ADVISOR,
  BISHOP,
  CANNON,
  Color,
  INITIAL_FEN,
  KING,
  KNIGHT,
  PAWN,
  Position,
  ROOK,
  charToPiece,
  colOf,
  engineSupported,
  opposite,
  pieceColor,
  pieceToChar,
  pieceType,
  rowOf,
  sq,
} from '@xq/core';

export const MAX_PIECE_COUNT = [0, 1, 2, 2, 2, 2, 2, 5] as const;

/** 左右棋子栏排列顺序（参考摆盘界面） */
export const PALETTE_TYPES = [ADVISOR, ROOK, KNIGHT, KING, PAWN, BISHOP, CANNON] as const;

/** 清空后仅保留红帅黑将的最小骨架 */
export const KINGS_ONLY_FEN = '4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1';

export const PIECE_NAMES: Record<Color, Record<number, string>> = {
  r: { [KING]: '红帅', [ADVISOR]: '红仕', [BISHOP]: '红相', [KNIGHT]: '红马', [ROOK]: '红车', [CANNON]: '红炮', [PAWN]: '红兵' },
  b: { [KING]: '黑将', [ADVISOR]: '黑士', [BISHOP]: '黑象', [KNIGHT]: '黑马', [ROOK]: '黑车', [CANNON]: '黑炮', [PAWN]: '黑卒' },
};

/** 某方某类棋子能否摆放在指定格（与 Pikafish 引擎合法局面要求一致） */
export function canPlacePiece(color: Color, type: number, square: number): boolean {
  const row = rowOf(square);
  const col = colOf(square);
  if (row < 0 || row > 9 || col < 0 || col > 8) return false;
  const r = color === 'r' ? row : 9 - row;
  switch (type) {
    case KING:
      return r >= 7 && r <= 9 && col >= 3 && col <= 5;
    case ADVISOR:
      return ((r === 9 || r === 7) && (col === 3 || col === 5)) || (r === 8 && col === 4);
    case BISHOP:
      return ((r === 9 || r === 5) && (col === 2 || col === 6)) || (r === 7 && (col === 0 || col === 4 || col === 8));
    case PAWN:
      return r <= 6 && !(r >= 5 && col % 2 === 1);
    case KNIGHT:
    case ROOK:
    case CANNON:
      return true;
    default:
      return false;
  }
}

export function placementHint(color: Color, type: number): string {
  const side = color === 'r' ? '红方' : '黑方';
  switch (type) {
    case KING:
      return `${PIECE_NAMES[color][KING]}只能放在${side}九宫格内`;
    case ADVISOR:
      return `${PIECE_NAMES[color][ADVISOR]}只能放在${side}九宫的 5 个斜点上`;
    case BISHOP:
      return `${PIECE_NAMES[color][BISHOP]}只能放在${side}半场的 7 个象眼位置`;
    case PAWN:
      return `${PIECE_NAMES[color][PAWN]}不能退回己方底线，过河前只能位于一三五七九路`;
    default:
      return '该位置不能摆放此棋子';
  }
}

export function countBoardPieces(board: Int8Array): Record<Color, number[]> {
  const counts: Record<Color, number[]> = {
    r: [0, 0, 0, 0, 0, 0, 0, 0],
    b: [0, 0, 0, 0, 0, 0, 0, 0],
  };
  for (let s = 0; s < 90; s++) {
    const p = board[s];
    if (p) counts[pieceColor(p)][pieceType(p)]++;
  }
  return counts;
}

export function boardToFen(board: Int8Array, turn: Color): string {
  const rows: string[] = [];
  for (let r = 0; r < 10; r++) {
    let s = '';
    let empty = 0;
    for (let c = 0; c < 9; c++) {
      const p = board[sq(r, c)];
      if (!p) empty++;
      else {
        if (empty) s += empty;
        empty = 0;
        s += pieceToChar(p);
      }
    }
    if (empty) s += empty;
    rows.push(s);
  }
  return `${rows.join('/')} ${turn === 'r' ? 'w' : 'b'} - - 0 1`;
}

export function parseEditorFen(fen: string): { board: Int8Array; turn: Color } {
  const trimmed = fen.trim();
  if (!trimmed) throw new Error('FEN 不能为空');
  const parts = trimmed.split(/\s+/);
  const rows = parts[0].split('/');
  if (rows.length !== 10) throw new Error('FEN 格式错误：应包含 10 行');
  const board = new Int8Array(90);
  const counts: Record<Color, number[]> = {
    r: [0, 0, 0, 0, 0, 0, 0, 0],
    b: [0, 0, 0, 0, 0, 0, 0, 0],
  };
  for (let r = 0; r < 10; r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '9') {
        c += Number(ch);
      } else {
        if (c > 8) throw new Error(`FEN 第 ${r + 1} 行列数超出 9 列`);
        const piece = charToPiece(ch);
        const color = pieceColor(piece);
        const type = pieceType(piece);
        const s = sq(r, c);
        if (++counts[color][type] > MAX_PIECE_COUNT[type]) {
          throw new Error(`${PIECE_NAMES[color][type]}数量超出上限（最多 ${MAX_PIECE_COUNT[type]} 个）`);
        }
        if (!canPlacePiece(color, type, s)) {
          throw new Error(placementHint(color, type));
        }
        board[s] = piece;
        c++;
      }
    }
    if (c !== 9) throw new Error(`FEN 第 ${r + 1} 行列数不为 9`);
  }
  const side = parts[1]?.toLowerCase();
  const turn: Color = side === 'b' ? 'b' : 'r';
  return { board, turn };
}

export function initialEditorState(): { board: Int8Array; turn: Color } {
  return parseEditorFen(INITIAL_FEN);
}

export function kingsOnlyEditorState(turn: Color = 'r'): { board: Int8Array; turn: Color } {
  const state = parseEditorFen(KINGS_ONLY_FEN);
  return { board: state.board, turn };
}

function kingsFacing(pos: Position): boolean {
  const rk = pos.kingSq.r;
  const bk = pos.kingSq.b;
  if (rk < 0 || bk < 0 || colOf(rk) !== colOf(bk)) return false;
  const col = colOf(rk);
  const top = Math.min(rowOf(rk), rowOf(bk));
  const bottom = Math.max(rowOf(rk), rowOf(bk));
  for (let r = top + 1; r < bottom; r++) {
    if (pos.board[sq(r, col)]) return false;
  }
  return true;
}

export type PositionValidation =
  | { ok: true; fen: string; pos: Position }
  | { ok: false; error: string };

/** 校验摆好的局面是否可交由 Pikafish 引擎开始对局 */
export function validateCustomPosition(board: Int8Array, turn: Color): PositionValidation {
  const counts = countBoardPieces(board);
  if (counts.r[KING] !== 1) return { ok: false, error: '请先在红方九宫内放置红帅' };
  if (counts.b[KING] !== 1) return { ok: false, error: '请先在黑方九宫内放置黑将' };

  const fen = boardToFen(board, turn);
  let pos: Position;
  try {
    pos = Position.fromFen(fen);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (!engineSupported(pos)) {
    return { ok: false, error: '棋子数量或位置不符合象棋规则，无法交给引擎计算' };
  }
  if (kingsFacing(pos)) {
    return { ok: false, error: '将帅不能照面，请调整将帅位置或增加隔子' };
  }
  if (pos.inCheck(opposite(pos.turn))) {
    const side = pos.turn === 'r' ? '黑方' : '红方';
    return { ok: false, error: `${side}已被将军但当前未轮到其走棋，请调整棋子或切换先手方` };
  }
  if (pos.legalMoves().length === 0) {
    return { ok: false, error: '当前局面已无合法着法（已将死或困毙），请调整棋子' };
  }
  if (pos.insufficientMaterial()) {
    return { ok: false, error: '双方均无进攻子力，请至少放置车、马、炮或兵卒' };
  }
  return { ok: true, fen: pos.toFen(), pos };
}
