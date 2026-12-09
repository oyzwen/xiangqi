import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import type { RoomState } from '@xq/core';
import { createApp } from '../src/app';
import { createDb, migrate, type Database } from '../src/db';
import { eloDelta } from '../src/elo';
import type { MailMessage, Mailer } from '../src/mailer';
import { ratingWindow } from '../src/matchmaker';

type Srv = Awaited<ReturnType<typeof createApp>>;
let db: Database;
let srv: Srv;
let url: string;
const sockets: Socket[] = [];
const sentMails: MailMessage[] = [];
const mockMailer: Mailer = {
  configured: true,
  async send(msg) {
    sentMails.push(msg);
  },
};

beforeEach(async () => {
  sentMails.length = 0;
  db = createDb(':memory:');
  await migrate(db);
  srv = await createApp({ db, jwtSecret: 'test-secret', graceMs: 400, mailer: mockMailer, emailCodeCooldownMs: 200 });
  await srv.app.listen({ port: 0, host: '127.0.0.1' });
  url = `http://127.0.0.1:${(srv.app.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await srv.close();
  await db.destroy();
});

async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}
async function get(path: string, token?: string) {
  const res = await fetch(url + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: (await res.json()) as any };
}
async function put(path: string, body: unknown, token?: string) {
  const res = await fetch(url + path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

let testEmailSeq = 0;

async function sendRegisterCode(email: string) {
  const res = await post('/api/auth/register/code', { email });
  expect(res.status).toBe(200);
  const mail = sentMails[sentMails.length - 1];
  const code = mail?.text.match(/(\d{6})/)?.[1];
  expect(code).toMatch(/^\d{6}$/);
  return code!;
}

async function register(name: string, email = `u${++testEmailSeq}@example.com`) {
  const code = await sendRegisterCode(email);
  const r = await post('/api/auth/register', { email, code, name, password: 'secret123' });
  expect(r.status).toBe(200);
  return r.body as { token: string; user: { id: string; rating: number; email: string } };
}

function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioc(url, { auth: { token }, transports: ['websocket'], forceNew: true });
    sockets.push(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function emit<T = any>(s: Socket, ev: string, data: unknown = {}): Promise<T> {
  return new Promise((resolve) => s.emit(ev, data, resolve));
}

function nextState(s: Socket, pred: (st: RoomState) => boolean, timeout = 3000): Promise<RoomState> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      s.off('room:state', on);
      reject(new Error('等待房间状态超时'));
    }, timeout);
    const on = (st: RoomState) => {
      if (pred(st)) {
        clearTimeout(t);
        s.off('room:state', on);
        resolve(st);
      }
    };
    s.on('room:state', on);
  });
}

/** 建房、两人入座，返回按颜色区分的 socket */
async function setupRoom(tokA: string, tokB: string, tc = { base: 10, inc: 0 }) {
  const a = await connect(tokA);
  const b = await connect(tokB);
  const { roomId } = await emit(a, 'room:create', { tc });
  const ja = await emit(a, 'room:join', { roomId });
  const playing = nextState(a, (s) => s.status === 'playing');
  const jb = await emit(b, 'room:join', { roomId });
  await playing;
  const red = ja.color === 'r' ? a : b;
  const black = ja.color === 'r' ? b : a;
  expect(new Set([ja.color, jb.color])).toEqual(new Set(['r', 'b']));
  return { roomId, red, black };
}

// 黑方配合的 5 步速杀（由脚本搜索得到，core 已验证为将死）
const FOOLS_MATE = ['b2b4', 'a9a8', 'b4c4', 'f9e8', 'c4c9'];

describe('Elo 与匹配窗口', () => {
  it('等分对局胜者 +20 左右', () => {
    const d = eloDelta({ rating: 1500, games: 30 }, { rating: 1500, games: 30 }, 1);
    expect(d).toEqual({ r: 16, b: -16 });
    const n = eloDelta({ rating: 1500, games: 0 }, { rating: 1500, games: 0 }, 0.5);
    expect(n).toEqual({ r: 0, b: 0 });
  });
  it('窗口随等待时间放宽', () => {
    expect(ratingWindow(0)).toBe(100);
    expect(ratingWindow(20_000)).toBe(300);
    expect(ratingWindow(10 * 60_000)).toBe(800);
  });
});

describe('账号', () => {
  it('头像只能由本人更新，并在重新登录后保留', async () => {
    const owner = await register('头像用户');
    const other = await register('另一用户');
    const avatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/vysAAAAASUVORK5CYII=';
    expect((await get('/api/me', owner.token)).body.user.avatar).toBeNull();
    expect((await put('/api/me/avatar', { avatar })).status).toBe(401);
    expect((await put('/api/me/avatar', { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }, owner.token)).status).toBe(400);
    const updated = await put('/api/me/avatar', { avatar }, owner.token);
    expect(updated.status).toBe(200);
    expect(updated.body.user.avatar).toBe(avatar);
    expect((await get(`/api/users/${owner.user.id}`, other.token)).body.user.avatar).toBe(avatar);
    expect((await get('/api/me', other.token)).body.user.avatar).toBeNull();
    const login = await post('/api/auth/login', { name: '头像用户', password: 'secret123' });
    expect(login.body.user.avatar).toBe(avatar);
  });
  it('注册须验证邮箱，重复用户名与错误密码校验生效', async () => {
    const r = await register('张三', 'zhangsan@example.com');
    expect(r.user.rating).toBe(1500);
    expect(r.user.email).toBe('zhangsan@example.com');
    // 缺少邮箱或验证码不能注册
    expect((await post('/api/auth/register', { name: '李四', password: 'secret123' })).status).toBe(400);
    // 已注册邮箱不能再次获取注册验证码
    expect((await post('/api/auth/register/code', { email: 'ZhangSan@example.com' })).status).toBe(409);
    // 错误验证码不能注册
    const otherCode = await sendRegisterCode('dup@example.com');
    expect((await post('/api/auth/register', { email: 'dup@example.com', code: '000000', name: '李四', password: 'secret123' })).status).toBe(400);
    // 重复用户名返回 409
    expect((await post('/api/auth/register', { email: 'dup@example.com', code: otherCode, name: '张三', password: 'secret123' })).status).toBe(409);
    // 用户名太短返回 400
    expect((await post('/api/auth/register', { email: 'dup@example.com', code: otherCode, name: 'a', password: 'secret123' })).status).toBe(400);
    expect((await post('/api/auth/login', { name: '张三', password: 'wrong-pass' })).status).toBe(401);
    const ok = await post('/api/auth/login', { name: '张三', password: 'secret123' });
    expect(ok.status).toBe(200);
    const me = await get('/api/me', ok.body.token);
    expect(me.body.user.name).toBe('张三');
    expect(me.body.user.email).toBe('zhangsan@example.com');
  });
  it('无 token 不能连接 socket', async () => {
    await expect(connect('bad')).rejects.toThrow();
  });

  it('修改用户名与修改密码校验生效', async () => {
    const alice = await register('原名甲');
    await register('已占用名');

    expect((await put('/api/me/name', { name: '新名甲' })).status).toBe(401);
    expect((await put('/api/me/name', { name: 'a' }, alice.token)).status).toBe(400);
    expect((await put('/api/me/name', { name: '已占用名' }, alice.token)).status).toBe(409);

    const renamed = await put('/api/me/name', { name: '新名甲' }, alice.token);
    expect(renamed.status).toBe(200);
    expect(renamed.body.user.name).toBe('新名甲');
    expect(renamed.body.token).toBeTruthy();
    expect((await post('/api/auth/login', { name: '原名甲', password: 'secret123' })).status).toBe(401);
    expect((await post('/api/auth/login', { name: '新名甲', password: 'secret123' })).status).toBe(200);

    expect((await put('/api/me/password', { currentPassword: 'wrong', newPassword: 'newpassword1' }, renamed.body.token)).status).toBe(400);
    expect((await put('/api/me/password', { currentPassword: 'secret123', newPassword: 'secret123' }, renamed.body.token)).status).toBe(400);
    expect((await put('/api/me/password', { currentPassword: 'secret123', newPassword: '123' }, renamed.body.token)).status).toBe(400);

    const changed = await put('/api/me/password', { currentPassword: 'secret123', newPassword: 'newpassword1' }, renamed.body.token);
    expect(changed.status).toBe(200);
    expect((await post('/api/auth/login', { name: '新名甲', password: 'secret123' })).status).toBe(401);
    expect((await post('/api/auth/login', { name: '新名甲', password: 'newpassword1' })).status).toBe(200);
  });

  it('更换邮箱不泄露给他人，且可通过邮箱验证码找回密码', async () => {
    const owner = await register('邮箱棋手', 'init-owner@example.com');
    const other = await register('旁观棋手', 'init-other@example.com');
    const mailCountBefore = sentMails.length;

    // 发送更换邮箱验证码
    const sendBind = await post('/api/me/email/code', { email: 'Chess@Example.com' }, owner.token);
    expect(sendBind.status).toBe(200);
    expect(sentMails).toHaveLength(mailCountBefore + 1);
    const bindCode = sentMails[sentMails.length - 1].text.match(/(\d{6})/)?.[1];
    expect(bindCode).toMatch(/^\d{6}$/);

    // 冷却期内不能重复发送
    expect((await post('/api/me/email/code', { email: 'Chess@Example.com' }, owner.token)).status).toBe(429);

    // 错误验证码被拒
    expect((await put('/api/me/email', { email: 'Chess@Example.com', code: '000000' }, owner.token)).status).toBe(400);

    // 正确验证码完成更换
    const bound = await put('/api/me/email', { email: 'Chess@Example.com', code: bindCode }, owner.token);
    expect(bound.status).toBe(200);
    expect(bound.body.user.email).toBe('Chess@Example.com');

    // 验证码不可重复使用
    expect((await put('/api/me/email', { email: 'Chess@Example.com', code: bindCode }, owner.token)).status).toBe(400);

    // 他人不能绑定同一邮箱（大小写不敏感）
    expect((await post('/api/me/email/code', { email: 'chess@example.com' }, other.token)).status).toBe(409);

    // 隐私：本人接口返回邮箱，公开资料接口不返回邮箱
    expect((await get('/api/me', owner.token)).body.user.email).toBe('Chess@Example.com');
    expect((await get(`/api/users/${owner.user.id}`, other.token)).body.user.email).toBeUndefined();

    // 可用绑定邮箱登录
    expect((await post('/api/auth/login', { name: 'chess@example.com', password: 'secret123' })).status).toBe(200);

    // 找回密码：未绑定邮箱返回 404
    expect((await post('/api/auth/password/code', { email: 'nobody@example.com' })).status).toBe(404);

    // 发送找回密码验证码
    const sendReset = await post('/api/auth/password/code', { email: 'chess@example.com' });
    expect(sendReset.status).toBe(200);
    expect(sentMails).toHaveLength(mailCountBefore + 2);
    const resetCode = sentMails[sentMails.length - 1].text.match(/(\d{6})/)?.[1];
    expect(resetCode).toMatch(/^\d{6}$/);

    // 错误验证码被拒，正确验证码重置成功
    expect((await post('/api/auth/password/reset', { email: 'chess@example.com', code: '111111', newPassword: 'recovered999' })).status).toBe(400);
    const resetRes = await post('/api/auth/password/reset', { email: 'chess@example.com', code: resetCode, newPassword: 'recovered999' });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.name).toBe('邮箱棋手');

    // 重置后原密码失效，新密码生效，验证码不能复用
    expect((await post('/api/auth/login', { name: '邮箱棋手', password: 'secret123' })).status).toBe(401);
    expect((await post('/api/auth/login', { name: '邮箱棋手', password: 'recovered999' })).status).toBe(200);
    expect((await post('/api/auth/password/reset', { email: 'chess@example.com', code: resetCode, newPassword: 'another999' })).status).toBe(400);
  });

  it('未配置 SMTP 时发送验证码返回 503', async () => {
    const db2 = createDb(':memory:');
    await migrate(db2);
    const noSmtp = await createApp({ db: db2, jwtSecret: 'test-secret' });
    await noSmtp.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const base2 = `http://127.0.0.1:${(noSmtp.app.server.address() as AddressInfo).port}`;
      const res = await fetch(base2 + '/api/auth/password/code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'a@example.com' }),
      });
      expect(res.status).toBe(503);
    } finally {
      await noSmtp.close();
      await db2.destroy();
    }
  });
});

