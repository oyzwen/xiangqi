import {
  ADVISOR, BISHOP, KING, KNIGHT, PAWN,
  Color, Move, Position, colOf, moveFrom, moveTo, pieceColor, pieceType, rowOf, sq, uciToMove,
} from './position';

const NAMES: Record<Color, string[]> = {
  r: ['', '帅', '仕', '相', '馬', '車', '炮', '兵'],
  b: ['', '将', '士', '象', '馬', '車', '炮', '卒'],
};
const CN_DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const FW_DIGITS = ['', '１', '２', '３', '４', '５', '６', '７', '８', '９'];

const digit = (c: Color, n: number) => (c === 'r' ? CN_DIGITS[n] : FW_DIGITS[n]);
/** 纵线号：红方从右往左一到九，黑方从（黑方视角）右往左 1 到 9 */
const fileNum = (c: Color, col: number) => (c === 'r' ? 9 - col : col + 1);

export function pieceName(p: number): string {
  return NAMES[pieceColor(p)][pieceType(p)];
}

/** 中文纵线记谱，pos 为走子前局面 */
export function moveToChinese(pos: Position, m: Move): string {
  const from = moveFrom(m);
  const to = moveTo(m);
  const p = pos.board[from];
  const color = pieceColor(p);
  const type = pieceType(p);
  const name = NAMES[color][type];
  const fr = rowOf(from), fc = colOf(from), tr = rowOf(to), tc = colOf(to);

  let head = name + digit(color, fileNum(color, fc));
  // 士、象同列时不需要区分前后（能进的一定在后，能退的一定在前）
  if (type !== ADVISOR && type !== BISHOP && type !== KING) {
    const same: number[] = [];
    for (let r = 0; r < 10; r++) if (pos.board[sq(r, fc)] === p) same.push(r);
    if (same.length > 1) {
      // 从前往后排序：红方 row 小的在前
      same.sort((a, b) => (color === 'r' ? a - b : b - a));
      const idx = same.indexOf(fr);
      const labels = same.length === 2 ? ['前', '后'] : same.length === 3 ? ['前', '中', '后'] : ['一', '二', '三', '四', '五'];
      let multiFiles = false;
      if (type === PAWN) {
        let files = 0;
        for (let c = 0; c < 9; c++) {
          let n = 0;
          for (let r = 0; r < 10; r++) if (pos.board[sq(r, c)] === p) n++;
          if (n > 1) files++;
        }
        multiFiles = files > 1;
      }
      head = labels[idx] + (multiFiles ? digit(color, fileNum(color, fc)) : name);
    }
  }

  const forward = color === 'r' ? fr - tr : tr - fr;
  let action: string;
  if (forward === 0) action = '平' + digit(color, fileNum(color, tc));
  else {
    action = forward > 0 ? '进' : '退';
    if (type === KNIGHT || type === BISHOP || type === ADVISOR) action += digit(color, fileNum(color, tc));
    else action += digit(color, Math.abs(forward));
  }
  return head + action;
}

const NORMALIZE: Record<string, string> = {
  車: '车', 俥: '车', 伡: '车', 馬: '马', 傌: '马', 碼: '马', 砲: '炮', 包: '炮', 帥: '将', 帅: '将', 將: '将',
  仕: '士', 相: '象', 兵: '卒', 進: '进', 後: '后', 退: '退', 平: '平',
};

function normalize(s: string): string {
  let out = '';
  for (const ch of s.replace(/\s+/g, '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0xff10 && code <= 0xff19) out += String(code - 0xff10);
    else if (CN_DIGITS.includes(ch) && ch !== '') out += String(CN_DIGITS.indexOf(ch));
    else out += NORMALIZE[ch] ?? ch;
  }
  return out;
}

/** 解析中文记谱或 ICCS（h2e2 / H2-E2），返回合法着法；无法解析返回 null */
export function parseMove(pos: Position, text: string): Move | null {
  const t = text.trim();
  if (/^[a-iA-I][0-9]-?[a-iA-I][0-9]$/.test(t)) {
    const m = uciToMove(t);
    return m !== null && pos.isLegal(m) ? m : null;
  }
  const target = normalize(t);
  for (const m of pos.legalMoves()) {
    if (normalize(moveToChinese(pos, m)) === target) return m;
  }
  return null;
}
