import {
  Color, Game, GameResult, MOVE_TIME_LIMIT_MS, PendingRequest, PublicUser, RoomState, RoomStatus, TimeControl, opposite,
} from '@xq/core';
import { ROOM_CHAT_HISTORY_LIMIT, type RoomChatMessage } from '@xq/core';

export interface Seat {
  user: PublicUser;
  sockets: Set<string>;
  disconnectDeadline: number | null;
  undosLeft: number;
}

export interface RoomHooks {
  /** 状态变化，广播给房间内所有人 */
  update(room: Room): void;
  /** 终局：保存棋谱、更新等级分；返回棋谱 id 与等级分变化 */
  finish(room: Room): Promise<{ gameId: string | null; delta: { r: number; b: number } | null }>;
}

export const DISCONNECT_GRACE_MS = 60_000;
export const UNDO_LIMIT = 3;

export class Room {
  status: RoomStatus = 'waiting';
  readonly game = new Game();
  seats: { r: Seat | null; b: Seat | null } = { r: null, b: null };
  spectators = new Set<string>();
  clocks: { r: number; b: number };
  running: Color | null = null;
  turnStartedAt: number | null = null;
  pending: PendingRequest | null = null;
  rematchFrom: Color | null = null;
  rematchRoomId: string | null = null;
  ratingDelta: { r: number; b: number } | null = null;
  gameId: string | null = null;
  readonly createdAt = Date.now();
  finishedAt: number | null = null;
  private lastTick = 0;
  readonly chat: RoomChatMessage[] = [];
  private chatSequence = 0;
  private clockTimer: ReturnType<typeof setTimeout> | null = null;
  private dcTimers: { r: ReturnType<typeof setTimeout> | null; b: ReturnType<typeof setTimeout> | null } = { r: null, b: null };

  constructor(
    readonly id: string,
    readonly tc: TimeControl,
    readonly rated: boolean,
    private hooks: RoomHooks,
    /** 匹配房间：只有指定用户能入座，颜色固定 */
    readonly reserved: { r: string; b: string } | null = null,
    private graceMs = DISCONNECT_GRACE_MS,
  ) {
    this.clocks = { r: tc.base * 60_000, b: tc.base * 60_000 };
  }

  colorOf(userId: string): Color | null {
    if (this.seats.r?.user.id === userId) return 'r';
    if (this.seats.b?.user.id === userId) return 'b';
    return null;
  }

  hasSocket(socketId: string) {
    return this.spectators.has(socketId) || !!this.seats.r?.sockets.has(socketId) || !!this.seats.b?.sockets.has(socketId);
  }

  addChatMessage(socketId: string, userId: string, text: string): RoomChatMessage {
    const color = this.colorOf(userId);
    const seat = color && this.seats[color];
    if (!color || !seat || !seat.sockets.has(socketId)) throw new Error('只有入座玩家可以发送消息');
    const message = { id: ++this.chatSequence, color, name: seat.user.name, text };
    this.chat.push(message);
    if (this.chat.length > ROOM_CHAT_HISTORY_LIMIT) this.chat.shift();
    return message;
  }

  /** 入座或观战；返回座位颜色，观战返回 null */
  join(user: PublicUser, socketId: string): Color | null {
    const existing = this.colorOf(user.id);
    if (existing) {
      const seat = this.seats[existing]!;
      seat.sockets.add(socketId);
      seat.user = { ...user };
      if (seat.disconnectDeadline !== null) {
        seat.disconnectDeadline = null;
        this.clearDc(existing);
      }
      this.spectators.delete(socketId);
      this.emit();
      return existing;
    }
    if (this.status === 'waiting') {
      let color: Color | null = null;
      if (this.reserved) {
        color = this.reserved.r === user.id ? 'r' : this.reserved.b === user.id ? 'b' : null;
      } else {
        const free = (['r', 'b'] as Color[]).filter((c) => !this.seats[c]);
        color = free.length ? free[Math.floor(Math.random() * free.length)] : null;
      }
      if (color && !this.seats[color]) {
        this.seats[color] = { user: { ...user }, sockets: new Set([socketId]), disconnectDeadline: null, undosLeft: UNDO_LIMIT };
        if (this.seats.r && this.seats.b) this.start();
        else this.emit();
        return color;
      }
    }
    this.spectators.add(socketId);
    this.emit();
    return null;
  }

