import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DEFAULT_TIME_CONTROL_KEY, TIME_CONTROLS } from '@xq/core';
import { PageHeader } from '../components/PageHeader';
import { TimeControlPicker } from '../components/TimeControlPicker';
import { call, ensureLogin, getSocket, useAuth } from '../lib/api';

export function Lobby() {
  const nav = useNavigate();
  const user = useAuth((s) => s.user);
  const [tcKey, setTcKey] = useState(() => {
    const saved = localStorage.getItem('xq.tc');
    return TIME_CONTROLS.find((t) => t.key === saved)?.key ?? DEFAULT_TIME_CONTROL_KEY;
  });
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState<number | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [, tick] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const tc = TIME_CONTROLS.find((t) => t.key === tcKey)!.tc;

  useEffect(() => {
    let alive = true;
    ensureLogin()
      .then(() => {
        const s = getSocket();
        const onFound = ({ roomId }: { roomId: string }) => nav(`/room/${roomId}`);
        s.on('match:found', onFound);
        return call<{ roomId: string | null }>('me:active').then((r) => alive && setActive(r.roomId));
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
      getSocket().off('match:found');
      if (timer.current) clearInterval(timer.current);
    };
  }, [nav]);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await ensureLogin();
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startMatch = () =>
    run(async () => {
      localStorage.setItem('xq.tc', tcKey);
      await call('match:join', { tc });
      setSearching(Date.now());
      timer.current = setInterval(() => tick((x) => x + 1), 1000);
    });

  const cancelMatch = async () => {
    await call('match:cancel').catch(() => {});
    setSearching(null);
    if (timer.current) clearInterval(timer.current);
  };

  const createRoom = () =>
    run(async () => {
      localStorage.setItem('xq.tc', tcKey);
      const r = await call<{ roomId: string }>('room:create', { tc });
      nav(`/room/${r.roomId}`);
    });

  const joinRoom = () =>
    run(async () => {
      if (!/^\d{6}$/.test(code)) throw new Error('请输入 6 位房间号');
      nav(`/room/${code}`);
    });

  return (
    <div className="page">
      <PageHeader title="在线对局" right={user && <span className="muted">{user.name}{!user.guest && ` · ${user.rating}`}</span>} />
      {error && <div className="banner error">{error}</div>}
      {active && (
        <div className="banner row">
          <span style={{ flex: 1 }}>你有一局未结束的对局</span>
          <button className="primary" onClick={() => nav(`/room/${active}`)}>回到对局</button>
        </div>
      )}
      {user?.guest && <p className="muted">当前为游客身份：只能与游客匹配，不计等级分。到“我的”页面注册账号即可参与排位。</p>}
      <div className="card">
        <h3>时限</h3>
        <TimeControlPicker value={tcKey} onChange={setTcKey} disabled={!!searching} />
      </div>
      <div className="card">
        <h3>随机匹配</h3>
        {searching ? (
          <div className="row">
            <span style={{ flex: 1 }}>正在寻找对手… {Math.floor((Date.now() - searching) / 1000)} 秒</span>
            <button onClick={cancelMatch}>取消</button>
          </div>
        ) : (
          <button className="primary" onClick={startMatch} disabled={busy}>开始匹配</button>
        )}
        <p className="muted">按等级分匹配，等待越久范围越宽。</p>
      </div>
      <div className="card">
        <h3>好友对战</h3>
        <div className="row">
          <button onClick={createRoom} disabled={busy || !!searching}>创建房间</button>
          <span className="muted">或</span>
          <input
            inputMode="numeric"
            maxLength={6}
            placeholder="输入 6 位房间号"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && joinRoom()}
            style={{ width: 150 }}
          />
          <button onClick={joinRoom} disabled={busy || !!searching}>加入 / 观战</button>
        </div>
      </div>
    </div>
  );
}
