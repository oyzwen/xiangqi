// 棋盘表示：90 格一维数组，index = row * 9 + col。
// row 0 在最上方（黑方底线，FEN 第一段），row 9 是红方底线。
// col 0 是红方视角的最左列（ICCS 坐标 a 列）。

export type Color = 'r' | 'b';

export const KING = 1;
export const ADVISOR = 2;
export const BISHOP = 3;
export const KNIGHT = 4;
export const ROOK = 5;
export const CANNON = 6;
export const PAWN = 7;
export const BLACK_FLAG = 8;

/** 0 表示空格；红子 1..7，黑子 9..15 */
export type Piece = number;
/** from | (to << 7) */
export type Move = number;

export const INITIAL_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';

export const pieceType = (p: Piece) => p & 7;
export const pieceColor = (p: Piece): Color => (p & BLACK_FLAG ? 'b' : 'r');
export const makePiece = (c: Color, t: number): Piece => (c === 'b' ? t | BLACK_FLAG : t);
export const opposite = (c: Color): Color => (c === 'r' ? 'b' : 'r');

export const sq = (row: number, col: number) => row * 9 + col;
export const rowOf = (s: number) => (s / 9) | 0;
export const colOf = (s: number) => s % 9;
export const onBoard = (row: number, col: number) => row >= 0 && row < 10 && col >= 0 && col < 9;

export const encodeMove = (from: number, to: number): Move => from | (to << 7);
export const moveFrom = (m: Move) => m & 127;
export const moveTo = (m: Move) => m >> 7;

const TYPE_CHARS = ' KABNRCP';
const CHAR_TYPES: Record<string, number> = { k: KING, a: ADVISOR, b: BISHOP, e: BISHOP, n: KNIGHT, h: KNIGHT, r: ROOK, c: CANNON, p: PAWN };

export function pieceToChar(p: Piece): string {
  const ch = TYPE_CHARS[pieceType(p)];
  return pieceColor(p) === 'r' ? ch : ch.toLowerCase();
}

export function charToPiece(ch: string): Piece {
  const t = CHAR_TYPES[ch.toLowerCase()];
  if (!t) throw new Error(`非法棋子字符: ${ch}`);
  return makePiece(ch === ch.toUpperCase() ? 'r' : 'b', t);
}

/** ICCS / UCI 坐标，例如 h2e2 */
export function squareName(s: number): string {
  return 'abcdefghi'[colOf(s)] + String(9 - rowOf(s));
}

export function parseSquare(name: string): number {
  const col = name.charCodeAt(0) - 97;
  const rank = name.charCodeAt(1) - 48;
  if (col < 0 || col > 8 || rank < 0 || rank > 9 || name.length !== 2) return -1;
  return sq(9 - rank, col);
}

export function moveToUci(m: Move): string {
  return squareName(moveFrom(m)) + squareName(moveTo(m));
}

export function uciToMove(s: string): Move | null {
  const t = s.trim().toLowerCase().replace('-', '');
  if (t.length !== 4) return null;
  const from = parseSquare(t.slice(0, 2));
  const to = parseSquare(t.slice(2, 4));
  if (from < 0 || to < 0) return null;
  return encodeMove(from, to);
}

const inPalace = (c: Color, row: number, col: number) =>
  col >= 3 && col <= 5 && (c === 'r' ? row >= 7 : row <= 2);
const ownSide = (c: Color, row: number) => (c === 'r' ? row >= 5 : row <= 4);
const crossedRiver = (c: Color, row: number) => !ownSide(c, row);

