import rawPuzzles from '../data/puzzles.json';

export interface Puzzle {
  id: number;
  title: string;
  source: string;
  fen: string;
  mateIn: number;
  solution: string[];
}

export const PUZZLES: Puzzle[] = rawPuzzles as Puzzle[];

const STORAGE_KEY = 'xq.puzzles';

interface PuzzleProgressData {
  solved: number[];
}

/** 读取已通关关卡集合 */
export function loadSolvedPuzzles(): Set<number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as Partial<PuzzleProgressData>;
    if (!Array.isArray(parsed.solved)) return new Set();
    const validIds = new Set(PUZZLES.map((p) => p.id));
    return new Set(parsed.solved.filter((id): id is number => typeof id === 'number' && validIds.has(id)));
  } catch {
    return new Set();
  }
}

/** 记录某关已通关并返回最新集合 */
export function markPuzzleSolved(id: number): Set<number> {
  const solved = loadSolvedPuzzles();
  solved.add(id);
  const sorted = [...solved].sort((a, b) => a - b);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ solved: sorted }));
  } catch {
    // 忽略存储配额等异常
  }
  return solved;
}

/** 判断某关是否已解锁：第 1 关默认解锁，其余需前一关已通关（或本关已通关） */
export function isPuzzleUnlocked(id: number, solved: Set<number>): boolean {
  return id === 1 || solved.has(id) || solved.has(id - 1);
}

/** 获取推荐挑战的下一关编号（首个已解锁但未通关的关卡） */
export function nextChallengePuzzleId(solved: Set<number>): number {
  const next = PUZZLES.find((p) => !solved.has(p.id) && isPuzzleUnlocked(p.id, solved));
  if (next) return next.id;
  return PUZZLES[0]?.id ?? 1;
}

/** 判断引擎返回的黑方被杀步数是否在红方剩余步数预算内 */
export function isMateWithinRemaining(mate: number | null | undefined, remainingRedMoves: number): boolean {
  return mate != null && mate < 0 && -mate <= remainingRedMoves;
}
