import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Game, Position, engineSupported } from '../src';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/src/data/puzzles.json');
const puzzles = JSON.parse(readFileSync(file, 'utf8')) as { id: number; fen: string; mateIn: number; solution: string[] }[];

describe('残局题库', () => {
  it('题目数量与编号', () => {
    expect(puzzles.length).toBeGreaterThanOrEqual(30);
    expect(puzzles.map((p) => p.id)).toEqual(puzzles.map((_, i) => i + 1));
  });
  for (const p of puzzles) {
    it(`第 ${p.id} 题（${p.mateIn} 步杀）解法合法且红方获胜`, () => {
      expect(engineSupported(Position.fromFen(p.fen))).toBe(true);
      const g = new Game(p.fen);
      expect(g.turn).toBe('r');
      expect(g.result).toBeNull();
      expect(p.solution).toHaveLength(2 * p.mateIn - 1);
      for (const m of p.solution) expect(g.move(m), m).not.toBeNull();
      expect(g.result?.winner).toBe('r');
      expect(['checkmate', 'stalemate']).toContain(g.result?.reason);
    });
  }
});