const ORTHO: ReadonlyArray<readonly [number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG: ReadonlyArray<readonly [number, number]> = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

export interface Undo {
  move: Move;
  captured: Piece;
  halfmove: number;
}

export class Position {
  board = new Int8Array(90);
  turn: Color = 'r';
  /** 距上次吃子的半回合数（自然限着用） */
  halfmove = 0;
  fullmove = 1;
  kingSq: Record<Color, number> = { r: -1, b: -1 };

  static fromFen(fen: string): Position {
    const p = new Position();
    const parts = fen.trim().split(/\s+/);
    const rows = parts[0].split('/');
    if (rows.length !== 10) throw new Error('FEN 行数错误');
    for (let r = 0; r < 10; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (ch >= '1' && ch <= '9') c += Number(ch);
        else {
          if (c > 8) throw new Error('FEN 列数错误');
          const piece = charToPiece(ch);
          p.board[sq(r, c)] = piece;
          if (pieceType(piece) === KING) p.kingSq[pieceColor(piece)] = sq(r, c);
          c++;
        }
      }
      if (c !== 9) throw new Error('FEN 列数错误');
    }
    if (p.kingSq.r < 0 || p.kingSq.b < 0) throw new Error('FEN 缺少将帅');
    p.turn = parts[1] === 'b' ? 'b' : 'r';
    p.halfmove = Number(parts[4] ?? 0) || 0;
    p.fullmove = Number(parts[5] ?? 1) || 1;
    return p;
  }

  /** 只含棋盘部分 */
  boardFen(): string {
    const rows: string[] = [];
    for (let r = 0; r < 10; r++) {
      let s = '';
      let empty = 0;
      for (let c = 0; c < 9; c++) {
        const p = this.board[sq(r, c)];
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
    return rows.join('/');
  }

  toFen(): string {
    return `${this.boardFen()} ${this.turn === 'r' ? 'w' : 'b'} - - ${this.halfmove} ${this.fullmove}`;
  }

  /** 判断重复局面用的键 */
  key(): string {
    return this.boardFen() + this.turn;
  }

  clone(): Position {
    const p = new Position();
    p.board.set(this.board);
    p.turn = this.turn;
    p.halfmove = this.halfmove;
    p.fullmove = this.fullmove;
    p.kingSq = { ...this.kingSq };
    return p;
  }

  at(row: number, col: number): Piece {
    return this.board[sq(row, col)];
  }

  makeMove(m: Move): Undo {
    const from = moveFrom(m);
    const to = moveTo(m);
    const piece = this.board[from];
    const captured = this.board[to];
    const undo: Undo = { move: m, captured, halfmove: this.halfmove };
    this.board[to] = piece;
    this.board[from] = 0;
    if (pieceType(piece) === KING) this.kingSq[pieceColor(piece)] = to;
    this.halfmove = captured ? 0 : this.halfmove + 1;
    if (this.turn === 'b') this.fullmove++;
    this.turn = opposite(this.turn);
    return undo;
  }

  unmakeMove(u: Undo): void {
    const from = moveFrom(u.move);
    const to = moveTo(u.move);
    const piece = this.board[to];
    this.board[from] = piece;
    this.board[to] = u.captured;
    if (pieceType(piece) === KING) this.kingSq[pieceColor(piece)] = from;
    this.halfmove = u.halfmove;
    this.turn = opposite(this.turn);
    if (this.turn === 'b') this.fullmove--;
  }

  /** 格子 s 是否被 by 方的棋子攻击（含将帅照面） */
  isAttacked(s: number, by: Color): boolean {
    const b = this.board;
    const row = rowOf(s);
    const col = colOf(s);
    // 直线：车、炮、将帅照面、兵
    for (const [dr, dc] of ORTHO) {
      let r = row + dr;
      let c = col + dc;
      let screens = 0;
      while (onBoard(r, c)) {
        const p = b[sq(r, c)];
        if (p) {
          if (screens === 0) {
            if (pieceColor(p) === by) {
              const t = pieceType(p);
              if (t === ROOK) return true;
              if (t === KING && dc === 0) return true;
            }
          } else if (pieceColor(p) === by && pieceType(p) === CANNON) {
            return true;
          }
          screens++;
          if (screens > 1) break;
        }
        r += dr;
        c += dc;
      }
    }
    // 马：攻击者在 s 的马步位置，且其马腿（靠攻击者一侧）为空
    for (const [dr, dc] of [[-2, -1], [-2, 1], [2, -1], [2, 1], [-1, -2], [1, -2], [-1, 2], [1, 2]]) {
      const r = row + dr;
      const c = col + dc;
      if (!onBoard(r, c)) continue;
      const p = b[sq(r, c)];
      if (!p || pieceColor(p) !== by || pieceType(p) !== KNIGHT) continue;
      const legR = Math.abs(dr) === 2 ? r - Math.sign(dr) : r;
      const legC = Math.abs(dc) === 2 ? c - Math.sign(dc) : c;
      if (!b[sq(legR, legC)]) return true;
    }
    // 兵卒
    const fwd = by === 'r' ? -1 : 1; // 攻击方兵的前进方向
    {
      const r = row - fwd;
      if (onBoard(r, col)) {
        const p = b[sq(r, col)];
        if (p && pieceColor(p) === by && pieceType(p) === PAWN) return true;
      }
      for (const dc of [-1, 1]) {
        const c = col + dc;
        if (!onBoard(row, c)) continue;
        const p = b[sq(row, c)];
        if (p && pieceColor(p) === by && pieceType(p) === PAWN && crossedRiver(by, row)) return true;
      }
    }
    // 士、象（只能在本方区域内攻击）
    for (const [dr, dc] of DIAG) {
      const r = row + dr;
      const c = col + dc;
      if (onBoard(r, c) && inPalace(by, row, col)) {
        const p = b[sq(r, c)];
        if (p && pieceColor(p) === by && pieceType(p) === ADVISOR) return true;
      }
      const r2 = row + 2 * dr;
      const c2 = col + 2 * dc;
      if (onBoard(r2, c2) && ownSide(by, row) && !b[sq(r, c)]) {
        const p = b[sq(r2, c2)];
        if (p && pieceColor(p) === by && pieceType(p) === BISHOP) return true;
      }
    }
    return false;
  }

  inCheck(c: Color = this.turn): boolean {
    return this.isAttacked(this.kingSq[c], opposite(c));
  }

  /** 生成 color 方的伪合法着法（未检查是否送将） */
  pseudoMoves(color: Color = this.turn): Move[] {
    const out: Move[] = [];
    const b = this.board;
    const push = (from: number, r: number, c: number) => {
      if (!onBoard(r, c)) return;
      const t = b[sq(r, c)];
      if (t && pieceColor(t) === color) return;
      out.push(encodeMove(from, sq(r, c)));
    };
    for (let s = 0; s < 90; s++) {
      const p = b[s];
      if (!p || pieceColor(p) !== color) continue;
      const row = rowOf(s);
      const col = colOf(s);
      switch (pieceType(p)) {
        case KING:
          for (const [dr, dc] of ORTHO) if (inPalace(color, row + dr, col + dc)) push(s, row + dr, col + dc);
          break;
        case ADVISOR:
          for (const [dr, dc] of DIAG) if (inPalace(color, row + dr, col + dc)) push(s, row + dr, col + dc);
          break;
        case BISHOP:
          for (const [dr, dc] of DIAG) {
            const r = row + 2 * dr;
            const c = col + 2 * dc;
            if (onBoard(r, c) && ownSide(color, r) && !b[sq(row + dr, col + dc)]) push(s, r, c);
          }
          break;
        case KNIGHT:
          for (const [dr, dc] of ORTHO) {
            if (!onBoard(row + dr, col + dc) || b[sq(row + dr, col + dc)]) continue;
            if (dr === 0) {
              push(s, row - 1, col + 2 * dc);
              push(s, row + 1, col + 2 * dc);
            } else {
              push(s, row + 2 * dr, col - 1);
              push(s, row + 2 * dr, col + 1);
            }
          }
          break;
        case ROOK:
          for (const [dr, dc] of ORTHO) {
            let r = row + dr;
            let c = col + dc;
            while (onBoard(r, c)) {
              const t = b[sq(r, c)];
              if (!t) out.push(encodeMove(s, sq(r, c)));
              else {
                if (pieceColor(t) !== color) out.push(encodeMove(s, sq(r, c)));
                break;
              }
              r += dr;
              c += dc;
            }
          }
          break;
        case CANNON:
          for (const [dr, dc] of ORTHO) {
            let r = row + dr;
            let c = col + dc;
            let screen = false;
            while (onBoard(r, c)) {
              const t = b[sq(r, c)];
              if (!screen) {
                if (!t) out.push(encodeMove(s, sq(r, c)));
                else screen = true;
              } else if (t) {
                if (pieceColor(t) !== color) out.push(encodeMove(s, sq(r, c)));
                break;
              }
              r += dr;
              c += dc;
            }
          }
          break;
        case PAWN: {
          const fwd = color === 'r' ? -1 : 1;
          push(s, row + fwd, col);
          if (crossedRiver(color, row)) {
            push(s, row, col - 1);
            push(s, row, col + 1);
          }
          break;
        }
      }
    }
    return out;
  }

  legalMoves(): Move[] {
    const color = this.turn;
    const out: Move[] = [];
    for (const m of this.pseudoMoves(color)) {
      const u = this.makeMove(m);
      if (!this.inCheck(color)) out.push(m);
      this.unmakeMove(u);
    }
    return out;
  }

  isLegal(m: Move): boolean {
    const from = moveFrom(m);
    const p = this.board[from];
    if (!p || pieceColor(p) !== this.turn) return false;
    if (!this.pseudoMoves(this.turn).includes(m)) return false;
    const u = this.makeMove(m);
    const ok = !this.inCheck(opposite(this.turn));
    this.unmakeMove(u);
    return ok;
  }

  /** 双方都没有能过河进攻的子力（车马炮兵） */
  insufficientMaterial(): boolean {
    for (let s = 0; s < 90; s++) {
      const t = pieceType(this.board[s]);
      if (t === ROOK || t === KNIGHT || t === CANNON || t === PAWN) return false;
    }
    return true;
  }
}

const MAX_COUNT = [0, 1, 2, 2, 2, 2, 2, 5];

/**
 * 局面是否能由正常对局到达（子数不超过初始数量，士象兵将在合法位置）。
 * Pikafish 遇到不满足的局面会直接退出，调用引擎前必须先检查。
 */
export function engineSupported(pos: Position): boolean {
  const counts = { r: new Array(8).fill(0), b: new Array(8).fill(0) };
  for (let s = 0; s < 90; s++) {
    const p = pos.board[s];
    if (!p) continue;
    const c = pieceColor(p);
    const t = pieceType(p);
    if (++counts[c][t] > MAX_COUNT[t]) return false;
    const row = rowOf(s);
    const col = colOf(s);
    // 换成红方视角的行（9 为己方底线）
    const r = c === 'r' ? row : 9 - row;
    switch (t) {
      case KING:
        if (!inPalace('r', r, col)) return false;
        break;
      case ADVISOR:
        if (!((r === 9 || r === 7) && (col === 3 || col === 5)) && !(r === 8 && col === 4)) return false;
        break;
      case BISHOP:
        if (!((r === 9 || r === 5) && (col === 2 || col === 6)) && !(r === 7 && (col === 0 || col === 4 || col === 8))) return false;
        break;
      case PAWN:
        if (r > 6) return false;
        if (r >= 5 && col % 2 === 1) return false;
        break;
    }
  }
  return counts.r[KING] === 1 && counts.b[KING] === 1;
}

export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  const moves = pos.legalMoves();
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) {
    const u = pos.makeMove(m);
    n += perft(pos, depth - 1);
    pos.unmakeMove(u);
  }
  return n;
}
