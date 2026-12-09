// Pikafish 引擎客户端（主线程侧）。单线程 WASM：每次搜索必须有界，不能用 go infinite。

export interface PvLine {
  multipv: number;
  depth: number;
  /** 以走子方视角的分数（厘兵）；将杀时为 ±(30000 - 步数) */
  score: number;
  mate: number | null;
  pv: string[];
}

export interface AnalyzeResult {
  bestmove: string | null;
  lines: PvLine[];
}

export interface Level {
  id: number;
  name: string;
  desc: string;
  depth?: number;
  movetime?: number;
  multipv: number;
  /** 与最佳着法分差在该范围内的候选可以被随机选中 */
  tolerance: number;
}

export const LEVELS: Level[] = [
  { id: 1, name: '入门', desc: '刚学会走子', depth: 1, multipv: 8, tolerance: 400 },
  { id: 2, name: '初级', desc: '会基本杀法', depth: 3, multipv: 5, tolerance: 160 },
  { id: 3, name: '中级', desc: '业余爱好者', depth: 6, multipv: 3, tolerance: 60 },
  { id: 4, name: '高级', desc: '业余强手', depth: 10, multipv: 2, tolerance: 20 },
  { id: 5, name: '大师', desc: '每步约 1 秒', movetime: 1000, multipv: 1, tolerance: 0 },
  { id: 6, name: '特级', desc: '每步约 3 秒', movetime: 3000, multipv: 1, tolerance: 0 },
];

type Pending = { resolve: (lines: string[]) => void; reject: (e: Error) => void };

export function parseInfo(line: string): PvLine | null {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
  const t = line.split(' ');
  const get = (k: string) => {
    const i = t.indexOf(k);
    return i >= 0 ? t[i + 1] : undefined;
  };
  const si = t.indexOf('score');
  if (si < 0) return null;
  const kind = t[si + 1];
  const val = Number(t[si + 2]);
  const mate = kind === 'mate' ? val : null;
  const score = mate !== null ? (mate > 0 ? 30000 - mate : -30000 - mate) : val;
  return {
    multipv: Number(get('multipv') ?? 1),
    depth: Number(get('depth') ?? 0),
    score,
    mate,
    pv: t.slice(t.indexOf('pv') + 1),
  };
}

/** 从搜索输出中提取每个 multipv 的最后一条（最深）结果 */
export function parseSearch(lines: string[]): AnalyzeResult {
  const best = new Map<number, PvLine>();
  let bestmove: string | null = null;
  for (const l of lines) {
    const info = parseInfo(l);
    if (info && !l.includes(' bound ') && !l.includes('lowerbound') && !l.includes('upperbound')) best.set(info.multipv, info);
    if (l.startsWith('bestmove')) {
      const m = l.split(' ')[1];
      bestmove = m && m !== '(none)' ? m : null;
    }
  }
  return { bestmove, lines: [...best.values()].sort((a, b) => a.multipv - b.multipv) };
}

export class EngineClient {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private queue: Promise<unknown> = Promise.resolve();
  onProgress?: (loaded: number, total: number) => void;
  onDownload?: (active: boolean) => void;

  /** base：pikafish.js / .wasm / .nnue 所在目录的绝对 URL，以 / 结尾 */
  constructor(private base: string) {}

  init(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker = w;
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'download') this.onDownload?.(m.active);
        else if (m.type === 'progress') this.onProgress?.(m.loaded, m.total);
        else if (m.type === 'ready') resolve();
        else if (m.type === 'result') {
          this.pending.get(m.id)?.resolve(m.lines);
          this.pending.delete(m.id);
        } else if (m.type === 'error') {
          const err = new Error(m.message);
          if (m.id !== undefined && this.pending.has(m.id)) {
            this.pending.get(m.id)!.reject(err);
            this.pending.delete(m.id);
          } else reject(err);
        }
      };
      w.onerror = (e) => reject(new Error(e.message || '引擎加载失败'));
      w.postMessage({ type: 'init', base: this.base });
    });
    this.ready.catch(() => {
      this.ready = null;
      this.worker?.terminate();
      this.worker = null;
    });
    return this.ready;
  }

  /** 串行执行一批 UCI 命令，返回输出行 */
  private run(commands: string[]): Promise<string[]> {
    const task = this.queue.then(async () => {
      await this.init();
      const id = ++this.seq;
      return new Promise<string[]>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker!.postMessage({ type: 'run', id, commands });
      });
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  private positionCmd(fen: string, moves: string[]) {
    return `position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`;
  }

  async analyze(fen: string, moves: string[], opts: { depth?: number; movetime?: number; multipv?: number }): Promise<AnalyzeResult> {
    const go = opts.movetime ? `go movetime ${opts.movetime}` : `go depth ${opts.depth ?? 12}`;
    const lines = await this.run([
      `setoption name MultiPV value ${opts.multipv ?? 1}`,
      this.positionCmd(fen, moves),
      go,
    ]);
    return parseSearch(lines);
  }

  /** 按难度选一步棋 */
  async bestMove(fen: string, moves: string[], level: Level): Promise<string | null> {
    const r = await this.analyze(fen, moves, { depth: level.depth, movetime: level.movetime, multipv: level.multipv });
    if (!r.lines.length || level.tolerance <= 0) return r.bestmove;
    const top = r.lines[0].score;
    // 必杀或被杀时不放水
    if (Math.abs(top) > 20000) return r.bestmove;
    const cands = r.lines.filter((l) => top - l.score <= level.tolerance && l.pv.length);
    // 分数越接近最佳，被选概率越高
    const weights = cands.map((l) => Math.exp(-(top - l.score) / Math.max(1, level.tolerance / 2)));
    let x = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cands.length; i++) {
      x -= weights[i];
      if (x <= 0) return cands[i].pv[0];
    }
    return r.bestmove;
  }

  newGame(): Promise<string[]> {
    return this.run(['ucinewgame', 'isready']);
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }
}
