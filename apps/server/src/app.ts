import Fastify, { type FastifyRequest } from 'fastify';
import type { Selectable } from 'kysely';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  Color, GameDetail, GameSummary, PublicUser, ROOM_CHAT_MAX_LENGTH, TIME_CONTROLS, TimeControl, opposite, resultToPgn, tcKey,
} from '@xq/core';
import {
  Auth,
  EMAIL_CODE_COOLDOWN_MS,
  EMAIL_CODE_TTL_MS,
  HttpError,
  TokenClaims,
  codeSchema,
  emailSchema,
  guestUser,
  nameSchema,
  newId,
  passwordSchema,
  registerSchema,
  toProfile,
  toSelfProfile,
} from './auth';
import type { Database, GamesTable } from './db';
import { eloDelta } from './elo';
import { MailerNotConfiguredError, createSmtpMailer, type Mailer } from './mailer';
import { Matchmaker, Ticket } from './matchmaker';
import { DISCONNECT_GRACE_MS, Room, RoomHooks } from './room';

export interface AppOptions {
  db: Database;
  jwtSecret: string;
  corsOrigin?: string[] | boolean;
  graceMs?: number;
  logger?: boolean;
  mailer?: Mailer;
  emailCodeCooldownMs?: number;
}

const tcSchema = z
  .object({ base: z.number().int(), inc: z.number().int() })
  .refine((tc) => TIME_CONTROLS.some((t) => tcKey(t.tc) === tcKey(tc)), '不支持的时限');
const roomIdSchema = z.string().regex(/^\d{6}$/, '房间号为 6 位数字');

function rowToSummary(g: Selectable<GamesTable>): GameSummary {
  return {
    id: g.id,
    red: { id: g.red_id, name: g.red_name, rating: Number(g.red_rating), guest: g.red_id.startsWith('g_') },
    black: { id: g.black_id, name: g.black_name, rating: Number(g.black_rating), guest: g.black_id.startsWith('g_') },
    result: g.result,
    reason: g.reason,
    rated: !!Number(g.rated),
    tc: g.tc,
    moveCount: Number(g.move_count),
    createdAt: Number(g.created_at),
  };
}

