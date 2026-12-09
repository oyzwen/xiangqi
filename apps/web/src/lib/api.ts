import { io, type Socket } from 'socket.io-client';
import { create } from 'zustand';
import type { Ack, PublicUser, UserProfile } from '@xq/core';

/**
 * 默认连接当前网站；安卓或前后端分离部署可在构建时设置 VITE_SERVER_URL。
 */
function serverUrl(): string {
  return (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');
}

interface AuthState {
  token: string | null;
  user: (PublicUser & Partial<UserProfile>) | null;
  setAuth(token: string, user: AuthState['user']): void;
  updateProfile(user: UserProfile): void;
  logout(): void;
}

export const useAuth = create<AuthState>((set) => ({
  token: localStorage.getItem('xq.token'),
  user: JSON.parse(localStorage.getItem('xq.user') || 'null'),
  setAuth(token, user) {
    localStorage.setItem('xq.token', token);
    localStorage.setItem('xq.user', JSON.stringify(user));
    resetSocket();
    set({ token, user });
  },
  updateProfile(user) {
    localStorage.setItem('xq.user', JSON.stringify(user));
    set({ user });
  },
  logout() {
    localStorage.removeItem('xq.token');
    localStorage.removeItem('xq.user');
    resetSocket();
    set({ token: null, user: null });
  },
}));

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = useAuth.getState().token;
  let res: Response;
  try {
    res = await fetch(serverUrl() + path, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: {
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error('无法连接服务器');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && path === '/api/me') useAuth.getState().logout();
    throw new Error(data.error || `请求失败（${res.status}）`);
  }
  return data as T;
}

/** 没有登录时自动以游客身份登录 */
let guestLogin: Promise<void> | null = null;

export function ensureLogin(): Promise<void> {
  if (useAuth.getState().token) return Promise.resolve();
  if (!guestLogin) {
    guestLogin = api<{ token: string; user: PublicUser }>('/api/auth/guest', { body: {} })
      .then((r) => {
        if (!useAuth.getState().token) useAuth.getState().setAuth(r.token, r.user);
      })
      .finally(() => { guestLogin = null; });
  }
  return guestLogin;
}

export async function refreshMe() {
  if (!useAuth.getState().token) return;
  const r = await api<{ user: UserProfile }>('/api/me');
  useAuth.getState().updateProfile(r.user);
}

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    const token = useAuth.getState().token;
    socket = io(serverUrl() || undefined, {
      auth: { token },
      transports: ['polling', 'websocket'],
      tryAllTransports: true,
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 3000,
    });
    // 令牌失效（服务器换了密钥、账号被删）：清除登录状态后刷新，页面会重新以游客身份登录
    socket.on('connect_error', (e) => {
      if (e.message === 'unauthorized') {
        useAuth.getState().logout();
        window.location.reload();
      }
    });
  }
  return socket;
}

export function resetSocket() {
  socket?.disconnect();
  socket = null;
}

/** 带回执的 emit，超时 8 秒 */
export function call<T = object>(event: string, data: unknown = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const s = getSocket();
    const send = () => {
      const timer = setTimeout(() => reject(new Error('服务器无响应')), 8000);
      s.emit(event, data, (r: Ack<T>) => {
        clearTimeout(timer);
        if (r && r.ok) resolve(r as T);
        else reject(new Error((r as { error?: string })?.error ?? '操作失败'));
      });
    };
    if (s.connected) {
      send();
      return;
    }
    const timer = setTimeout(() => {
      s.off('connect', onConnect);
      reject(new Error('连接服务器超时，请检查网络后重试'));
    }, 15000);
    const onConnect = () => {
      clearTimeout(timer);
      send();
    };
    s.once('connect', onConnect);
  });
}
