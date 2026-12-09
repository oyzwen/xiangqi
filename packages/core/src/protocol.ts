// 客户端与服务端共用的在线对局协议类型
import type { Color } from './position';
import type { GameResult } from './game';

export interface TimeControl {
  /** 每方基础用时（分钟） */
  base: number;
  /** 每步加秒 */
  inc: number;
}

export const MOVE_TIME_LIMIT_MS = 120_000;

export const TIME_CONTROLS: { key: string; label: string; tc: TimeControl }[] = [
  { key: '5+5', label: '超快：5分钟 + 每步5秒', tc: { base: 5, inc: 5 } },
  { key: '15+15', label: '快棋：15分钟 + 每步15秒', tc: { base: 15, inc: 15 } },
  { key: '30+30', label: '慢棋：30分钟 + 每步30秒', tc: { base: 30, inc: 30 } },
  { key: '10+0', label: '10分钟包干', tc: { base: 10, inc: 0 } },
  { key: '20+0', label: '20分钟包干', tc: { base: 20, inc: 0 } },
  { key: '30+0', label: '30分钟包干', tc: { base: 30, inc: 0 } },
];

export const DEFAULT_TIME_CONTROL_KEY = '15+15';

export const tcKey = (tc: TimeControl) => `${tc.base}+${tc.inc}`;

export interface PublicUser {
  id: string;
  name: string;
  rating: number;
  guest: boolean;
}

export interface UserProfile extends PublicUser {
  avatar: string | null;
  /** 仅当前登录用户本人接口返回；他人公开资料中不包含 */
  email?: string | null;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  createdAt: number;
}

export interface SeatInfo extends PublicUser {
  online: boolean;
  /** 断线后判负的截止时间（服务器时间戳 ms） */
  disconnectDeadline: number | null;
}

export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface PendingRequest {
  kind: 'undo' | 'draw';
  from: Color;
}

export const ROOM_CHAT_MAX_LENGTH = 200;
export const ROOM_CHAT_HISTORY_LIMIT = 50;

export interface RoomChatMessage {
  id: number;
  color: Color;
  name: string;
  text: string;
}

export interface RoomState {
  id: string;
  status: RoomStatus;
  tc: TimeControl;
  rated: boolean;
  startFen: string;
  moves: string[];
  players: { r: SeatInfo | null; b: SeatInfo | null };
  /** 各方剩余时间（ms），以 serverNow 时刻为准 */
  clocks: { r: number; b: number };
  /** 正在走的钟；null 表示钟未运行 */
  running: Color | null;
  /** 当前回合开始时间；钟未运行时为 null */
  turnStartedAt: number | null;
  serverNow: number;
  pending: PendingRequest | null;
  rematchFrom?: Color | null;
  rematchRoomId?: string | null;
  result: GameResult | null;
  ratingDelta: { r: number; b: number } | null;
  spectators: number;
  /** 终局后保存的棋谱 id */
  gameId: string | null;
}

export interface GameSummary {
  id: string;
  red: PublicUser;
  black: PublicUser;
  result: string;
  reason: string;
  rated: boolean;
  tc: string;
  moveCount: number;
  createdAt: number;
}

export interface GameDetail extends GameSummary {
  startFen: string;
  moves: string[];
}

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string };
