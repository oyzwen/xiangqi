import { describe, expect, it } from 'vitest';
import {
  Game, INITIAL_FEN, Position, engineSupported, moveToChinese, moveToUci, parseMove, parsePgn, perft, toPgn, uciToMove,
} from '../src';

describe('perft（初始局面）', () => {
  const pos = Position.fromFen(INITIAL_FEN);
  it('depth 1-3', () => {
    expect(perft(pos, 1)).toBe(44);
    expect(perft(pos, 2)).toBe(1920);
    expect(perft(pos, 3)).toBe(79666);
  });
  it.runIf(process.env.PERFT4)('depth 4', () => {
    expect(perft(pos, 4)).toBe(3290240);
  });
});

describe('FEN', () => {
  it('读写一致', () => {
    expect(Position.fromFen(INITIAL_FEN).toFen()).toBe(INITIAL_FEN);
  });
});

describe('规则', () => {
  it('将帅不能照面', () => {
    const p = Position.fromFen('3k5/9/9/9/9/9/9/9/9/4K4 w - - 0 1');
    expect(p.legalMoves().map(moveToUci).sort()).toEqual(['e0e1', 'e0f0']);
  });

  it('将死', () => {
    const g = new Game('4k4/R8/8R/9/9/9/9/9/9/3K5 w - - 0 1');
    expect(g.move('i7i9')?.check).toBe(true);
    expect(g.result).toEqual({ winner: 'r', reason: 'checkmate' });
  });

  it('困毙判负', () => {
    const g = new Game('4k4/3P5/9/9/9/5R3/9/9/9/3K5 b - - 0 1');
    expect(g.result).toEqual({ winner: 'r', reason: 'stalemate' });
  });

  it('长将判负', () => {
    const g = new Game('4k4/8R/4p4/9/9/9/9/9/9/3K5 w - - 0 1');
    const cycle = ['i8i9', 'e9e8', 'i9i8', 'e8e9'];
    for (const m of cycle) expect(g.move(m)).not.toBeNull();
    expect(g.result).toBeNull();
    for (const m of cycle) expect(g.move(m)).not.toBeNull();
    expect(g.result).toEqual({ winner: 'b', reason: 'perpetual_check' });
  });

  it('双方不将军的重复局面判和', () => {
    const g = new Game();
    const cycle = ['h0g2', 'h9g7', 'g2h0', 'g7h9'];
    for (let i = 0; i < 2; i++) for (const m of cycle) g.move(m);
    expect(g.result).toEqual({ winner: null, reason: 'repetition' });
  });

  it('蹩马腿、塞象眼、炮架', () => {
    const g = new Game();
    expect(g.legalMoves()).not.toContain('b0d1'); // 马不能走日字以外
    expect(g.legalMoves()).toContain('h2h9'); // 炮隔子打马
    expect(g.legalMoves()).not.toContain('h2h8'); // 炮不能直接吃
    const blocked = new Game('4k4/9/9/9/9/9/9/9/1P7/1N2K4 w - - 0 1');
    expect(blocked.legalMoves()).not.toContain('b0a2');
    expect(blocked.legalMoves()).not.toContain('b0c2');
  });

  it('engineSupported 校验子数与位置', () => {
    expect(engineSupported(Position.fromFen(INITIAL_FEN))).toBe(true);
    // 三个车
    expect(engineSupported(Position.fromFen('5ab2/8R/3k5/9/R8/2R1r4/9/5K3/8p/9 w - - 0 1'))).toBe(false);
    // 红兵在己方底线
    expect(engineSupported(Position.fromFen('4k4/9/9/9/9/9/9/9/9/P3K4 w - - 0 1'))).toBe(false);
    // 未过河的兵在奇数列
    expect(engineSupported(Position.fromFen('4k4/9/9/9/9/9/1P7/9/9/4K4 w - - 0 1'))).toBe(false);
    // 黑卒过河在任意列、红士在九宫角
    expect(engineSupported(Position.fromFen('4k4/9/9/9/9/9/9/1p7/9/3AK4 w - - 0 1'))).toBe(true);
    // 象不在象位
    expect(engineSupported(Position.fromFen('4k4/9/9/9/9/9/9/9/4B4/4K4 w - - 0 1'))).toBe(false);
  });

  it('悔棋恢复局面', () => {
    const g = new Game();
    g.move('h2e2');
    g.move('h9g7');
    g.undo();
    g.undo();
    expect(g.fen()).toBe(INITIAL_FEN);
  });
});

describe('中文记谱', () => {
  const pos = Position.fromFen(INITIAL_FEN);
  const cn = (p: Position, u: string) => moveToChinese(p, uciToMove(u)!);
  it('基本着法', () => {
    expect(cn(pos, 'h2e2')).toBe('炮二平五');
    expect(cn(pos, 'h0g2')).toBe('馬二进三');
    expect(cn(pos, 'b2b9')).toBe('炮八进七');
    expect(cn(pos, 'g0e2')).toBe('相三进五');
    expect(cn(pos, 'i0i1')).toBe('車一进一');
    const b = Position.fromFen(INITIAL_FEN.replace(' w ', ' b '));
    expect(cn(b, 'h9g7')).toBe('馬８进７');
    expect(cn(b, 'b7e7')).toBe('炮２平５');
  });
  it('前后区分', () => {
    const p = Position.fromFen('4k4/9/9/9/9/4C4/9/4C4/9/3K5 w - - 0 1');
    expect(cn(p, 'e4e8')).toBe('前炮进四');
    expect(cn(p, 'e2d2')).toBe('后炮平六');
  });
  it('解析中文与 ICCS', () => {
    expect(parseMove(pos, '炮二平五')).toBe(uciToMove('h2e2'));
    expect(parseMove(pos, '砲2平5')).toBe(uciToMove('h2e2'));
    expect(parseMove(pos, '馬二进三')).toBe(uciToMove('h0g2'));
    expect(parseMove(pos, '马二进三')).toBe(uciToMove('h0g2'));
    expect(parseMove(pos, 'H2-E2')).toBe(uciToMove('h2e2'));
    expect(parseMove(pos, '马二进四')).toBeNull(); // 蹩马腿
  });
});

describe('PGN', () => {
  it('导出再导入局面一致', () => {
    const g = Game.fromMoves(INITIAL_FEN, ['h2e2', 'h9g7', 'h0g2', 'i9h9', 'i0h0', 'b9c7']);
    const text = toPgn(g, { Red: '张三', Black: '李四' });
    expect(text).toContain('1. 炮二平五 馬８进７');
    const parsed = parsePgn(text);
    expect(parsed.headers.Red).toBe('张三');
    expect(parsed.game.fen()).toBe(g.fen());
  });
});
