import type { PublicUser, TimeControl } from '@xq/core';
import { tcKey } from '@xq/core';

export interface Ticket {
  user: PublicUser;
  socketId: string;
  tc: TimeControl;
  /** 游客只与游客匹配，且不计等级分 */
  rated: boolean;
  since: number;
}

/** 允许的等级分差：起始 100，每等 5 秒放宽 50，最多 800 */
export function ratingWindow(waitMs: number) {
  return Math.min(800, 100 + Math.floor(waitMs / 5000) * 50);
}

export class Matchmaker {
  private queue: Ticket[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private onMatch: (a: Ticket, b: Ticket) => void, intervalMs = 1000) {
    this.timer = setInterval(() => this.sweep(), intervalMs);
    this.timer.unref?.();
  }

  get size() {
    return this.queue.length;
  }

  has(userId: string) {
    return this.queue.some((t) => t.user.id === userId);
  }

  enqueue(t: Ticket) {
    this.remove(t.user.id);
    this.queue.push(t);
    this.sweep();
  }

  remove(userId: string) {
    this.queue = this.queue.filter((t) => t.user.id !== userId);
  }

  removeSocket(socketId: string) {
    this.queue = this.queue.filter((t) => t.socketId !== socketId);
  }

  sweep(now = Date.now()) {
    const used = new Set<Ticket>();
    // 等得最久的先配
    const sorted = [...this.queue].sort((a, b) => a.since - b.since);
    for (const a of sorted) {
      if (used.has(a)) continue;
      let best: Ticket | null = null;
      let bestDiff = Infinity;
      for (const b of sorted) {
        if (b === a || used.has(b) || b.user.id === a.user.id) continue;
        if (b.rated !== a.rated || tcKey(b.tc) !== tcKey(a.tc)) continue;
        const diff = Math.abs(a.user.rating - b.user.rating);
        const win = Math.min(ratingWindow(now - a.since), ratingWindow(now - b.since));
        if (diff <= win && diff < bestDiff) {
          best = b;
          bestDiff = diff;
        }
      }
      if (best) {
        used.add(a);
        used.add(best);
      }
      if (best) this.onMatch(a, best);
    }
    if (used.size) this.queue = this.queue.filter((t) => !used.has(t));
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}