export async function createApp(opts: AppOptions) {
  const { db } = opts;
  const auth = new Auth(db, opts.jwtSecret, opts.emailCodeCooldownMs ?? EMAIL_CODE_COOLDOWN_MS);
  const mailer = opts.mailer ?? createSmtpMailer(null);
  const graceMs = opts.graceMs ?? DISCONNECT_GRACE_MS;
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true });
  await app.register(cors, { origin: opts.corsOrigin ?? true });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues[0]?.message ?? '参数错误' });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.status(status).send({ error: status === 429 ? '请求过于频繁，请稍后再试' : (err as Error).message });
  });

  const claimsOf = (req: FastifyRequest) => {
    const h = req.headers.authorization;
    return auth.verifyToken(h?.startsWith('Bearer ') ? h.slice(7) : null);
  };

  /** 读取当前用户的公开信息（等级分取数据库最新值） */
  async function publicUser(c: TokenClaims): Promise<PublicUser | null> {
    if (c.guest) return guestUser(c);
    const u = await db.selectFrom('users').selectAll().where('id', '=', c.sub).executeTakeFirst();
    return u ? { id: u.id, name: u.name, rating: Number(u.rating), guest: false } : null;
  }

  // ---------- REST ----------
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/api/health', async () => ({ ok: true }));

  async function sendVerificationMail(to: string, subject: string, text: string, codeId: string) {
    if (!mailer.configured) {
      await auth.deleteEmailCode(codeId);
      throw new HttpError(503, new MailerNotConfiguredError().message);
    }
    try {
      await mailer.send({ to, subject, text });
    } catch (err) {
      await auth.deleteEmailCode(codeId);
      if (err instanceof MailerNotConfiguredError) throw new HttpError(503, err.message);
      app.log.error(err, '发送验证码邮件失败');
      throw new HttpError(502, '验证码邮件发送失败，请稍后重试');
    }
  }

  app.post('/api/auth/register/code', authLimit, async (req) => {
    if (!mailer.configured) throw new HttpError(503, new MailerNotConfiguredError().message);
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    const lower = email.toLowerCase();
    const exists = await db.selectFrom('users').select('id').where('email_lower', '=', lower).executeTakeFirst();
    if (exists) throw new HttpError(409, '该邮箱已注册账号');
    const { id, code } = await auth.createEmailCode({ userId: null, email, purpose: 'register' });
    await sendVerificationMail(
      email,
      '文哥象棋 - 注册验证码',
      `你好：\n\n你正在注册文哥象棋账号，验证码为：${code}\n\n验证码 10 分钟内有效，如非本人操作请忽略此邮件。`,
      id,
    );
    return { ok: true, expiresInSeconds: Math.round(EMAIL_CODE_TTL_MS / 1000) };
  });

  app.post('/api/auth/register', authLimit, async (req) => {
    const { email, code, name, password } = registerSchema.parse(req.body);
    const u = await auth.register(name, password, email, code);
    return { token: auth.sign({ sub: u.id, name: u.name, guest: false }), user: toSelfProfile(u) };
  });

  app.post('/api/auth/login', authLimit, async (req) => {
    const { name, password } = z.object({ name: z.string().trim().min(1).max(128), password: z.string().min(1).max(128) }).parse(req.body);
    const u = await auth.login(name, password);
    return { token: auth.sign({ sub: u.id, name: u.name, guest: false }), user: toSelfProfile(u) };
  });

  app.post('/api/auth/guest', authLimit, async () => {
    const c = auth.guest();
    return { token: auth.sign(c), user: guestUser(c) };
  });

  app.get('/api/me', async (req) => {
    const c = claimsOf(req);
    if (!c) throw new HttpError(401, '未登录');
    if (c.guest) return { user: guestUser(c) };
    const u = await db.selectFrom('users').selectAll().where('id', '=', c.sub).executeTakeFirst();
    if (!u) throw new HttpError(401, '账号不存在');
    return { user: toSelfProfile(u) };
  });

  app.put('/api/me/avatar', async (req) => {
    const c = claimsOf(req);
    if (!c || c.guest) throw new HttpError(401, '请先登录账号');
    const { avatar } = z.object({ avatar: z.string().max(140_000).nullable() }).parse(req.body);
    if (avatar !== null) {
      const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(avatar);
      if (!match) throw new HttpError(400, '头像格式无效');
      const bytes = Buffer.from(match[2], 'base64');
      if (bytes.length > 96_000 || bytes.length < 50) throw new HttpError(400, '头像大小无效');
      const valid = match[1] === 'jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
        : match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
      if (!valid) throw new HttpError(400, '头像格式无效');
    }
    const updated = await db.updateTable('users').set({ avatar }).where('id', '=', c.sub).executeTakeFirst();
    if (!Number(updated.numUpdatedRows)) throw new HttpError(401, '账号不存在');
    const user = await db.selectFrom('users').selectAll().where('id', '=', c.sub).executeTakeFirstOrThrow();
    return { user: toSelfProfile(user) };
  });

  app.put('/api/me/name', authLimit, async (req) => {
    const c = claimsOf(req);
    if (!c || c.guest) throw new HttpError(401, '请先登录账号');
    const { name } = z.object({ name: nameSchema }).parse(req.body);
    const user = await auth.changeName(c.sub, name);
    for (const room of rooms.values()) {
      const color = room.colorOf(user.id);
      if (color && room.seats[color]) {
        room.seats[color]!.user.name = user.name;
        hooks.update(room);
      }
    }
    return { token: auth.sign({ sub: user.id, name: user.name, guest: false }), user: toSelfProfile(user) };
  });

  app.put('/api/me/password', authLimit, async (req) => {
    const c = claimsOf(req);
    if (!c || c.guest) throw new HttpError(401, '请先登录账号');
    const { currentPassword, newPassword } = z
      .object({
        currentPassword: z.string().min(1, '请输入当前密码').max(128),
        newPassword: passwordSchema,
      })
      .parse(req.body);
    await auth.changePassword(c.sub, currentPassword, newPassword);
    return { ok: true };
  });

  app.post('/api/me/email/code', authLimit, async (req) => {
    const c = claimsOf(req);
    if (!c || c.guest) throw new HttpError(401, '请先登录账号');
    if (!mailer.configured) throw new HttpError(503, new MailerNotConfiguredError().message);
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    const current = await db.selectFrom('users').selectAll().where('id', '=', c.sub).executeTakeFirst();
    if (!current) throw new HttpError(401, '账号不存在');
    const lower = email.toLowerCase();
    if (current.email_lower === lower) throw new HttpError(400, '该邮箱已是当前绑定邮箱');
    const conflict = await db
      .selectFrom('users')
      .select('id')
      .where('email_lower', '=', lower)
      .where('id', '!=', c.sub)
      .executeTakeFirst();
    if (conflict) throw new HttpError(409, '该邮箱已被其他账号绑定');
    const { id, code } = await auth.createEmailCode({ userId: c.sub, email, purpose: 'bind_email' });
    await sendVerificationMail(
      email,
      '文哥象棋 - 邮箱绑定验证码',
      `你好 ${current.name}：\n\n你正在为文哥象棋账号绑定邮箱，验证码为：${code}\n\n验证码 10 分钟内有效，如非本人操作请忽略此邮件。`,
      id,
    );
    return { ok: true, expiresInSeconds: Math.round(EMAIL_CODE_TTL_MS / 1000) };
  });

  app.put('/api/me/email', authLimit, async (req) => {
    const c = claimsOf(req);
    if (!c || c.guest) throw new HttpError(401, '请先登录账号');
    const { email, code } = z.object({ email: emailSchema, code: codeSchema }).parse(req.body);
    const user = await auth.bindEmail(c.sub, email, code);
    return { user: toSelfProfile(user) };
  });

  app.post('/api/auth/password/code', authLimit, async (req) => {
    if (!mailer.configured) throw new HttpError(503, new MailerNotConfiguredError().message);
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    const lower = email.toLowerCase();
    const user = await db.selectFrom('users').selectAll().where('email_lower', '=', lower).executeTakeFirst();
    if (!user) throw new HttpError(404, '该邮箱未绑定账号');
    const { id, code } = await auth.createEmailCode({ userId: user.id, email, purpose: 'reset_password' });
    await sendVerificationMail(
      email,
      '文哥象棋 - 找回密码验证码',
      `你好 ${user.name}：\n\n你正在重置文哥象棋账号密码，验证码为：${code}\n\n验证码 10 分钟内有效，如非本人操作请忽略此邮件。`,
      id,
    );
    return { ok: true, expiresInSeconds: Math.round(EMAIL_CODE_TTL_MS / 1000) };
  });

  app.post('/api/auth/password/reset', authLimit, async (req) => {
    const { email, code, newPassword } = z
      .object({ email: emailSchema, code: codeSchema, newPassword: passwordSchema })
      .parse(req.body);
    const user = await auth.resetPasswordByEmail(email, code, newPassword);
    return { ok: true, name: user.name };
  });

  app.get<{ Params: { id: string } }>('/api/users/:id', async (req) => {
    const u = await db.selectFrom('users').selectAll().where('id', '=', req.params.id).executeTakeFirst();
    if (!u) throw new HttpError(404, '用户不存在');
    return { user: toProfile(u) };
  });

  app.get<{ Params: { id: string }; Querystring: { before?: string } }>('/api/users/:id/games', async (req) => {
    const id = req.params.id;
    let q = db
      .selectFrom('games')
      .selectAll()
      .where((eb) => eb.or([eb('red_id', '=', id), eb('black_id', '=', id)]))
      .orderBy('seq', 'desc')
      .limit(30);
    const before = Number(req.query.before);
    if (before) q = q.where('seq', '<', before);
    const rows = await q.execute();
    return { games: rows.map(rowToSummary), next: rows.length === 30 ? rows[rows.length - 1].seq : null };
  });

  app.get<{ Params: { id: string } }>('/api/games/:id', async (req) => {
    const g = await db.selectFrom('games').selectAll().where('id', '=', req.params.id).executeTakeFirst();
    if (!g) throw new HttpError(404, '棋谱不存在');
    const detail: GameDetail = { ...rowToSummary(g), startFen: g.start_fen, moves: g.moves ? g.moves.split(' ') : [] };
    return { game: detail };
  });

  app.get('/api/leaderboard', async () => {
    const rows = await db
      .selectFrom('users')
      .selectAll()
      .where('games', '>', 0)
      .orderBy('rating', 'desc')
      .limit(50)
      .execute();
    return { users: rows.map(toProfile) };
  });

  // ---------- 实时对局 ----------
  const io = new Server(app.server, {
    cors: { origin: opts.corsOrigin ?? true },
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });
  const rooms = new Map<string, Room>();
  const channel = (id: string) => `room:${id}`;

  const hooks: RoomHooks = {
    update(room) {
      io.to(channel(room.id)).emit('room:state', room.state());
    },
    async finish(room) {
      const r = room.seats.r?.user;
      const b = room.seats.b?.user;
      const game = room.game;
      if (!r || !b || game.history.length < 2) return { gameId: null, delta: null };
      const result = resultToPgn(game.result);
      const score = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
      const rated = room.rated && !r.guest && !b.guest;
      const id = newId();
      let delta: { r: number; b: number } | null = null;
      await db.transaction().execute(async (trx) => {
        let rr = r.rating;
        let br = b.rating;
        if (rated) {
          const ur = await trx.selectFrom('users').select(['rating', 'games']).where('id', '=', r.id).executeTakeFirstOrThrow();
          const ub = await trx.selectFrom('users').select(['rating', 'games']).where('id', '=', b.id).executeTakeFirstOrThrow();
          rr = Number(ur.rating);
          br = Number(ub.rating);
          delta = eloDelta({ rating: rr, games: Number(ur.games) }, { rating: br, games: Number(ub.games) }, score);
          for (const [uid, d, s] of [
            [r.id, delta.r, score],
            [b.id, delta.b, 1 - score],
          ] as const) {
            await trx
              .updateTable('users')
              .set((eb) => ({
                rating: eb('rating', '+', d),
                games: eb('games', '+', 1),
                wins: eb('wins', '+', s === 1 ? 1 : 0),
                losses: eb('losses', '+', s === 0 ? 1 : 0),
                draws: eb('draws', '+', s === 0.5 ? 1 : 0),
              }))
              .where('id', '=', uid)
              .execute();
          }
        }
        await trx
          .insertInto('games')
          .values({
            id,
            red_id: r.id,
            black_id: b.id,
            red_name: r.name,
            black_name: b.name,
            red_rating: rr,
            black_rating: br,
            red_delta: delta?.r ?? 0,
            black_delta: delta?.b ?? 0,
            result,
            reason: game.result?.reason ?? 'abandon',
            rated: rated ? 1 : 0,
            tc: tcKey(room.tc),
            start_fen: game.startFen,
            moves: game.moves().join(' '),
            move_count: game.history.length,
            created_at: Date.now(),
          })
          .execute();
      });
      return { gameId: id, delta };
    },
  };

  function newRoomId() {
    for (;;) {
      const id = String(Math.floor(100000 + Math.random() * 900000));
      if (!rooms.has(id)) return id;
    }
  }

  function createRoom(tc: TimeControl, rated: boolean, reserved: { r: string; b: string } | null = null) {
    const room = new Room(newRoomId(), tc, rated, hooks, reserved, graceMs);
    rooms.set(room.id, room);
    return room;
  }

  // 定期清理：无人房间、结束超过 10 分钟的房间
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms) {
      const stale =
        (room.status === 'finished' && (room.empty || now - (room.finishedAt ?? now) > 10 * 60_000)) ||
        (room.status === 'waiting' && room.empty && now - room.createdAt > 60_000);
      if (stale) {
        room.dispose();
        rooms.delete(id);
      }
    }
  }, 15_000);
  sweeper.unref();

  const matchmaker = new Matchmaker((a: Ticket, b: Ticket) => {
    // 等级分低的一方执红（先手），相同时随机
    const [red, black] = a.user.rating < b.user.rating || (a.user.rating === b.user.rating && Math.random() < 0.5) ? [a, b] : [b, a];
    const room = createRoom(a.tc, a.rated, { r: red.user.id, b: black.user.id });
    io.to(red.socketId).emit('match:found', { roomId: room.id, color: 'r' as Color });
    io.to(black.socketId).emit('match:found', { roomId: room.id, color: 'b' as Color });
  });

  io.use((socket, next) => {
    const claims = auth.verifyToken(socket.handshake.auth?.token as string | undefined);
    if (!claims) return next(new Error('unauthorized'));
    socket.data.claims = claims;
    next();
  });

  io.on('connection', (socket: Socket) => {
    const claims = socket.data.claims as TokenClaims;
    // 简单的事件限流：每秒最多 20 个事件
    let tokens = 20;
    const refill = setInterval(() => (tokens = 20), 1000);
    const handle = <T>(event: string, schema: z.ZodType<T>, fn: (data: T) => Promise<object | void> | object | void) => {
      socket.on(event, async (raw: unknown, ack?: (r: unknown) => void) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        if (--tokens < 0) return reply({ ok: false, error: '操作过于频繁' });
        try {
          const data = schema.parse(raw ?? {});
          const res = await fn(data);
          reply({ ok: true, ...(res ?? {}) });
        } catch (e) {
          const msg = e instanceof z.ZodError ? (e.issues[0]?.message ?? '参数错误') : e instanceof Error ? e.message : String(e);
          reply({ ok: false, error: msg });
        }
      });
    };
    const roomOf = (id: string) => {
      const room = rooms.get(id);
      if (!room) throw new Error('房间不存在或已关闭');
      return room;
    };
    const check = (err: string | null) => {
      if (err) throw new Error(err);
    };

    handle('room:create', z.object({ tc: tcSchema }), async ({ tc }) => {
      const me = await publicUser(claims);
      if (!me) throw new Error('账号不存在');
      // 游客创建的房间不计分；正式账号之间的好友对局计分
      const room = createRoom(tc, !me.guest);
      return { roomId: room.id };
    });

    handle('room:join', z.object({ roomId: roomIdSchema }), async ({ roomId }) => {
      const room = roomOf(roomId);
      const me = await publicUser(claims);
      if (!me) throw new Error('账号不存在');
      socket.join(channel(roomId));
      const color = room.join(me, socket.id);
      socket.emit('room:chat:history', { roomId, messages: room.chat });
      return { color, state: room.state() };
    });

    handle('room:leave', z.object({ roomId: roomIdSchema }), ({ roomId }) => {
      const room = rooms.get(roomId);
      socket.leave(channel(roomId));
      room?.leave(socket.id);
    });

    handle('room:chat', z.object({ roomId: roomIdSchema, text: z.string().trim().min(1).max(ROOM_CHAT_MAX_LENGTH) }), ({ roomId, text }) => {
      const room = roomOf(roomId);
      const message = room.addChatMessage(socket.id, claims.sub, text);
      io.to(channel(roomId)).emit('room:chat', { roomId, message });
      return { message };
    });

    handle('move', z.object({ roomId: roomIdSchema, uci: z.string().regex(/^[a-i][0-9][a-i][0-9]$/) }), ({ roomId, uci }) =>
      check(roomOf(roomId).move(claims.sub, uci)),
    );
    handle('request', z.object({ roomId: roomIdSchema, kind: z.enum(['undo', 'draw']) }), ({ roomId, kind }) =>
      check(roomOf(roomId).request(claims.sub, kind)),
    );
    handle('respond', z.object({ roomId: roomIdSchema, accept: z.boolean() }), ({ roomId, accept }) =>
      check(roomOf(roomId).respond(claims.sub, accept)),
    );
    handle('resign', z.object({ roomId: roomIdSchema }), ({ roomId }) => check(roomOf(roomId).resign(claims.sub)));

    function rematchSeat(room: Room) {
      const color = room.colorOf(claims.sub);
      if (room.status !== 'finished' || !color || !room.seats[color]?.sockets.has(socket.id)) {
        throw new Error('只有已结束对局的双方才能再战');
      }
      if (room.rematchRoomId) throw new Error('再战已开始');
      return color;
    }

    handle('room:rematch', z.object({ roomId: roomIdSchema }), ({ roomId }) => {
      const room = roomOf(roomId);
      const color = rematchSeat(room);
      if (!room.seats[opposite(color)]?.sockets.size) throw new Error('对手已离开房间');
      if (!room.rematchFrom) room.updateRematch(color);
    });

    handle('room:rematch:respond', z.object({ roomId: roomIdSchema, accept: z.boolean() }), ({ roomId, accept }) => {
      const room = roomOf(roomId);
      const color = rematchSeat(room);
      const inviter = room.rematchFrom;
      if (!inviter || inviter === color) throw new Error('没有可回应的再战邀请');
      if (!accept) {
        room.updateRematch(null);
        for (const id of room.seats[inviter]?.sockets ?? []) {
          io.to(id).emit('room:rematch:declined', { roomId });
        }
        return;
      }
      const red = room.seats.r!;
      const black = room.seats.b!;
      if (!red.sockets.size || !black.sockets.size) throw new Error('对手已离开房间');
      for (const other of rooms.values()) {
        if (other.status === 'playing' && (other.colorOf(red.user.id) || other.colorOf(black.user.id))) {
          throw new Error('有玩家正在进行另一局对战');
        }
      }
      const next = createRoom(room.tc, room.rated, { r: black.user.id, b: red.user.id });
      matchmaker.remove(red.user.id);
      matchmaker.remove(black.user.id);
      room.updateRematch(null, next.id);
    });

    handle('match:join', z.object({ tc: tcSchema }), async ({ tc }) => {
      const me = await publicUser(claims);
      if (!me) throw new Error('账号不存在');
      for (const room of rooms.values()) {
        if (room.status === 'playing' && room.colorOf(me.id)) throw new Error('你还有未结束的对局');
      }
      matchmaker.enqueue({ user: me, socketId: socket.id, tc, rated: !me.guest, since: Date.now() });
    });
    handle('match:cancel', z.object({}), () => matchmaker.remove(claims.sub));

    /** 查询自己正在进行的对局（用于断线重连） */
    handle('me:active', z.object({}), () => {
      for (const room of rooms.values()) {
        if (room.status === 'playing' && room.colorOf(claims.sub)) return { roomId: room.id };
      }
      return { roomId: null };
    });

    socket.on('disconnect', () => {
      clearInterval(refill);
      matchmaker.removeSocket(socket.id);
      for (const room of rooms.values()) if (room.hasSocket(socket.id)) room.leave(socket.id);
    });
  });

  return {
    app,
    io,
    rooms,
    matchmaker,
    async close() {
      clearInterval(sweeper);
      matchmaker.stop();
      for (const r of rooms.values()) r.dispose();
      io.close();
      await app.close();
    },
  };
}
