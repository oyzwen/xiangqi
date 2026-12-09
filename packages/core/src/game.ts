import { moveToChinese } from './notation';
import { Color, INITIAL_FEN, Move, Position, Undo, moveToUci, opposite, uciToMove } from './position';

export type Winner = Color | null;
export type EndReason =
  | 'checkmate' // 将死
  | 'stalemate' // 困毙
  | 'perpetual_check' // 长将判负
  | 'repetition' // 重复局面判和
  | 'sixty_moves' // 自然限着
  | 'insufficient' // 双方无进攻子力
  | 'resign'
  | 'timeout'
  | 'draw_agreed'
  | 'abandon';

export interface GameResult {
  winner: Winner;
  reason: EndReason;
}

export interface MoveRecord {
  uci: string;
  notation: string;
  color: Color;
  captured: boolean;
  check: boolean;
}

/** 自然限着：60 回合（120 个半回合）无吃子 */
export const SIXTY_MOVE_PLIES = 120;

export const RESULT_TEXT: Record<EndReason, string> = {
  checkmate: '将死',
  stalemate: '困毙',
  perpetual_check: '长将判负',
  repetition: '重复局面判和',
  sixty_moves: '六十回合无吃子判和',
  insufficient: '双方均无进攻子力判和',
  resign: '认输',
  timeout: '超时',
  draw_agreed: '双方同意和棋',
  abandon: '逃跑判负',
};

export class Game {
  readonly startFen: string;
  readonly pos: Position;
  readonly history: MoveRecord[] = [];
  private undos: Undo[] = [];
  /** keys[i] 为第 i 个半回合之后的局面键，keys[0] 为初始局面 */
  private keys: string[];
  result: GameResult | null = null;

  constructor(fen: string = INITIAL_FEN) {
    this.pos = Position.fromFen(fen);
    this.startFen = this.pos.toFen();
    this.keys = [this.pos.key()];
    this.result = this.detectEnd();
  }

  static fromMoves(fen: string, ucis: string[]): Game {
    const g = new Game(fen);
    for (const u of ucis) if (!g.move(u)) throw new Error(`非法着法: ${u}`);
    return g;
  }

  get turn(): Color {
    return this.pos.turn;
  }

  get over(): boolean {
    return this.result !== null;
  }

  fen(): string {
    return this.pos.toFen();
  }

  moves(): string[] {
    return this.history.map((h) => h.uci);
  }

  legalMoves(): string[] {
    return this.result ? [] : this.pos.legalMoves().map(moveToUci);
  }

  /** 从某格出发的合法着法目标，用于界面提示 */
  legalTargets(fromSquare: number): number[] {
    if (this.result) return [];
    return this.pos.legalMoves().filter((m) => (m & 127) === fromSquare).map((m) => m >> 7);
  }

  lastMove(): Move | null {
    const u = this.undos[this.undos.length - 1];
    return u ? u.move : null;
  }

  /** 走一步；非法或已终局返回 null */
  move(uci: string): MoveRecord | null {
    if (this.result) return null;
    const m = uciToMove(uci);
    if (m === null || !this.pos.isLegal(m)) return null;
    const color = this.pos.turn;
    const notation = moveToChinese(this.pos, m);
    const u = this.pos.makeMove(m);
    const rec: MoveRecord = {
      uci: moveToUci(m),
      notation,
      color,
      captured: u.captured !== 0,
      check: this.pos.inCheck(),
    };
    this.undos.push(u);
    this.history.push(rec);
    this.keys.push(this.pos.key());
    this.result = this.detectEnd();
    return rec;
  }

  /** 撤销最后一步（同时清除按规则判定的结果） */
  undo(): MoveRecord | null {
    const u = this.undos.pop();
    if (!u) return null;
    this.pos.unmakeMove(u);
    this.keys.pop();
    this.result = null;
    return this.history.pop() ?? null;
  }

  /** 认输、超时、议和等外部结果 */
  finish(result: GameResult): void {
    if (!this.result) this.result = result;
  }

  private detectEnd(): GameResult | null {
    const pos = this.pos;
    if (pos.legalMoves().length === 0) {
      return { winner: opposite(pos.turn), reason: pos.inCheck() ? 'checkmate' : 'stalemate' };
    }
    const rep = this.detectRepetition();
    if (rep) return rep;
    if (pos.halfmove >= SIXTY_MOVE_PLIES) return { winner: null, reason: 'sixty_moves' };
    if (pos.insufficientMaterial()) return { winner: null, reason: 'insufficient' };
    return null;
  }

  /**
   * 同一局面第三次出现时裁决：
   * 循环内一方每步都将军而另一方不是，则将军方判负（长将）；否则判和。
   * 长捉等更细的亚洲规则暂未实现。
   */
  private detectRepetition(): GameResult | null {
    const n = this.keys.length - 1;
    const key = this.keys[n];
    const prev: number[] = [];
    for (let i = n - 2; i >= 0; i -= 2) if (this.keys[i] === key) prev.push(i);
    if (prev.length < 2) return null;
    const start = prev[0]; // 最近一次出现
    const checks: Record<Color, { all: boolean; count: number }> = {
      r: { all: true, count: 0 },
      b: { all: true, count: 0 },
    };
    for (let i = start; i < n; i++) {
      const h = this.history[i];
      checks[h.color].count++;
      if (!h.check) checks[h.color].all = false;
    }
    const rPerp = checks.r.all && checks.r.count > 0;
    const bPerp = checks.b.all && checks.b.count > 0;
    if (rPerp && !bPerp) return { winner: 'b', reason: 'perpetual_check' };
    if (bPerp && !rPerp) return { winner: 'r', reason: 'perpetual_check' };
    return { winner: null, reason: 'repetition' };
  }
}
