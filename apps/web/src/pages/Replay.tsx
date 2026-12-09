import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Undo2 } from 'lucide-react';
import { Game, GameDetail, toPgn, type Color } from '@xq/core';
import { Board } from '../components/Board';
import { EvalChart } from '../components/EvalChart';
import { MoveList } from '../components/MoveList';
import { QualitySymbol } from '../components/QualitySymbol';
import { PageHeader } from '../components/PageHeader';
import { PlayerMatchup } from '../components/ResultDialog';
import { useEngineReady } from '../components/EngineLoader';
import { api, useAuth } from '../lib/api';
import { useMyAvatar, useUserAvatars, type AvatarSubject } from '../lib/avatar';
import { records } from '../lib/db';
import { getEngine } from '../lib/engine';
import { classifyMove, QUALITY_LABEL, type MoveQuality } from '../lib/moveQuality';
import { advantage } from '../lib/evaluation';
import { playMoveSound, sound } from '../lib/sound';

interface Loaded {
  kind?: string;
  title: string;
  red: string;
  black: string;
  redUser?: AvatarSubject;
  blackUser?: AvatarSubject;
  startFen: string;
  moves: string[];
  result: string;
  reason?: string;
  viewerSide?: Color;
}

export function Replay() {
  const { source, id = '' } = useParams();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async (): Promise<Loaded> => {
      if (source === 'online') {
        const { game: g } = await api<{ game: GameDetail }>(`/api/games/${id}`);
        const userId = useAuth.getState().user?.id;
        const viewerSide = userId === g.red.id ? 'r' : userId === g.black.id ? 'b' : undefined;
        return {
          kind: 'online',
          title: '在线对局',
          red: g.red.name,
          black: g.black.name,
          redUser: g.red,
          blackUser: g.black,
          startFen: g.startFen,
          moves: g.moves,
          result: g.result,
          reason: g.reason,
          viewerSide,
        };
      }
      const r = await records.get(id);
      if (!r) throw new Error('棋谱不存在');
      return {
        ...r,
        redUser: r.redId ? { id: r.redId } : undefined,
        blackUser: r.blackId ? { id: r.blackId } : undefined,
      };
    };
    load().then(setData, (e: Error) => setError(e.message));
  }, [source, id]);

  if (error) return <div className="page"><PageHeader title="复盘" /><div className="banner error">{error}</div></div>;
  if (!data) return <div className="page"><PageHeader title="复盘" /><div className="muted">加载中…</div></div>;
  return <ReplayView data={data} />;
}

