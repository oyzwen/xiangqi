import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lightbulb, Undo2 } from 'lucide-react';
import { Color, opposite } from '@xq/core';
import { LEVELS, Level } from '@xq/engine';
import { Board, MOVE_ANIMATION_MS } from '../components/Board';
import { MoveList } from '../components/MoveList';
import { MoreMenu } from '../components/MoreMenu';
import { PageHeader } from '../components/PageHeader';
import { PlayerBar } from '../components/PlayerBar';
import { ResultDialog } from '../components/ResultDialog';
import { EngineStatus, useEngineReady } from '../components/EngineLoader';
import { getEngine } from '../lib/engine';
import { useGame } from '../lib/useGame';
import { saveLocalRecord } from '../lib/saveRecord';
import { exportPgn } from '../lib/exportPgn';
import { useMyAvatar } from '../lib/avatar';
import { newId } from '../lib/db';
import { sound } from '../lib/sound';

interface Setup {
  level: Level;
  side: Color;
}

export function AiGame() {
  const engine = useEngineReady();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [pendingSetup, setPendingSetup] = useState<Setup | null>(null);
  const [startProgress, setStartProgress] = useState(0);
  const [level, setLevel] = useState(() => Number(localStorage.getItem('xq.aiLevel') ?? 3));
  const [side, setSide] = useState<Color | 'random'>('r');

  useEffect(() => {
    if (!pendingSetup) return;
    const started = performance.now();
    let frame = 0;
    const advance = (now: number) => {
      const progress = Math.min(1, (now - started) / 1400);
      setStartProgress(progress);
      if (progress < 1) frame = requestAnimationFrame(advance);
      else {
        setSetup(pendingSetup);
        setPendingSetup(null);
      }
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [pendingSetup]);

  if (!engine.ready) return <EngineStatus {...engine} fullPage />;
  if (pendingSetup) return <EngineStatus ready={false} error={null} progress={startProgress} downloading={false} fullPage />;

  if (!setup) {
    return (
      <div className="page">
        <PageHeader title="人机对战" />
        <div className="card">
          <h3>难度</h3>
          <div className="seg">
            {LEVELS.map((l) => (
              <button key={l.id} className={level === l.id ? 'on' : ''} onClick={() => setLevel(l.id)} title={l.desc}>
                {l.name}
              </button>
            ))}
          </div>
          <p className="muted">{LEVELS.find((l) => l.id === level)?.desc}</p>
          <h3>执子</h3>
          <div className="seg">
            <button className={side === 'r' ? 'on' : ''} onClick={() => setSide('r')}>执红先走</button>
            <button className={side === 'b' ? 'on' : ''} onClick={() => setSide('b')}>执黑后走</button>
            <button className={side === 'random' ? 'on' : ''} onClick={() => setSide('random')}>随机</button>
          </div>
          <div style={{ marginTop: 16 }}>
            <button
              className="primary"
              onClick={() => {
                localStorage.setItem('xq.aiLevel', String(level));
                setStartProgress(0);
                setPendingSetup({
                  level: LEVELS.find((l) => l.id === level)!,
                  side: side === 'random' ? (Math.random() < 0.5 ? 'r' : 'b') : side,
                });
              }}
            >
              开始对局
            </button>
          </div>
        </div>
      </div>
    );
  }
  return <AiBoard setup={setup} onExit={() => setSetup(null)} />;
}

function AiBoard({ setup, onExit }: { setup: Setup; onExit: () => void }) {
  const nav = useNavigate();
  const { game, version, move, undo, reset, refresh } = useGame();
  const myAvatar = useMyAvatar();
  const me = setup.side;
  const ai = opposite(me);
  const [thinking, setThinking] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [hintsLeft, setHintsLeft] = useState(3);
  const [undosLeft, setUndosLeft] = useState(3);
  const [hintBusy, setHintBusy] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMoves, setSavedMoves] = useState<string | null>(null);
  const recordId = useRef(newId());
  // 悔棋或重开后丢弃旧的搜索结果
  const epoch = useRef(0);
  const hintEpoch = useRef(0);
  const saved = useRef(false);

  useEffect(() => {
    void getEngine().newGame();
  }, []);

  // 轮到 AI 时搜索
  useEffect(() => {
    if (game.over || game.turn !== ai) return;
    const my = ++epoch.current;
    setThinking(true);
    const t0 = Date.now();
    const minDelay = game.history.at(-1)?.color === me ? MOVE_ANIMATION_MS + 300 : 400;
    getEngine()
      .bestMove(game.startFen, game.moves(), setup.level)
      .then(async (mv) => {
        const wait = minDelay - (Date.now() - t0);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (my !== epoch.current) return;
        if (!mv || !move(mv)) setError(`引擎给出无效着法：${mv}`);
      })
      .catch((e: Error) => my === epoch.current && setError(e.message))
      .finally(() => my === epoch.current && setThinking(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  useEffect(() => {
    if (game.result && !saved.current) {
      saved.current = true;
      const timer = setTimeout(() => setShowResult(true), game.result?.reason === 'checkmate' ? MOVE_ANIMATION_MS : 0);
      if (game.result.reason !== 'checkmate') {
        if (game.result.winner === me) sound.win();
        else if (game.result.winner === ai) sound.lose();
      }
      const names = { r: me === 'r' ? '我' : `电脑·${setup.level.name}`, b: me === 'b' ? '我' : `电脑·${setup.level.name}` };
      void saveLocalRecord(game, 'ai', names.r, names.b, `人机对战（${setup.level.name}）`, recordId.current, me);
      return () => clearTimeout(timer);
    }
  }, [game.result, game, me, ai, setup.level.name]);

  const takeBack = () => {
    if (undosLeft === 0 || game.history.length === 0 || (game.history.length === 1 && ai === 'r')) return;
    epoch.current++;
    hintEpoch.current++;
    setThinking(false);
    setHint(null);
    // 撤回到上一次轮到我走的局面
    const n = game.turn === me ? 2 : 1;
    undo(Math.min(n, game.history.length));
    setUndosLeft((count) => count - 1);
    saved.current = false;
  };

  const askHint = async () => {
    if (hintBusy || hintsLeft === 0) return;
    const request = ++hintEpoch.current;
    setHintBusy(true);
    setHint(null);
    try {
      const r = await getEngine().analyze(game.startFen, game.moves(), { depth: 12 });
      if (request === hintEpoch.current && r.bestmove) {
        setHint(r.bestmove);
        setHintsLeft((n) => n - 1);
      }
    } catch (e) {
      if (request === hintEpoch.current) setError((e as Error).message);
    } finally {
      if (request === hintEpoch.current) setHintBusy(false);
    }
  };

  const resign = () => {
    if (!confirm('确定认输吗？')) return;
    epoch.current++;
    hintEpoch.current++;
    setThinking(false);
    game.finish({ winner: ai, reason: 'resign' });
    refresh();
  };

  const restart = () => {
    epoch.current++;
    hintEpoch.current++;
    saved.current = false;
    setThinking(false);
    setHint(null);
    setHintBusy(false);
    setHintsLeft(3);
    setUndosLeft(3);
    recordId.current = newId();
    setSavedMoves(null);
    setShowResult(false);
    reset();
    void getEngine().newGame();
  };

  const top = opposite(me);
  const moveSignature = game.moves().join(' ');
  const saveRecord = async () => {
    try {
      const names = { r: me === 'r' ? '我' : `电脑·${setup.level.name}`, b: me === 'b' ? '我' : `电脑·${setup.level.name}` };
      await exportPgn(game, `人机对战（${setup.level.name}）`, names.r, names.b);
      await saveLocalRecord(game, 'ai', names.r, names.b, `人机对战（${setup.level.name}）`, recordId.current, me);
      setSavedMoves(moveSignature);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError(`导出棋谱失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="page game-page play-page ai-game">
      <PageHeader title={`人机对战 · ${setup.level.name}`} />
      <div className="game-layout">
        <div className="board-wrap">
          <Board
            pos={game.pos}
            movable={!game.over && game.turn === me && !thinking ? me : null}
            flipped={me === 'b'}
            lastMove={game.lastMove()}
            hint={hint}
            onMove={(u) => {
              hintEpoch.current++;
              setHint(null);
              setHintBusy(false);
              move(u);
            }}
          />
        </div>
        <aside className="side">
          <PlayerBar color={top} name={setup.level.name} active={!game.over && game.turn === top} />
          {error && <div className="error">{error}</div>}
          <MoveList history={game.history} />
          <div className="actions ai-actions">
            <button className="hint-button" onClick={askHint} disabled={game.over || game.turn !== me || thinking || hintBusy || hintsLeft === 0}>
              <Lightbulb size={18} aria-hidden="true" />提示 <span className="action-count" aria-label={`剩余 ${hintsLeft} 次`}>{hintsLeft}</span>
            </button>
            <button className="icon-label-button undo-button" onClick={takeBack} disabled={undosLeft === 0 || game.history.length === 0 || (game.history.length === 1 && ai === 'r')}>
              <Undo2 size={18} aria-hidden="true" />悔棋 <span className="action-count" aria-label={`剩余 ${undosLeft} 次`}>{undosLeft}</span>
            </button>
            <MoreMenu>
              <button onClick={() => void saveRecord()} disabled={game.history.length === 0}>
                {savedMoves === moveSignature ? '棋谱已导出' : '导出棋谱'}
              </button>
              <button onClick={resign} disabled={game.over}>认输</button>
              <button onClick={restart}>重新开始</button>
              <button onClick={onExit}>调整设置</button>
            </MoreMenu>
          </div>
          <PlayerBar color={me} name="我" avatar={myAvatar} active={!game.over && game.turn === me} />
        </aside>
      </div>
      {showResult && game.result && (
        <ResultDialog
          result={game.result}
          me={me}
          onClose={() => setShowResult(false)}
          matchupActions={{
            red: me === 'r' ? '我' : `电脑·${setup.level.name}`,
            black: me === 'b' ? '我' : `电脑·${setup.level.name}`,
            redAvatar: me === 'r' ? myAvatar : null,
            blackAvatar: me === 'b' ? myAvatar : null,
            onRematch: restart,
            onReplay: () => {
              const red = me === 'r' ? '我' : `电脑·${setup.level.name}`;
              const black = me === 'b' ? '我' : `电脑·${setup.level.name}`;
              void saveLocalRecord(game, 'ai', red, black, `人机对战（${setup.level.name}）`, recordId.current, me)
                .then(() => nav(`/replay/local/${recordId.current}`))
                .catch((e: Error) => setError(`打开复盘失败：${e.message}`));
            },
          }}
          actions={<button className="primary" onClick={restart}>再来一局</button>}
        />
      )}
    </div>
  );
}