describe('房间对局', () => {
  it('终局再战须由原对手同意，连续再战轮流执红', async () => {
    const A = await register('再战甲方');
    const B = await register('再战乙方');
    const C = await register('再战观众');
    const tc = { base: 5, inc: 5 };
    const { roomId, red, black } = await setupRoom(A.token, B.token, tc);
    const spectator = await connect(C.token);
    await emit(spectator, 'room:join', { roomId });
    expect((await emit(red, 'room:rematch', { roomId })).ok).toBe(false);
    await emit(black, 'resign', { roomId });
    expect((await emit(spectator, 'room:rematch', { roomId })).ok).toBe(false);

    const invited = nextState(black, (s) => s.rematchFrom === 'r');
    expect((await emit(red, 'room:rematch', { roomId })).ok).toBe(true);
    await invited;
    expect((await emit(red, 'room:rematch:respond', { roomId, accept: true })).ok).toBe(false);
    expect((await emit(spectator, 'room:rematch:respond', { roomId, accept: true })).ok).toBe(false);
    const declined = nextState(red, (s) => !s.rematchFrom);
    expect((await emit(black, 'room:rematch:respond', { roomId, accept: false })).ok).toBe(true);
    expect((await declined).rematchRoomId).toBeNull();

    await emit(red, 'room:rematch', { roomId });
    const destinations = [red, black].map((socket) => nextState(socket, (s) => !!s.rematchRoomId));
    expect((await emit(black, 'room:rematch:respond', { roomId, accept: true })).ok).toBe(true);
    const [redState, blackState] = await Promise.all(destinations);
    const nextId = redState.rematchRoomId!;
    expect(nextId).not.toBe(roomId);
    expect(blackState.rematchRoomId).toBe(nextId);
    expect((await emit(spectator, 'room:join', { roomId: nextId })).color).toBeNull();
    expect((await emit(red, 'room:join', { roomId: nextId })).color).toBe('b');
    const joined = await emit(black, 'room:join', { roomId: nextId });
    expect(joined.color).toBe('r');
    expect(joined.state).toMatchObject({ status: 'playing', moves: [], running: 'r', tc, result: null });

    await emit(black, 'resign', { roomId: nextId });
    await emit(red, 'room:rematch', { roomId: nextId });
    const secondDestination = nextState(red, (s) => s.id === nextId && !!s.rematchRoomId);
    expect((await emit(black, 'room:rematch:respond', { roomId: nextId, accept: true })).ok).toBe(true);
    const thirdId = (await secondDestination).rematchRoomId!;
    expect((await emit(red, 'room:join', { roomId: thirdId })).color).toBe('r');
    expect((await emit(black, 'room:join', { roomId: thirdId })).color).toBe('b');
  });

  it('走子校验、将死、写入战绩与等级分', async () => {
    const A = await register('甲方');
    const B = await register('乙方');
    const { roomId, red, black } = await setupRoom(A.token, B.token);
    // 非法：黑方抢先走、非法着法
    expect((await emit(black, 'move', { roomId, uci: 'h7e7' })).ok).toBe(false);
    expect((await emit(red, 'move', { roomId, uci: 'h2h8' })).ok).toBe(false);
    const end = nextState(red, (s) => s.status === 'finished' && !!s.gameId);
    for (let i = 0; i < FOOLS_MATE.length; i++) {
      const s = i % 2 === 0 ? red : black;
      const r = await emit(s, 'move', { roomId, uci: FOOLS_MATE[i] });
      expect(r.ok, `第 ${i + 1} 步 ${FOOLS_MATE[i]}: ${r.error}`).toBe(true);
    }
    const st = await end;
    expect(st.result).toEqual({ winner: 'r', reason: 'checkmate' });
    expect(st.ratingDelta!.r).toBeGreaterThan(0);
    expect(st.ratingDelta!.r + st.ratingDelta!.b).toBe(0);
    const redUser = st.players.r!;
    const prof = await get(`/api/users/${redUser.id}`);
    expect(prof.body.user.wins).toBe(1);
    expect(prof.body.user.rating).toBe(1500 + st.ratingDelta!.r);
    const games = await get(`/api/users/${redUser.id}/games`);
    expect(games.body.games).toHaveLength(1);
    const detail = await get(`/api/games/${st.gameId}`);
    expect(detail.body.game.moves).toEqual(FOOLS_MATE);
  });

  it('悔棋需对方同意，求和需满 5 回合，认输', async () => {
    const A = await register('甲方');
    const B = await register('乙方');
    const { roomId, red, black } = await setupRoom(A.token, B.token);
    await emit(red, 'move', { roomId, uci: 'h2e2' });
    // 红方请求悔棋，黑方拒绝
    expect((await emit(red, 'request', { roomId, kind: 'undo' })).ok).toBe(true);
    expect((await emit(red, 'request', { roomId, kind: 'undo' })).ok).toBe(false);
    let st = nextState(red, (s) => !s.pending);
    expect((await emit(black, 'respond', { roomId, accept: false })).ok).toBe(true);
    expect((await st).moves).toEqual(['h2e2']);
    // 再次请求并同意：退回一步
    await emit(red, 'request', { roomId, kind: 'undo' });
    st = nextState(red, (s) => s.moves.length === 0);
    await emit(black, 'respond', { roomId, accept: true });
    expect((await st).running).toBe('r');
    // 求和太早
    expect((await emit(red, 'request', { roomId, kind: 'draw' })).ok).toBe(false);
    // 认输
    const end = nextState(black, (s) => s.status === 'finished');
    await emit(red, 'move', { roomId, uci: 'h2e2' });
    await emit(red, 'resign', { roomId });
    expect((await end).result).toEqual({ winner: 'b', reason: 'resign' });
  });

  it('超时判负（含每步加秒）', async () => {
    const A = await register('甲方');
    const B = await register('乙方');
    const { roomId, red } = await setupRoom(A.token, B.token, { base: 5, inc: 5 });
    const room = srv.rooms.get(roomId)!;
    // 红方走一步后加 5 秒
    await emit(red, 'move', { roomId, uci: 'h2e2' });
    expect(room.state().clocks.r).toBeGreaterThan(5 * 60_000);
    // 黑钟在跑：把黑方剩余时间调到 150ms 并按新时间重新排定超时
    room.clocks.b = 150;
    (room as unknown as { scheduleClock(): void }).scheduleClock();
    const st = await nextState(red, (s) => s.status === 'finished', 3000);
    expect(st.result).toEqual({ winner: 'r', reason: 'timeout' });
  });

  it('步时耗尽时判负，总时间仍保留', async () => {
    const A = await register('步时甲');
    const B = await register('步时乙');
    const { roomId, red } = await setupRoom(A.token, B.token, { base: 5, inc: 5 });
    const room = srv.rooms.get(roomId)!;
    expect(room.state().turnStartedAt).not.toBeNull();
    room.turnStartedAt = Date.now() - 120_000 + 150;
    const st = nextState(red, (s) => s.status === 'finished', 3000);
    (room as unknown as { scheduleClock(): void }).scheduleClock();
    const finalState = await st;
    expect(finalState.result).toEqual({ winner: 'b', reason: 'timeout' });
    expect(finalState.clocks.r).toBeGreaterThan(4 * 60_000);
  });

  it('房间聊天只允许入座玩家发送，并向房间内连接广播且提供历史', async () => {
    const A = await register('聊天甲');
    const B = await register('聊天乙');
    const { roomId, red, black } = await setupRoom(A.token, B.token);
    const room = srv.rooms.get(roomId)!;
    const redName = room.seats.r!.user.name;
    const incoming = new Promise<{ text: string; name: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('聊天广播超时')), 2000);
      black.once('room:chat', ({ message }: { message: { text: string; name: string } }) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
    const message = await emit<{ message: { text: string; name: string } }>(red, 'room:chat', { roomId, text: '你好' });
    expect(message.message).toMatchObject({ text: '你好', name: redName });
    expect(await incoming).toMatchObject({ text: '你好', name: redName });
    expect(room.chat).toHaveLength(1);
    expect(room.chat[0].text).toBe('你好');
    expect((await emit(black, 'room:chat', { roomId, text: '   ' })).ok).toBe(false);
    expect((await emit(red, 'room:chat', { roomId, text: 'x'.repeat(201) })).ok).toBe(false);
    expect(room.chat).toHaveLength(1);

    const replay = new Promise<{ length: number }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('聊天历史下发超时')), 2000);
      black.once('room:chat:history', ({ messages }: { messages: unknown[] }) => {
        clearTimeout(timer);
        resolve({ length: messages.length });
      });
    });
    await emit(black, 'room:join', { roomId });
    expect(await replay).toEqual({ length: 1 });
  });

  it('断线重连恢复局面；超出宽限期判负', async () => {
    const A = await register('甲方');
    const B = await register('乙方');
    const { roomId, red, black } = await setupRoom(A.token, B.token);
    await emit(red, 'move', { roomId, uci: 'h2e2' });
    const redToken = srv.rooms.get(roomId)!.seats.r!.user.id === A.user.id ? A.token : B.token;
    const blackToken = redToken === A.token ? B.token : A.token;
    // 红方断线后重连
    const sawDc = nextState(black, (s) => s.players.r?.online === false);
    red.disconnect();
    await sawDc;
    const red2 = await connect(redToken);
    expect((await emit(red2, 'me:active')).roomId).toBe(roomId);
    const rejoin = await emit(red2, 'room:join', { roomId });
    expect(rejoin.color).toBe('r');
    expect(rejoin.state.moves).toEqual(['h2e2']);
    expect(rejoin.state.players.r.online).toBe(true);
    // 黑方断线超过宽限期（测试中为 400ms）
    const end = nextState(red2, (s) => s.status === 'finished', 3000);
    black.disconnect();
    const st = await end;
    expect(st.result).toEqual({ winner: 'r', reason: 'abandon' });
    void blackToken;
  });

  it('房间号可观战，第三人不能落子', async () => {
    const A = await register('甲方');
    const B = await register('乙方');
    const C = await register('观众');
    const { roomId } = await setupRoom(A.token, B.token);
    const c = await connect(C.token);
    const j = await emit(c, 'room:join', { roomId });
    expect(j.color).toBeNull();
    expect(j.state.spectators).toBe(1);
    expect((await emit(c, 'move', { roomId, uci: 'h2e2' })).ok).toBe(false);
    expect((await emit(c, 'room:join', { roomId: '000000' })).ok).toBe(false);
  });
});

