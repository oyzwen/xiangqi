import { Game, GameResult } from './game';
import { parseMove } from './notation';
import { INITIAL_FEN, moveToUci } from './position';

export interface PgnHeaders {
  [key: string]: string;
}

export function resultToPgn(r: GameResult | null): string {
  if (!r) return '*';
  if (r.winner === 'r') return '1-0';
  if (r.winner === 'b') return '0-1';
  return '1/2-1/2';
}

const escape = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/** 导出为中文记谱的 PGN（[Format "Chinese"]） */
export function toPgn(game: Game, headers: PgnHeaders = {}): string {
  const tags: PgnHeaders = {
    Game: 'Chinese Chess',
    Event: '',
    Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    Red: '',
    Black: '',
    ...headers,
    Result: resultToPgn(game.result),
    Format: 'Chinese',
  };
  if (game.startFen !== INITIAL_FEN) tags.FEN = game.startFen;
  const head = Object.entries(tags).map(([k, v]) => `[${k} "${escape(v)}"]`).join('\n');
  const parts: string[] = [];
  const blackFirst = game.startFen.split(' ')[1] === 'b';
  let num = Number(game.startFen.split(' ')[5] ?? 1) || 1;
  game.history.forEach((h, i) => {
    if (i === 0 && blackFirst) parts.push(`${num}. ...`);
    if (h.color === 'r') parts.push(`${num}.`);
    parts.push(h.notation);
    if (h.color === 'b') num++;
  });
  parts.push(tags.Result);
  // 每行最多约 10 个记号，便于阅读
  const lines: string[] = [];
  for (let i = 0; i < parts.length; i += 9) lines.push(parts.slice(i, i + 9).join(' '));
  return `${head}\n\n${lines.join('\n')}\n`;
}

export interface ParsedPgn {
  headers: PgnHeaders;
  game: Game;
}

/** 解析 PGN：支持中文记谱与 ICCS（H2-E2 / h2e2） */
export function parsePgn(text: string): ParsedPgn {
  const headers: PgnHeaders = {};
  const tagRe = /\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(text))) headers[m[1]] = m[2].replace(/\\(.)/g, '$1');
  const body = text
    .replace(tagRe, ' ')
    .replace(/\{[^}]*\}/g, ' ') // 注释
    .replace(/\([^)]*\)/g, ' ') // 变着
    .replace(/;[^\n]*/g, ' ');
  const game = new Game(headers.FEN || INITIAL_FEN);
  for (const raw of body.split(/\s+/)) {
    const tok = raw.replace(/^\d+\.+/, '').replace(/[!?+#]+$/, '');
    if (!tok || tok === '...' || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) continue;
    const mv = parseMove(game.pos, tok);
    if (mv === null) throw new Error(`无法解析着法: ${tok}`);
    game.move(moveToUci(mv));
  }
  return { headers, game };
}