function ReplayView({ data }: { data: Loaded }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const detailed = searchParams.get('view') === 'detail';
  const requestedSide = searchParams.get('side');
  const full = useMemo(() => Game.fromMoves(data.startFen, data.moves), [data]);
  const [ply, setPly] = useState(detailed ? 0 : data.moves.length);
  const [flipped, setFlipped] = useState(() => (requestedSide ?? data.viewerSide) === 'b');
  useEffect(() => setFlipped((requestedSide ?? data.viewerSide) === 'b'), [requestedSide, data.viewerSide]);
  const engine = useEngineReady();
  const [scores, setScores] = useState<(number | null)[]>([]);
  const [bestMoves, setBestMoves] = useState<(string | null)[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [hintStep, setHintStep] = useState<number | null>(null);
  const scanEpoch = useRef(0);
  const introTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const view = useMemo(() => Game.fromMoves(data.startFen, data.moves.slice(0, ply)), [data, ply]);

  const scanAll = async () => {
    const my = ++scanEpoch.current;
    setScanning(true);
    setScanError(null);
    const out: (number | null)[] = new Array(data.moves.length + 1).fill(null);
    const best: (string | null)[] = new Array(data.moves.length + 1).fill(null);
    const g = new Game(data.startFen);
    try {
      for (let i = 0; i <= data.moves.length; i++) {
        if (my !== scanEpoch.current) return;
        if (i > 0) g.move(data.moves[i - 1]);
        if (g.result?.winner) {
          out[i] = g.result.winner === 'r' ? 30000 : -30000;
        } else if (g.pos.legalMoves().length === 0) {
          out[i] = 0;
        } else {
          const r = await getEngine().analyze(data.startFen, data.moves.slice(0, i), { depth: 10 });
          const s = r.lines[0]?.score;
          out[i] = s == null ? null : g.pos.turn === 'r' ? s : -s;
          best[i] = r.bestmove;
        }
        if (my !== scanEpoch.current) return;
        setScores([...out]);
        setBestMoves([...best]);
      }
    } catch (e) {
      if (my === scanEpoch.current) setScanError((e as Error).message);
    } finally {
      if (my === scanEpoch.current) setScanning(false);
    }
  };

  useEffect(() => {
    if (!engine.ready) return;
    void scanAll();
    return () => { scanEpoch.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.ready, data]);

  const qualities = useMemo(() => full.history.map((move, index) => {
    const before = scores[index];
    const after = scores[index + 1];
    const best = bestMoves[index];
    return before == null || after == null || best == null ? null : classifyMove(before, after, move.color, best !== move.uci);
  }), [full, scores, bestMoves]);
  const counts = useMemo(() => {
    const result: Record<Color, Record<MoveQuality, number>> = {
      r: { correct: 0, brilliant: 0, soft: 0, missed: 0, losing: 0 },
      b: { correct: 0, brilliant: 0, soft: 0, missed: 0, losing: 0 },
    };
    qualities.forEach((quality, index) => {
      if (quality) result[full.history[index].color][quality]++;
    });
    return result;
  }, [full, qualities]);

  const exportPgn = () => {
    const text = toPgn(full, { Event: data.title, Red: data.red, Black: data.black, Result: data.result });
    const blob = new Blob([text], { type: 'application/x-chess-pgn;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${data.red}_vs_${data.black}.pgn`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const perspective = flipped ? -1 : 1;
  const score = scores[ply] ?? null;
  const value = score == null ? null : advantage(score * perspective);
  const signedScore = value == null ? '—' : `${value > 0 ? '+' : ''}${value}`;
  const scoreColor = flipped ? 'b' : 'r';
  const pct = value == null ? 50 : 50 + value / 2;
  const currentQuality = ply > 0 ? qualities[ply - 1] : null;
  const recommendedMove = ply > 0 && bestMoves[ply - 1] !== data.moves[ply - 1] ? bestMoves[ply - 1] : null;
  const chartScores = (scores.length ? scores : Array<number | null>(data.moves.length + 1).fill(null))
    .map((score) => score == null ? null : score * perspective);
  const winner = data.result === '1-0' ? 'r' : data.result === '0-1' ? 'b' : null;
  const goToPly = (next: number) => {
    if (introTimer.current) clearTimeout(introTimer.current);
    introTimer.current = null;
    const target = Math.max(0, Math.min(data.moves.length, next));
    if (target === ply) return;
    if (target > ply) {
      const move = full.history[target - 1];
      playMoveSound(move, target === data.moves.length && data.reason === 'checkmate');
    } else sound.move();
    setHintStep(target > 0 ? target : null);
    setPly(target);
  };
  const enterDetail = () => {
    setPly(0);
    setHintStep(null);
    setSearchParams({ ...(requestedSide ? { side: requestedSide } : {}), view: 'detail' });
  };

  useEffect(() => {
    if (!detailed || full.history.length === 0) return;
    introTimer.current = setTimeout(() => {
      introTimer.current = null;
      playMoveSound(full.history[0], full.history.length === 1 && data.reason === 'checkmate');
      setHintStep(1);
      setPly(1);
    }, 120);
    return () => {
      if (introTimer.current) clearTimeout(introTimer.current);
      introTimer.current = null;
    };
  }, [detailed, full, data.reason]);

  const myAvatar = useMyAvatar();
  const avatars = useUserAvatars([data.redUser, data.blackUser]);
  const redAvatar = data.redUser
    ? (avatars[data.redUser.id] ?? null)
    : (data.kind === 'ai' || data.kind === 'custom') && data.viewerSide === 'r'
      ? myAvatar
      : null;
  const blackAvatar = data.blackUser
    ? (avatars[data.blackUser.id] ?? null)
    : (data.kind === 'ai' || data.kind === 'custom') && data.viewerSide === 'b'
      ? myAvatar
      : null;

  return (
    <div className={`page game-page replay-page ${detailed ? 'replay-detail' : 'replay-summary'}`}>
      <PageHeader title={detailed ? '详细复盘' : data.title} />
      <div className="game-layout">
        <div className="board-wrap">
          <div className="replay-board-row">
            <div className="replay-eval" aria-label={`当前局势 ${signedScore}`}>
              <span className={`replay-eval-score ${scoreColor}`}>{signedScore}</span>
              <div className={`replay-eval-track ${flipped ? 'bottom-black' : ''}`}><div style={{ height: `${pct}%` }} /></div>
            </div>
            <Board pos={view.pos} movable={null} flipped={flipped} lastMove={view.lastMove()} moveQuality={currentQuality} hint={detailed && hintStep === ply ? recommendedMove : null} />
          </div>
        </div>
        <aside className="side">
          <PlayerMatchup red={data.red} black={data.black} redAvatar={redAvatar} blackAvatar={blackAvatar} winner={winner} />
          <EvalChart scores={chartScores} qualities={qualities} current={ply} onSelect={goToPly} />
          {scanError && <div className="error">分析失败：{scanError}</div>}
          {!scanning && scanError && <button onClick={() => void scanAll()}>重新分析</button>}
          {detailed ? (
            <>
              <MoveList history={full.history} current={ply} onSelect={goToPly} blackFirst={data.startFen.split(' ')[1] === 'b'} />
              <div className="actions replay-navigation">
                <button aria-label="回到开局" title="回到开局" onClick={() => goToPly(0)} disabled={ply === 0}><ChevronsLeft size={25} strokeWidth={3.2} /></button>
                <button aria-label="上一步" title="上一步" onClick={() => goToPly(ply - 1)} disabled={ply === 0}><ChevronLeft size={25} strokeWidth={3.2} /></button>
                <button aria-label="下一步" title="下一步" onClick={() => goToPly(ply + 1)} disabled={ply >= data.moves.length}><ChevronRight size={25} strokeWidth={3.2} /></button>
                <button aria-label="跳到终局" title="跳到终局" onClick={() => goToPly(data.moves.length)} disabled={ply >= data.moves.length}><ChevronsRight size={25} strokeWidth={3.2} /></button>
              </div>
            </>
          ) : (
            <>
              <div className="replay-comparison">
                <div className="replay-comparison-head"><span>走法</span><b>{data.red}</b><b>{data.black}</b></div>
                {(['correct', 'brilliant', 'soft', 'missed', 'losing'] as const).map((quality) => (
                  <div className="replay-comparison-row" key={quality}>
                    <span className={`quality-label ${quality}`}>
                      {QUALITY_LABEL[quality]}
                      <span className="quality-label-icon"><QualitySymbol quality={quality} size={12} /></span>
                    </span>
                    <b>{counts.r[quality]}</b><b>{counts.b[quality]}</b>
                  </div>
                ))}
              </div>
              <button className="replay-detail-button primary" onClick={enterDetail}>详细复盘</button>
            </>
          )}
          <div className="replay-tools">
            <button className="replay-flip" onClick={() => setFlipped((f) => !f)} aria-label="翻转棋盘" title="翻转棋盘">
              <ArrowUpDown size={18} aria-hidden="true" />翻转棋盘
            </button>
            {detailed ? (
              <button className="replay-return" onClick={() => setSearchParams(requestedSide ? { side: requestedSide } : {})}>
                <Undo2 size={18} aria-hidden="true" />返回概览
              </button>
            ) : (
              <button onClick={exportPgn}>导出棋谱</button>
            )}
          </div>
          <div className="muted">第 {ply} / {data.moves.length} 步</div>
        </aside>
      </div>
    </div>
  );
}