describe('随机匹配', () => {
  it('同时限的两名玩家被配对，低分执红', async () => {
    const A = await register('甲方');
    const B = await register('乙方');
    await db.updateTable('users').set({ rating: 1600 }).where('id', '=', A.user.id).execute();
    const a = await connect(A.token);
    const b = await connect(B.token);
    const fa = new Promise<any>((r) => a.once('match:found', r));
    const fb = new Promise<any>((r) => b.once('match:found', r));
    expect((await emit(a, 'match:join', { tc: { base: 10, inc: 0 } })).ok).toBe(true);
    expect((await emit(b, 'match:join', { tc: { base: 10, inc: 0 } })).ok).toBe(true);
    const [ma, mb] = await Promise.all([fa, fb]);
    expect(ma.roomId).toBe(mb.roomId);
    expect(mb.color).toBe('r');
    expect(ma.color).toBe('b');
    // 只有被分配的两人能入座
    const C = await register('路人');
    const c = await connect(C.token);
    expect((await emit(c, 'room:join', { roomId: ma.roomId })).color).toBeNull();
    const playing = nextState(a, (s) => s.status === 'playing');
    await emit(a, 'room:join', { roomId: ma.roomId });
    await emit(b, 'room:join', { roomId: ma.roomId });
    const st = await playing;
    expect(st.players.r!.id).toBe(B.user.id);
    expect(st.rated).toBe(true);
  });

  it('不同时限不匹配；游客与正式账号不匹配', async () => {
    const A = await register('甲方');
    const g = (await post('/api/auth/guest', {})).body.token as string;
    const a = await connect(A.token);
    const gs = await connect(g);
    await emit(a, 'match:join', { tc: { base: 10, inc: 0 } });
    await emit(gs, 'match:join', { tc: { base: 10, inc: 0 } });
    expect(srv.matchmaker.size).toBe(2);
    expect((await emit(a, 'match:join', { tc: { base: 7, inc: 0 } })).ok).toBe(false);
    await emit(a, 'match:cancel');
    expect(srv.matchmaker.size).toBe(1);
  });
});
