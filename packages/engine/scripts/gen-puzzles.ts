// 生成残局闯关题：随机摆子 → Pikafish 验证红先 N 步杀且第一步唯一。
// 用法：npx tsx packages/engine/scripts/gen-puzzles.ts [题数=30]
// 输出：apps/web/src/data/puzzles.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Position, engineSupported, makePiece, sq, KING, ADVISOR, BISHOP, KNIGHT, ROOK, CANNON, PAWN, type Color } from '@xq/core';
import { parseSearch } from '../src/index';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.join(here, '..', 'build');
const outFile = path.join(here, '..', '..', '..', 'apps', 'web', 'src', 'data', 'puzzles.json');
const TARGET = Number(process.argv[2] ?? 30);

const { default: createPikafish } = await import(path.join(build, 'pikafish.js'));
let lines: string[] = [];
let lastFen = '';
const mod = await createPikafish({ locateFile: (f: string) => path.join(build, f), print: (s: string) => { if (s.includes('CRITICAL')) console.error(s, '|', lastFen); lines.push(s); }, printErr: (s: string) => console.error('ENGINE:', s, '|', lastFen) });
mod.FS.writeFile('/pikafish.nnue', readFileSync(path.join(build, 'pikafish.nnue')));
mod._xq_init();
const run = (cmds: string[]) => {
  lines = [];
  for (const c of cmds) mod.ccall('xq_command', null, ['string'], [c]);
  return parseSearch(lines);
};

// 简单的可复现随机数
let seed = 20261116;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];

function place(pos: Position, color: Color, type: number, cells: [number, number][]) {
  const free = cells.filter(([r, c]) => !pos.board[sq(r, c)]);
  if (!free.length) return false;
  const [r, c] = pick(free);
  pos.board[sq(r, c)] = makePiece(color, type);
  if (type === KING) pos.kingSq[color] = sq(r, c);
  return true;
}

const range = (r0: number, r1: number, c0 = 0, c1 = 8) => {
  const out: [number, number][] = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([r, c]);
  return out;
};
const palace = (color: Color) => (color === 'b' ? range(0, 2, 3, 5) : range(7, 9, 3, 5));
const ADV = { b: [[0, 3], [0, 5], [1, 4], [2, 3], [2, 5]] as [number, number][], r: [[9, 3], [9, 5], [8, 4], [7, 3], [7, 5]] as [number, number][] };
const BIS = { b: [[0, 2], [0, 6], [2, 0], [2, 4], [2, 8], [4, 2], [4, 6]] as [number, number][], r: [[9, 2], [9, 6], [7, 0], [7, 4], [7, 8], [5, 2], [5, 6]] as [number, number][] };

function randomPosition(): Position | null {
  const pos = new Position();
  place(pos, 'b', KING, palace('b'));
  place(pos, 'r', KING, palace('r'));
  // 黑方防守子力
  const nAdv = Math.floor(rnd() * 3);
  for (let i = 0; i < nAdv; i++) place(pos, 'b', ADVISOR, ADV.b);
  const nBis = Math.floor(rnd() * 3);
  for (let i = 0; i < nBis; i++) place(pos, 'b', BISHOP, BIS.b);
  // 黑方反击子力：让题目必须连将
  const blackAtk = [ROOK, KNIGHT, CANNON, PAWN, PAWN];
  const nBA = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < nBA; i++) {
    const t = pick(blackAtk);
    place(pos, 'b', t, t === PAWN ? range(5, 9) : range(3, 9));
  }
  // 红方进攻子力
  const redAtk = [ROOK, ROOK, KNIGHT, KNIGHT, CANNON, CANNON, PAWN, PAWN];
  const nRA = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < nRA; i++) {
    const t = pick(redAtk);
    place(pos, 'r', t, t === PAWN ? range(0, 4) : range(0, 6));
  }
  pos.turn = 'r';
  // 合法性：黑方未被将军（红先），红方也不能已被将
  if (!engineSupported(pos)) return null;
  if (pos.inCheck("b") || pos.inCheck("r")) return null;
  if (pos.legalMoves().length === 0) return null;
  return pos;
}

interface Puzzle {
  id: number;
  fen: string;
  mateIn: number;
  solution: string[];
}

const found: Puzzle[] = [];
const seen = new Set<string>();
const want = (n: number) => {
  // 题目分布：1 步杀 6 题，2 步杀 10 题，3 步杀 9 题，4–5 步杀 5 题
  const quota: Record<number, number> = { 1: 6, 2: 10, 3: 9, 4: 3, 5: 2 };
  const scale = TARGET / 30;
  return found.filter((p) => p.mateIn === n).length < Math.round((quota[n] ?? 0) * scale);
};

let tries = 0;
while (found.length < TARGET && tries < 400000) {
  tries++;
  const pos = randomPosition();
  if (!pos) continue;
  const fen = pos.toFen();
  if (seen.has(fen)) continue;
  seen.add(fen);
  lastFen = fen;
  const r = run(['setoption name MultiPV value 2', `position fen ${fen}`, 'go depth 12']);
  const best = r.lines[0];
  if (!best || best.mate === null || best.mate <= 0 || best.mate > 5) continue;
  const n = best.mate;
  if (!want(n)) continue;
  // 第一步唯一：第二候选不能同样快杀
  const second = r.lines[1];
  if (second && second.mate !== null && second.mate > 0 && second.mate <= n) continue;
  // 至少要有一些变化：1 步杀以外要求黑方有不止一种应法时也成立（引擎已保证）
  found.push({ id: 0, fen, mateIn: n, solution: best.pv.slice(0, 2 * n - 1) });
  process.stdout.write(`\r已找到 ${found.length}/${TARGET}（尝试 ${tries}）`);
}
console.log();

found.sort((a, b) => a.mateIn - b.mateIn);
found.forEach((p, i) => (p.id = i + 1));
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(found, null, 1) + '\n');
console.log(`写入 ${outFile}：${found.map((p) => p.mateIn).join(',')}`);