  /** 某个连接离开（断线或主动离开房间） */
  leave(socketId: string) {
    let changed = this.spectators.delete(socketId);
    for (const c of ['r', 'b'] as Color[]) {
      const seat = this.seats[c];
      if (!seat || !seat.sockets.delete(socketId)) continue;
      changed = true;
      if (seat.sockets.size > 0) continue;
      if (this.status === 'finished') this.rematchFrom = null;
      if (this.status === 'waiting') this.seats[c] = null;
      else if (this.status === 'playing') {
        seat.disconnectDeadline = Date.now() + this.graceMs;
        this.clearDc(c);
        this.dcTimers[c] = setTimeout(() => {
          if (this.status === 'playing' && this.seats[c]?.disconnectDeadline !== null) {
            this.finish({ winner: opposite(c), reason: 'abandon' });
          }
        }, this.graceMs);
      }
    }
    if (changed) this.emit();
  }

  /** 房间里是否还有任何在线连接 */
  get empty() {
    return this.spectators.size === 0 && !this.seats.r?.sockets.size && !this.seats.b?.sockets.size;
  }

  private start() {
    this.status = 'playing';
    this.running = 'r';
    this.lastTick = Date.now();
    this.turnStartedAt = this.lastTick;
    this.scheduleClock();
    this.emit();
  }

  private tick() {
    const now = Date.now();
    if (this.running) this.clocks[this.running] = Math.max(0, this.clocks[this.running] - (now - this.lastTick));
    this.lastTick = now;
  }

  private scheduleClock() {
    if (this.clockTimer) clearTimeout(this.clockTimer);
    this.clockTimer = null;
    if (!this.running || this.status !== 'playing') return;
    const side = this.running;
    const stepRemaining = MOVE_TIME_LIMIT_MS - (Date.now() - (this.turnStartedAt ?? Date.now()));
    this.clockTimer = setTimeout(() => {
      this.tick();
      if (this.status === 'playing' && this.running === side &&
          (this.clocks[side] <= 0 || Date.now() - (this.turnStartedAt ?? Date.now()) >= MOVE_TIME_LIMIT_MS)) {
        this.finish({ winner: opposite(side), reason: 'timeout' });
      } else this.scheduleClock();
    }, Math.max(0, Math.min(this.clocks[side], stepRemaining)) + 20);
  }

  private clearDc(c: Color) {
    const t = this.dcTimers[c];
    if (t) clearTimeout(t);
    this.dcTimers[c] = null;
  }

  /** 返回错误信息；成功返回 null */
  move(userId: string, uci: string): string | null {
    if (this.status !== 'playing') return '对局未在进行';
    const color = this.colorOf(userId);
    if (!color) return '你不是对局者';
    if (color !== this.game.turn) return '还没轮到你';
    this.tick();
    if (this.clocks[color] <= 0 || Date.now() - (this.turnStartedAt ?? Date.now()) >= MOVE_TIME_LIMIT_MS) {
      this.finish({ winner: opposite(color), reason: 'timeout' });
      return '已超时';
    }
    const rec = this.game.move(uci);
    if (!rec) return '非法着法';
    this.clocks[color] += this.tc.inc * 1000;
    this.pending = null;
    if (this.game.result) {
      this.finish(this.game.result);
      return null;
    }
    this.running = this.game.turn;
    this.turnStartedAt = Date.now();
    this.scheduleClock();
    this.emit();
    return null;
  }

