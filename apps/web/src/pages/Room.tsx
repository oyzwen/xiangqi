import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Color, Game, MOVE_TIME_LIMIT_MS, RoomChatMessage, ROOM_CHAT_HISTORY_LIMIT, RoomState, opposite } from '@xq/core';
import { Board, MOVE_ANIMATION_MS } from '../components/Board';
import { MoveList } from '../components/MoveList';
import { MoreMenu } from '../components/MoreMenu';
import { PageHeader } from '../components/PageHeader';
import { PlayerBar } from '../components/PlayerBar';
import { RoomChat } from '../components/RoomChat';
import { ResultDialog } from '../components/ResultDialog';
import { call, ensureLogin, getSocket, refreshMe } from '../lib/api';
import { playMoveSound, sound } from '../lib/sound';
import { saveLocalRecord } from '../lib/saveRecord';
import { exportPgn } from '../lib/exportPgn';
import { useUserAvatars } from '../lib/avatar';
import { newId } from '../lib/db';

export function Room() {
  const { id = '' } = useParams();
  return <GameRoom key={id} id={id} />;
}

function GameRoom({ id }: { id: string }) {
  const nav = useNavigate();
  const [state, setState] = useState<RoomState | null>(null);
  const [me, setMe] = useState<Color | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connected, setConnected] = useState(true);
  const [showResult, setShowResult] = useState(false);
  const [now, setNow] = useState(Date.now());
  /** 服务器时间 - 本地时间 */
  const offset = useRef(0);
  const [flip, setFlip] = useState(false);
  const recordId = useRef(newId());
  const autoSaved = useRef(false);
  const [savedMoves, setSavedMoves] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [rematchBusy, setRematchBusy] = useState(false);
  const lastTimeAlert = useRef<{ turn: number; second: number } | null>(null);

  const reportError = (message: string) => {
    if (errorTimer.current) clearTimeout(errorTimer.current);
    setError(message);
    errorTimer.current = setTimeout(() => {
      setError(null);
      errorTimer.current = null;
    }, 3000);
  };
  const clearError = () => {
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = null;
    setError(null);
  };

  useEffect(() => {
    let alive = true;
    let socket: ReturnType<typeof getSocket> | undefined;
    const onState = (s: RoomState) => {
      if (!alive || s.id !== id) return;
      offset.current = s.serverNow - Date.now();
      setState((prev) => {
        if (prev && s.moves.length === prev.moves.length + 1) {
          const g = Game.fromMoves(s.startFen, s.moves);
          const h = g.history[g.history.length - 1];
          if (h) playMoveSound(h, g.result?.reason === 'checkmate');
        }
        if (prev && !prev.pending && s.pending) sound.notify();
        return s;
      });
    };
    setChatMessages([]);
    const onChatMessage = ({ roomId, message }: { roomId: string; message: RoomChatMessage }) => {
      if (!alive || roomId !== id) return;
      setChatMessages((current) => [...current, message].slice(-ROOM_CHAT_HISTORY_LIMIT));
    };
    const onChatHistory = ({ roomId, messages }: { roomId: string; messages: RoomChatMessage[] }) => {
      if (alive && roomId === id) setChatMessages(messages.slice(-ROOM_CHAT_HISTORY_LIMIT));
    };
    const onRematchDeclined = ({ roomId }: { roomId: string }) => {
      if (alive && roomId === id) reportError('对手拒绝了再战邀请');
    };
    const join = () =>
      call<{ color: Color | null; state: RoomState }>('room:join', { roomId: id })
        .then((r) => {
          if (!alive) return;
          setMe(r.color);
          onState(r.state);
          clearError();
        })
        .catch((e: Error) => alive && reportError(e.message));

    const onConnect = () => {
      if (!alive) return;
      setConnected(true);
      // 断线重连后重新入座，服务器会恢复局面
      void join();
    };
    const onDisconnect = () => alive && setConnected(false);
    ensureLogin()
      .then(() => {
        if (!alive) return;
        const s = socket = getSocket();
        s.on('room:state', onState);
        s.on('room:chat', onChatMessage);
        s.on('room:chat:history', onChatHistory);
        s.on('room:rematch:declined', onRematchDeclined);
        s.on('connect', onConnect);
        s.on('disconnect', onDisconnect);
        if (s.connected) void join();
      })
      .catch((e: Error) => reportError(e.message));
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => {
      alive = false;
      clearInterval(t);
      if (errorTimer.current) clearTimeout(errorTimer.current);
      const s = socket;
      if (!s) return;
      s.off('room:state', onState);
      s.off('room:chat', onChatMessage);
      s.off('room:chat:history', onChatHistory);
      s.off('room:rematch:declined', onRematchDeclined);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      if (s.connected) s.emit('room:leave', { roomId: id });
    };
  }, [id]);

  useEffect(() => {
    if (me && state?.rematchRoomId) nav(`/room/${state.rematchRoomId}`, { replace: true });
  }, [me, nav, state?.rematchRoomId]);

  useEffect(() => {
    if (state?.status === 'finished') clearError();
  }, [state?.status]);

  useEffect(() => {
    if (state?.status !== 'finished' || !state.result) return;
    const timer = setTimeout(() => setShowResult(true), state.result.reason === 'checkmate' ? MOVE_ANIMATION_MS : 0);
    return () => clearTimeout(timer);
  }, [state?.status, state?.result?.reason]);

  // 终局后自动存入本机棋谱，便于在“棋谱”页回看
  useEffect(() => {
    if (state?.status !== 'finished' || !state.result || !me || autoSaved.current) return;
    autoSaved.current = true;
    const finishedGame = Game.fromMoves(state.startFen, state.moves);
    finishedGame.finish(state.result);
    const red = state.players.r?.name ?? '红方';
    const black = state.players.b?.name ?? '黑方';
    void saveLocalRecord(
      finishedGame,
      'online',
      red,
      black,
      `在线对局 · 房间 ${id}`,
      recordId.current,
      me,
      { redId: state.players.r?.id, blackId: state.players.b?.id },
    ).catch(() => {});
  }, [id, me, state]);

  // 终局后刷新自己的等级分
  useEffect(() => {
    if (state?.status === 'finished' && state.ratingDelta) void refreshMe().catch(() => {});
  }, [state?.status, state?.ratingDelta]);

  useEffect(() => {
    if (state?.status !== 'playing' || !me || state.running !== me || state.turnStartedAt == null || !connected) {
      lastTimeAlert.current = null;
      return;
    }
    const elapsed = now + offset.current - state.serverNow;
    const remaining = Math.min(
      state.clocks[me] - elapsed,
      MOVE_TIME_LIMIT_MS - (now + offset.current - state.turnStartedAt),
    );
    const second = Math.max(0, Math.ceil(remaining / 1000));
    const previous = lastTimeAlert.current;
    if (!previous || previous.turn !== state.turnStartedAt) {
      lastTimeAlert.current = { turn: state.turnStartedAt, second };
      return;
    }
    if (second < previous.second && second > 0) {
      if (second <= 10) sound.timeCritical();
      else if (second <= 30 && Math.floor((previous.second - 1) / 5) > Math.floor((second - 1) / 5)) sound.timeWarning();
    }
    lastTimeAlert.current = { turn: state.turnStartedAt, second };
  }, [state, me, connected, now]);

  const game = useMemo(() => (state ? Game.fromMoves(state.startFen, state.moves) : null), [state?.startFen, state?.moves.join(' ')]);
  const avatars = useUserAvatars([state?.players.r, state?.players.b]);

  if (!state || !game) {
    return (
      <div className="page">
        <PageHeader title={`房间 ${id}`} />
        {error ? (
          <div className="banner error">
            {error} <button onClick={() => nav('/lobby')}>返回大厅</button>
          </div>
        ) : (
          <div className="muted">正在进入房间…</div>
        )}
      </div>
    );
  }

  if (state.result && !game.result) game.finish(state.result);
  const bottom: Color = me ?? (flip ? 'b' : 'r');
  const top = opposite(bottom);
  const clockOf = (c: Color) => {
    let ms = state.clocks[c];
    if (state.running === c) ms -= now + offset.current - state.serverNow;
    return Math.max(0, ms);
  };
  const moveClockOf = (c: Color) => {
    if (state.running !== c || state.turnStartedAt == null) return MOVE_TIME_LIMIT_MS;
    return Math.max(0, MOVE_TIME_LIMIT_MS - (now + offset.current - state.turnStartedAt));
  };
  const dcNote = (c: Color) => {
    const p = state.players[c];
    if (!p || p.online || !p.disconnectDeadline) return undefined;
    return `断线，${Math.max(0, Math.ceil((p.disconnectDeadline - now - offset.current) / 1000))} 秒后判负`;
  };
  const playing = state.status === 'playing';
  const myTurn = playing && me === game.turn;
  const pending = state.pending;
  const roomStatus = state.status === 'waiting' ? '等待开始' : state.status === 'finished' ? '对局结束' : !me ? '观战中' : '';

  const act = (ev: string, data: object = {}) =>
    call(ev, { roomId: id, ...data }).catch((e: Error) => reportError(e.message));

  const sendRematchAction = async (event: string, data?: object) => {
    clearError();
    setRematchBusy(true);
    try {
      await call(event, { roomId: id, ...data });
    } catch (e) {
      reportError((e as Error).message);
    } finally {
      setRematchBusy(false);
    }
  };
  const rematchNotice = me && state.rematchFrom && (
    state.rematchFrom === me ? (
      <div className="banner">已发送再战邀请，等待对手回应</div>
    ) : (
      <div className="banner row">
        <span style={{ flex: 1 }}>对手邀请你再来一局</span>
        <button className="primary" disabled={rematchBusy || !connected} onClick={() => void sendRematchAction('room:rematch:respond', { accept: true })}>同意</button>
        <button disabled={rematchBusy || !connected} onClick={() => void sendRematchAction('room:rematch:respond', { accept: false })}>拒绝</button>
      </div>
    )
  );

  const sendChat = async (text: string) => {
    clearError();
    await call('room:chat', { roomId: id, text });
  };

  const onMove = (uci: string) => {
    // 乐观更新：先在本地显示，服务器广播后以服务器为准
    const g = Game.fromMoves(state.startFen, state.moves);
    const rec = g.move(uci);
    if (!rec) return;
    setState({ ...state, moves: g.moves() });
    playMoveSound(rec, g.result?.reason === 'checkmate');
    call('move', { roomId: id, uci }).catch((e: Error) => {
      reportError(e.message);
      void call<{ state: RoomState }>('room:join', { roomId: id }).then((r) => setState(r.state));
    });
  };

  const avatarOf = (c: Color) => {
    const p = state.players[c];
    return p && !p.guest ? avatars[p.id] ?? null : null;
  };

  const playerBar = (c: Color) => {
    const p = state.players[c];
    return (
      <PlayerBar
        color={c}
        name={p?.name ?? '等待加入…'}
        avatar={avatarOf(c)}
        rating={p && !p.guest ? p.rating : null}
        active={playing && game.turn === c}
        clockMs={clockOf(c)}
        moveClockMs={playing ? moveClockOf(c) : null}
      />
    );
  };

  const moveSignature = game.moves().join(' ');
  const saveRecord = async () => {
    try {
      const red = state.players.r?.name ?? '红方';
      const black = state.players.b?.name ?? '黑方';
      await exportPgn(game, `在线对局 · 房间 ${id}`, red, black);
      await saveLocalRecord(
        game, 'online', red, black,
        `在线对局 · 房间 ${id}`, recordId.current, bottom,
        { redId: state.players.r?.id, blackId: state.players.b?.id },
      );
      setSavedMoves(moveSignature);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      reportError(`导出棋谱失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="page game-page play-page online-room">
      <PageHeader
        title={`房间 ${id}${state.rated ? ' · 排位' : ''}`}
        right={<span className="muted">{state.spectators > 0 && `观战 ${state.spectators}`}</span>}
      />
      <div className="game-layout">
        <div className="board-wrap">
          <Board pos={game.pos} movable={myTurn ? me : null} flipped={bottom === 'b'} lastMove={game.lastMove()} onMove={onMove} />
          <div className="room-notices" aria-live="polite">
            {roomStatus && <div className="banner room-mobile-status">{roomStatus}</div>}
            {!connected && <div className="banner">连接已断开，正在重连…</div>}
            {(['r', 'b'] as const).map((color) => {
              const note = dcNote(color);
              return playing && note && <div className="banner" key={color}>{color === 'r' ? '红方' : '黑方'}{note}</div>;
            })}
            {!showResult && error && <div className="banner" onClick={clearError}>{error}</div>}
            {!(showResult && state.result) && rematchNotice}
            {pending && playing && me && pending.from !== me && (
              <div className="banner row">
                <span style={{ flex: 1 }}>对方请求{pending.kind === 'undo' ? '悔棋' : '和棋'}</span>
                <button className="primary" onClick={() => act('respond', { accept: true })}>同意</button>
                <button onClick={() => act('respond', { accept: false })}>拒绝</button>
              </div>
            )}
            {pending && playing && me && pending.from === me && (
              <div className="banner row">
                <span style={{ flex: 1 }}>已发送{pending.kind === 'undo' ? '悔棋' : '求和'}请求，等待对方回应</span>
                <button onClick={() => act('respond', { accept: false })}>撤回</button>
              </div>
            )}
          </div>
        </div>
        <aside className="side">
          {playerBar(top)}
          <div className="status room-status">{roomStatus}</div>
          <MoveList history={game.history} />
          <div className={me ? 'actions room-actions seated' : 'actions room-actions'}>
            {me && <button disabled={!playing || !!pending} onClick={() => act('request', { kind: 'draw' })}>求和</button>}
            {me && <button disabled={!playing} onClick={() => confirm('确定认输吗？') && act('resign')}>认输</button>}
            <MoreMenu>
              <button onClick={() => void saveRecord()} disabled={game.history.length === 0}>
                {savedMoves === moveSignature ? '棋谱已导出' : '导出棋谱'}
              </button>
              {me ? (
                <>
                  <button disabled={!playing || !!pending} onClick={() => act('request', { kind: 'undo' })}>悔棋</button>
                </>
              ) : <button onClick={() => setFlip((f) => !f)}>翻转</button>}
              {state.gameId && <button onClick={() => nav(`/replay/online/${state.gameId}?side=${bottom}`)}>复盘</button>}
              {me && state.result && <button onClick={() => setShowResult(true)}>对局结果</button>}
              <button onClick={() => nav('/lobby')}>返回大厅</button>
            </MoreMenu>
          </div>
          <RoomChat key={id} messages={chatMessages} me={me} connected={connected} onSend={sendChat} onError={reportError} />
          {playerBar(bottom)}
        </aside>
      </div>
      {showResult && state.result && (
        <ResultDialog
          result={state.result}
          me={me}
          onClose={() => setShowResult(false)}
          matchupActions={{
            red: state.players.r?.name ?? '红方',
            black: state.players.b?.name ?? '黑方',
            redAvatar: avatarOf('r'),
            blackAvatar: avatarOf('b'),
            onRematch: () => void sendRematchAction('room:rematch'),
            rematchDisabled: !me || !connected || rematchBusy || !!state.rematchFrom,
            onReturnToLobby: () => nav('/lobby'),
            onReplay: () => {
              if (state.gameId) {
                nav(`/replay/online/${state.gameId}?side=${bottom}`);
                return;
              }
              void saveLocalRecord(
                game, 'online', state.players.r?.name ?? '红方', state.players.b?.name ?? '黑方',
                `在线对局 · 房间 ${id}`, recordId.current, bottom,
                { redId: state.players.r?.id, blackId: state.players.b?.id },
              ).then(() => nav(`/replay/local/${recordId.current}`))
                .catch((e: Error) => reportError(`打开复盘失败：${e.message}`));
            },
          }}
          extra={
            <>
              {state.ratingDelta && me && (
                <p>
                  等级分 {state.ratingDelta[me] >= 0 ? '+' : ''}
                  {state.ratingDelta[me]}
                </p>
              )}
              {rematchNotice}
              {error && <div className="banner" role="alert">{error}</div>}
              {!connected && <div className="banner" role="status">连接已断开，正在重连…</div>}
            </>
          }
        />
      )}
    </div>
  );
}
