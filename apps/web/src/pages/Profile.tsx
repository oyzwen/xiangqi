import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { UserRound } from 'lucide-react';
import { KING, PAWN, type GameSummary, type UserProfile } from '@xq/core';
import { PageHeader } from '../components/PageHeader';
import { PieceArtwork, PieceHighlightGradient } from '../components/Board';
import { api, refreshMe, useAuth } from '../lib/api';
import { setSoundEnabled, soundEnabled } from '../lib/sound';
import { useBoardTheme } from '../lib/boardTheme';
import { prepareAvatar } from '../lib/avatar';

interface GamesPage {
  games: GameSummary[];
  next: number | null;
}

export function Profile() {
  const { user, setAuth, updateProfile, logout } = useAuth();
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regCode, setRegCode] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [regSendBusy, setRegSendBusy] = useState(false);
  const [regCooldown, setRegCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirm, setResetConfirm] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSendBusy, setResetSendBusy] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);

  const [securitySection, setSecuritySection] = useState<'name' | 'email' | 'password' | null>(null);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityNotice, setSecurityNotice] = useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [bindEmail, setBindEmail] = useState('');
  const [bindCode, setBindCode] = useState('');
  const [bindSendBusy, setBindSendBusy] = useState(false);
  const [bindCooldown, setBindCooldown] = useState(0);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [games, setGames] = useState<GameSummary[]>([]);
  const [nextGamesCursor, setNextGamesCursor] = useState<number | null>(null);
  const [loadingMoreGames, setLoadingMoreGames] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const gamesEpoch = useRef(0);
  const loadingMoreRef = useRef(false);
  const [sound, setSound] = useState(soundEnabled());
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const boardTheme = useBoardTheme((state) => state.theme);
  const setBoardTheme = useBoardTheme((state) => state.setTheme);
  const previewGradientId = `${useId().replaceAll(':', '')}-preview-highlight`;

  const registered = !!user && !user.guest;
  const totalGames = user?.games ?? 0;
  const winRate = totalGames ? Math.round(((user?.wins ?? 0) / totalGames) * 100) : 0;

  const changeAvatar = async (file: File) => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const avatar = await prepareAvatar(file);
      const result = await api<{ user: UserProfile }>('/api/me/avatar', { method: 'PUT', body: { avatar } });
      updateProfile(result.user);
    } catch (error) {
      setAvatarError((error as Error).message);
    } finally {
      setAvatarBusy(false);
    }
  };

  useEffect(() => {
    const epoch = ++gamesEpoch.current;
    loadingMoreRef.current = false;
    setGames([]);
    setNextGamesCursor(null);
    setLoadingMoreGames(false);
    setLoadMoreError(false);
    if (!registered || !user?.id) return;
    void refreshMe().catch(() => {});
    api<GamesPage>(`/api/users/${user.id}/games`).then((r) => {
      if (gamesEpoch.current !== epoch) return;
      setGames(r.games);
      setNextGamesCursor(r.next);
    }, () => {});
    return () => { gamesEpoch.current++; };
  }, [registered, user?.id]);

  useEffect(() => {
    if (regCooldown <= 0) return;
    const timer = window.setTimeout(() => setRegCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [regCooldown]);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setTimeout(() => setResetCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resetCooldown]);

  useEffect(() => {
    if (bindCooldown <= 0) return;
    const timer = window.setTimeout(() => setBindCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [bindCooldown]);

  const switchAuthMode = (next: 'login' | 'register' | 'reset') => {
    setMode(next);
    setError(null);
    setAuthNotice(null);
  };

  const handleLogout = () => {
    logout();
    setMode('login');
    setPassword('');
    setError(null);
    setAuthNotice(null);
    setSecuritySection(null);
    setSecurityError(null);
    setSecurityNotice(null);
  };

  const sendRegisterCode = async () => {
    if (regSendBusy || regCooldown > 0) return;
    setError(null);
    setAuthNotice(null);
    if (!regEmail.trim()) {
      setError('请先输入邮箱地址');
      return;
    }
    setRegSendBusy(true);
    try {
      await api('/api/auth/register/code', { body: { email: regEmail.trim() } });
      setRegCooldown(60);
      setAuthNotice('验证码已发送至邮箱，10 分钟内有效');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRegSendBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setAuthNotice(null);
    if (mode === 'register') {
      if (password !== regConfirm) {
        setError('两次输入的密码不一致');
        return;
      }
      try {
        const r = await api<{ token: string; user: UserProfile }>('/api/auth/register', {
          body: { email: regEmail.trim(), code: regCode.trim(), name, password },
        });
        setAuth(r.token, r.user);
        setPassword('');
        setRegCode('');
        setRegConfirm('');
      } catch (err) {
        setError((err as Error).message);
      }
      return;
    }
    try {
      const r = await api<{ token: string; user: UserProfile }>('/api/auth/login', { body: { name, password } });
      setAuth(r.token, r.user);
      setPassword('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const sendResetCode = async () => {
    if (resetSendBusy || resetCooldown > 0) return;
    setError(null);
    setAuthNotice(null);
    if (!resetEmail.trim()) {
      setError('请先输入绑定邮箱');
      return;
    }
    setResetSendBusy(true);
    try {
      await api('/api/auth/password/code', { body: { email: resetEmail.trim() } });
      setResetCooldown(60);
      setAuthNotice('验证码已发送至邮箱，10 分钟内有效');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResetSendBusy(false);
    }
  };

  const submitResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setAuthNotice(null);
    if (resetPassword !== resetConfirm) {
      setError('两次输入的新密码不一致');
      return;
    }
    setResetBusy(true);
    try {
      const r = await api<{ ok: true; name: string }>('/api/auth/password/reset', {
        body: { email: resetEmail.trim(), code: resetCode.trim(), newPassword: resetPassword },
      });
      setMode('login');
      setName(r.name);
      setPassword('');
      setResetCode('');
      setResetPassword('');
      setResetConfirm('');
      setAuthNotice('密码已重置，请使用新密码登录');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResetBusy(false);
    }
  };

  const toggleSecuritySection = (section: 'name' | 'email' | 'password') => {
    setSecurityError(null);
    setSecurityNotice(null);
    if (securitySection === section) {
      setSecuritySection(null);
      return;
    }
    setSecuritySection(section);
    if (section === 'name') setNewName(user?.name ?? '');
    if (section === 'email') {
      setBindEmail('');
      setBindCode('');
    }
    if (section === 'password') {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  };

  const submitChangeName = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    setSecurityNotice(null);
    setSecurityBusy(true);
    try {
      const r = await api<{ token: string; user: UserProfile }>('/api/me/name', {
        method: 'PUT',
        body: { name: newName.trim() },
      });
      setAuth(r.token, r.user);
      setSecuritySection(null);
      setSecurityNotice('用户名已修改');
    } catch (err) {
      setSecurityError((err as Error).message);
    } finally {
      setSecurityBusy(false);
    }
  };

  const sendBindCode = async () => {
    if (bindSendBusy || bindCooldown > 0) return;
    setSecurityError(null);
    setSecurityNotice(null);
    if (!bindEmail.trim()) {
      setSecurityError('请先输入邮箱地址');
      return;
    }
    setBindSendBusy(true);
    try {
      await api('/api/me/email/code', { body: { email: bindEmail.trim() } });
      setBindCooldown(60);
      setSecurityNotice('验证码已发送，请查收邮件（10 分钟内有效）');
    } catch (err) {
      setSecurityError((err as Error).message);
    } finally {
      setBindSendBusy(false);
    }
  };

  const submitBindEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    setSecurityNotice(null);
    setSecurityBusy(true);
    const hadEmail = !!user?.email;
    try {
      const r = await api<{ user: UserProfile }>('/api/me/email', {
        method: 'PUT',
        body: { email: bindEmail.trim(), code: bindCode.trim() },
      });
      updateProfile(r.user);
      setSecuritySection(null);
      setBindEmail('');
      setBindCode('');
      setSecurityNotice(hadEmail ? '绑定邮箱已更换' : '邮箱绑定成功');
    } catch (err) {
      setSecurityError((err as Error).message);
    } finally {
      setSecurityBusy(false);
    }
  };

  const submitChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    setSecurityNotice(null);
    if (newPassword !== confirmPassword) {
      setSecurityError('两次输入的新密码不一致');
      return;
    }
    setSecurityBusy(true);
    try {
      await api('/api/me/password', {
        method: 'PUT',
        body: { currentPassword, newPassword },
      });
      setSecuritySection(null);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSecurityNotice('登录密码已修改');
    } catch (err) {
      setSecurityError((err as Error).message);
    } finally {
      setSecurityBusy(false);
    }
  };

  const outcome = (g: GameSummary) => {
    const red = g.red.id === user?.id;
    if (g.result === '1/2-1/2') return '和';
    return (g.result === '1-0') === red ? '胜' : '负';
  };

  const loadMoreGames = async () => {
    if (!registered || !user?.id || nextGamesCursor === null || loadingMoreRef.current) return;
    const epoch = gamesEpoch.current;
    loadingMoreRef.current = true;
    setLoadingMoreGames(true);
    setLoadMoreError(false);
    try {
      const r = await api<GamesPage>(`/api/users/${user.id}/games?before=${nextGamesCursor}`);
      if (gamesEpoch.current !== epoch) return;
      setGames((current) => {
        const seen = new Set(current.map((game) => game.id));
        return [...current, ...r.games.filter((game) => !seen.has(game.id))];
      });
      setNextGamesCursor(r.next);
    } catch {
      if (gamesEpoch.current === epoch) setLoadMoreError(true);
    } finally {
      if (gamesEpoch.current === epoch) {
        loadingMoreRef.current = false;
        setLoadingMoreGames(false);
      }
    }
  };

  return (
    <div className="page">
      <PageHeader title="我的" />
      {registered ? (
        <div className="card profile-account">
          <button
            type="button"
            className="profile-avatar"
            aria-label="更换头像"
            title="点击更换头像"
            disabled={avatarBusy}
            onClick={() => avatarInput.current?.click()}
          >
            {user?.avatar ? <img src={user.avatar} alt="我的头像" /> : <UserRound size={34} strokeWidth={1.7} aria-hidden="true" />}
          </button>
          <input
            ref={avatarInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label="选择头像图片"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void changeAvatar(file);
              event.target.value = '';
            }}
          />
          <div className="profile-account-header">
            <h3>{user!.name}</h3>
          </div>
          <button className="profile-logout-desktop" onClick={handleLogout}>退出登录</button>
          <p className="profile-account-stats">
            <span>等级分：<b>{user!.rating}</b></span>
            <span>对局：<b>{totalGames}</b></span>
            <span>胜率：<b>{winRate}%</b></span>
          </p>
          {avatarBusy && <div className="muted profile-avatar-status" role="status">正在保存头像…</div>}
          {avatarError && <div className="error profile-avatar-status" role="alert">{avatarError}</div>}
        </div>
      ) : (
        <div className="card">
          <h3>{mode === 'login' ? '登录' : mode === 'register' ? '注册' : '找回密码'}</h3>
          {user?.guest && mode !== 'reset' && <p className="muted">当前为游客「{user.name}」，注册后可参与排位并保存战绩。</p>}
          {mode === 'reset' ? (
            <form className="form" onSubmit={submitResetPassword}>
              <p className="muted" style={{ margin: 0 }}>输入账号绑定的邮箱，获取验证码后重置登录密码。</p>
              <div className="code-input-row">
                <input
                  type="email"
                  placeholder="绑定邮箱"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  autoComplete="email"
                />
                <button type="button" disabled={resetSendBusy || resetCooldown > 0} onClick={() => void sendResetCode()}>
                  {resetCooldown > 0 ? `${resetCooldown}s 后重试` : resetSendBusy ? '发送中…' : '发送验证码'}
                </button>
              </div>
              <input
                inputMode="numeric"
                maxLength={6}
                placeholder="6 位验证码"
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ''))}
                autoComplete="one-time-code"
              />
              <input
                placeholder="新密码（至少 6 位）"
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                autoComplete="new-password"
              />
              <input
                placeholder="确认新密码"
                type="password"
                value={resetConfirm}
                onChange={(e) => setResetConfirm(e.target.value)}
                autoComplete="new-password"
              />
              {authNotice && <div className="notice-ok" role="status">{authNotice}</div>}
              {error && <div className="error" role="alert">{error}</div>}
              <div className="row">
                <button className="primary" type="submit" disabled={resetBusy}>
                  {resetBusy ? '提交中…' : '重置密码'}
                </button>
                <button type="button" onClick={() => switchAuthMode('login')}>返回登录</button>
              </div>
            </form>
          ) : mode === 'register' ? (
            <form className="form" onSubmit={submit}>
              <div className="code-input-row">
                <input
                  type="email"
                  placeholder="邮箱地址"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  autoComplete="email"
                />
                <button type="button" disabled={regSendBusy || regCooldown > 0} onClick={() => void sendRegisterCode()}>
                  {regCooldown > 0 ? `${regCooldown}s 后重试` : regSendBusy ? '发送中…' : '发送验证码'}
                </button>
              </div>
              <input
                inputMode="numeric"
                maxLength={6}
                placeholder="6 位验证码"
                value={regCode}
                onChange={(e) => setRegCode(e.target.value.replace(/\D/g, ''))}
                autoComplete="one-time-code"
              />
              <input
                placeholder="用户名（2–16 个字符）"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="username"
              />
              <input
                placeholder="密码（至少 6 位）"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
              <input
                placeholder="确认密码"
                type="password"
                value={regConfirm}
                onChange={(e) => setRegConfirm(e.target.value)}
                autoComplete="new-password"
              />
              {authNotice && <div className="notice-ok" role="status">{authNotice}</div>}
              {error && <div className="error" role="alert">{error}</div>}
              <div className="row">
                <button className="primary" type="submit">注册</button>
                <button type="button" onClick={() => switchAuthMode('login')}>已有账号？登录</button>
              </div>
            </form>
          ) : (
            <form className="form" onSubmit={submit}>
              <input
                placeholder="用户名或绑定邮箱"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="username"
              />
              <input
                placeholder="密码（至少 6 位）"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              {authNotice && <div className="notice-ok" role="status">{authNotice}</div>}
              {error && <div className="error" role="alert">{error}</div>}
              <div className="row">
                <button className="primary" type="submit">登录</button>
                <button type="button" onClick={() => switchAuthMode('register')}>没有账号？注册</button>
                <button type="button" onClick={() => switchAuthMode('reset')}>忘记密码？</button>
              </div>
            </form>
          )}
        </div>
      )}

      {registered && (
        <div className="card">
          <h3>账号安全</h3>
          {securityNotice && <div className="notice-ok security-feedback" role="status">{securityNotice}</div>}
          {securityError && <div className="error security-feedback" role="alert">{securityError}</div>}
          <div className="security-list">
            <div className="security-item">
              <div className="security-row">
                <div className="security-meta">
                  <span className="security-label">用户名</span>
                  <span className="security-value">{user!.name}</span>
                </div>
                <button type="button" onClick={() => toggleSecuritySection('name')}>
                  {securitySection === 'name' ? '取消' : '修改'}
                </button>
              </div>
              {securitySection === 'name' && (
                <form className="form security-form" onSubmit={submitChangeName}>
                  <input
                    placeholder="新用户名（2–16 个字符）"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    autoComplete="username"
                  />
                  <div className="row">
                    <button className="primary" type="submit" disabled={securityBusy}>
                      {securityBusy ? '保存中…' : '保存用户名'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="security-item">
              <div className="security-row">
                <div className="security-meta">
                  <span className="security-label">绑定邮箱</span>
                  <span className={user?.email ? 'security-value' : 'muted'}>
                    {user?.email || '未绑定（绑定后可找回密码）'}
                  </span>
                </div>
                <button type="button" onClick={() => toggleSecuritySection('email')}>
                  {securitySection === 'email' ? '取消' : user?.email ? '更换' : '绑定'}
                </button>
              </div>
              {securitySection === 'email' && (
                <form className="form security-form" onSubmit={submitBindEmail}>
                  <div className="code-input-row">
                    <input
                      type="email"
                      placeholder="请输入邮箱地址"
                      value={bindEmail}
                      onChange={(e) => setBindEmail(e.target.value)}
                      autoComplete="email"
                    />
                    <button type="button" disabled={bindSendBusy || bindCooldown > 0} onClick={() => void sendBindCode()}>
                      {bindCooldown > 0 ? `${bindCooldown}s 后重试` : bindSendBusy ? '发送中…' : '发送验证码'}
                    </button>
                  </div>
                  <input
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6 位验证码"
                    value={bindCode}
                    onChange={(e) => setBindCode(e.target.value.replace(/\D/g, ''))}
                    autoComplete="one-time-code"
                  />
                  <div className="row">
                    <button className="primary" type="submit" disabled={securityBusy}>
                      {securityBusy ? '保存中…' : user?.email ? '确认更换' : '确认绑定'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="security-item">
              <div className="security-row">
                <div className="security-meta">
                  <span className="security-label">登录密码</span>
                  <span className="muted">已设置</span>
                </div>
                <button type="button" onClick={() => toggleSecuritySection('password')}>
                  {securitySection === 'password' ? '取消' : '修改'}
                </button>
              </div>
              {securitySection === 'password' && (
                <form className="form security-form" onSubmit={submitChangePassword}>
                  <input
                    type="password"
                    placeholder="当前密码"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                  <input
                    type="password"
                    placeholder="新密码（至少 6 位）"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                  <input
                    type="password"
                    placeholder="确认新密码"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                  <div className="row">
                    <button className="primary" type="submit" disabled={securityBusy}>
                      {securityBusy ? '保存中…' : '保存密码'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {registered && (
        <div className="card">
          <h3>最近对局</h3>
          <div
            className="list profile-games-list"
            role="region"
            aria-label="最近对局"
            tabIndex={0}
            onScroll={(event) => {
              const list = event.currentTarget;
              if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) void loadMoreGames();
            }}
          >
            {games.length === 0 && <div className="muted">暂无对局</div>}
            {games.map((g) => (
              <Link key={g.id} to={`/replay/online/${g.id}`} className="list-item profile-game-item">
                <span className="tag">{outcome(g)}</span>
                <span className="profile-game-main">
                  <span className="profile-game-players">
                    <span className="profile-game-name red">{g.red.name}</span>
                    <span className="profile-game-vs">vs</span>
                    <span className="profile-game-name black">{g.black.name}</span>
                  </span>
                  <time className="muted profile-game-time" dateTime={new Date(g.createdAt).toISOString()}>
                    {new Date(g.createdAt).toLocaleString()}
                  </time>
                </span>
                <span className="profile-game-chevron" aria-hidden="true">›</span>
              </Link>
            ))}
            {loadingMoreGames && <div className="muted" role="status">正在加载更多对局…</div>}
            {loadMoreError && <button type="button" onClick={() => void loadMoreGames()}>加载失败，重试</button>}
          </div>
        </div>
      )}

      <div className="card">
        <h3>设置</h3>
        <div className="form">
          <div>
            <div className="setting-label">象棋样式</div>
            <div className="seg board-theme-options" role="group" aria-label="象棋样式">
              <button type="button" className={boardTheme === 'wood' ? 'on' : ''} aria-pressed={boardTheme === 'wood'} onClick={() => setBoardTheme('wood')}>
                <svg className="board wood theme-piece-preview" viewBox="-32 -32 64 64" aria-hidden="true">
                  <g className="piece-body"><PieceArtwork color="r" type={KING} theme="wood" highlightId={previewGradientId} /></g>
                </svg>木质
              </button>
              <button type="button" className={boardTheme === 'horn' ? 'on' : ''} aria-pressed={boardTheme === 'horn'} onClick={() => setBoardTheme('horn')}>
                <svg className="board horn theme-piece-preview" viewBox="-32 -32 64 64" aria-hidden="true">
                  <defs><PieceHighlightGradient id={previewGradientId} /></defs>
                  <g className="piece-body"><PieceArtwork color="b" type={KING} theme="horn" highlightId={previewGradientId} /></g>
                </svg>牛角
              </button>
              <button type="button" className={boardTheme === 'jade' ? 'on' : ''} aria-pressed={boardTheme === 'jade'} onClick={() => setBoardTheme('jade')}>
                <svg className="board jade theme-piece-preview" viewBox="-32 -32 64 64" aria-hidden="true">
                  <defs><PieceHighlightGradient id={`${previewGradientId}-jade`} /></defs>
                  <g className="piece-body"><PieceArtwork color="r" type={PAWN} theme="jade" highlightId={`${previewGradientId}-jade`} /></g>
                </svg>白玉
              </button>
            </div>
          </div>
          <label className="row">
            <input type="checkbox" checked={sound} onChange={(e) => { setSound(e.target.checked); setSoundEnabled(e.target.checked); }} />
            音效
          </label>
        </div>
      </div>
      {registered && <div className="profile-logout"><button onClick={handleLogout}>退出登录</button></div>}
      <p className="muted"><span className="brand-name">文哥象棋</span> · GPL-3.0 开源 · AI 引擎 Pikafish</p>
    </div>
  );
}