  request(userId: string, kind: 'undo' | 'draw'): string | null {
    if (this.status !== 'playing') return '对局未在进行';
    const color = this.colorOf(userId);
    if (!color) return '你不是对局者';
    if (this.pending) return '已有待处理的请求';
    if (kind === 'undo') {
      if (!this.game.history.some((h) => h.color === color)) return '你还没有走棋';
      if (this.seats[color]!.undosLeft <= 0) return `每局最多悔棋 ${UNDO_LIMIT} 次`;
    } else if (this.game.history.length < 10) {
      return '开局 5 回合内不能求和';
    }
    this.pending = { kind, from: color };
    this.emit();
    return null;
  }

  respond(userId: string, accept: boolean): string | null {
    const color = this.colorOf(userId);
    if (!color || !this.pending || this.status !== 'playing') return '没有待处理的请求';
    if (this.pending.from === color) {
      // 请求方撤回
      if (!accept) {
        this.pending = null;
        this.emit();
        return null;
      }
      return '不能同意自己的请求';
    }
    const req = this.pending;
    this.pending = null;
    if (accept && req.kind === 'draw') {
      this.finish({ winner: null, reason: 'draw_agreed' });
      return null;
    }
    if (accept && req.kind === 'undo') {
      this.tick();
      // 请求方刚走完（轮到对方）退 1 步，否则对方也已走，退 2 步
      const n = this.game.turn === req.from ? 2 : 1;
      for (let i = 0; i < n; i++) this.game.undo();
      this.seats[req.from]!.undosLeft--;
      this.running = this.game.turn;
      this.turnStartedAt = Date.now();
      this.scheduleClock();
    }
    this.emit();
    return null;
  }

  resign(userId: string): string | null {
    if (this.status !== 'playing') return '对局未在进行';
    const color = this.colorOf(userId);
    if (!color) return '你不是对局者';
    this.finish({ winner: opposite(color), reason: 'resign' });
    return null;
  }

  finish(result: GameResult) {
    if (this.status === 'finished') return;
    this.tick();
    this.running = null;
    this.turnStartedAt = null;
    this.game.finish(result);
    this.status = 'finished';
    this.finishedAt = Date.now();
    this.pending = null;
    if (this.clockTimer) clearTimeout(this.clockTimer);
    this.clockTimer = null;
    this.clearDc('r');
    this.clearDc('b');
    this.emit();
    this.hooks
      .finish(this)
      .then(({ gameId, delta }) => {
        this.gameId = gameId;
        this.ratingDelta = delta;
        this.emit();
      })
      .catch((e) => console.error('保存对局失败', e));
  }

  /** 关闭房间时清理定时器 */
  dispose() {
    if (this.clockTimer) clearTimeout(this.clockTimer);
    this.clearDc('r');
    this.clearDc('b');
  }

  updateRematch(from: Color | null, roomId: string | null = null) {
    this.rematchFrom = from;
    this.rematchRoomId = roomId;
    this.emit();
  }

  state(): RoomState {
    const now = Date.now();
    const clocks = { ...this.clocks };
    if (this.running) clocks[this.running] = Math.max(0, clocks[this.running] - (now - this.lastTick));
    const seat = (c: Color) => {
      const s = this.seats[c];
      return s ? { ...s.user, online: s.sockets.size > 0, disconnectDeadline: s.disconnectDeadline } : null;
    };
    return {
      id: this.id,
      status: this.status,
      tc: this.tc,
      startFen: this.game.startFen,
      // 只要有游客入座就不计分（与终局结算的判断一致）
      rated: this.rated && !this.seats.r?.user.guest && !this.seats.b?.user.guest,
      moves: this.game.moves(),
      players: { r: seat('r'), b: seat('b') },
      clocks,
      running: this.running,
      turnStartedAt: this.turnStartedAt,
      serverNow: now,
      pending: this.pending,
      rematchFrom: this.rematchFrom,
      rematchRoomId: this.rematchRoomId,
      result: this.game.result,
      ratingDelta: this.ratingDelta,
      spectators: this.spectators.size,
      gameId: this.gameId,
    };
  }

  private emit() {
    this.hooks.update(this);
  }
}
