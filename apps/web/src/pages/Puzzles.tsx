import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Lightbulb, Swords, Undo2 } from 'lucide-react';
import { RESULT_TEXT } from '@xq/core';
import { Board, MOVE_ANIMATION_MS } from '../components/Board';
import { MoveList } from '../components/MoveList';
import { PageHeader } from '../components/PageHeader';
import { EngineStatus, useEngineReady } from '../components/EngineLoader';
import { getEngine } from '../lib/engine';
import { useGame } from '../lib/useGame';
import { sound } from '../lib/sound';
import {
  PUZZLES,
  type Puzzle,
  isMateWithinRemaining,
  isPuzzleUnlocked,
  loadSolvedPuzzles,
  markPuzzleSolved,
  nextChallengePuzzleId,
} from '../lib/puzzles';

type Phase = 'play' | 'checking' | 'replying' | 'wrong' | 'solved';
const TURN_PROMPT = '红方走棋';

export function Puzzles() {
  const { id } = useParams();
  const [solved, setSolved] = useState<Set<number>>(() => loadSolvedPuzzles());

  const handleSolved = useCallback((puzzleId: number) => {
    setSolved(markPuzzleSolved(puzzleId));
  }, []);

  if (id !== undefined) {
    const numId = Number(id);
    const puzzle = Number.isInteger(numId) ? PUZZLES.find((p) => p.id === numId) : undefined;
    return <PuzzleStage key={id} puzzle={puzzle} solved={solved} onSolved={handleSolved} />;
  }

  return <PuzzleList solved={solved} />;
}

function PuzzleList({ solved }: { solved: Set<number> }) {
  const nextId = useMemo(() => nextChallengePuzzleId(solved), [solved]);
  const pct = PUZZLES.length ? Math.round((solved.size / PUZZLES.length) * 100) : 0;

  return (
    <div className="page puzzle-list-page">
      <PageHeader title="残局闯关" />
      <div className="card puzzle-summary">
        <div className="puzzle-summary-head">
          <strong>闯关进度</strong>
          <span className="muted">已通关 {solved.size} / {PUZZLES.length} 关（{pct}%）</span>
        </div>
        <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="puzzle-grid">
        {PUZZLES.map((p) => {
          const done = solved.has(p.id);
          const unlocked = isPuzzleUnlocked(p.id, solved);
          const current = !done && p.id === nextId;
          const cls = ['puzzle-cell', done ? 'done' : '', !unlocked ? 'locked' : '', current ? 'current' : ''].filter(Boolean).join(' ');
          const content = (
            <>
              <div className="puzzle-cell-title"><span className="puzzle-cell-number">{p.id}</span>·{p.title}</div>
              {!done && (
                <div className="puzzle-cell-state">
                  {!unlocked ? '未解锁' : current ? '当前挑战' : '可挑战'}
                </div>
              )}
            </>
          );
          return unlocked ? (
            <Link key={p.id} to={`/puzzles/${p.id}`} className={cls} data-level={p.id} aria-label={`第 ${p.id} 关，${p.title}${done ? '，已通关' : ''}`}>
              {content}
            </Link>
          ) : (
            <button key={p.id} type="button" disabled className={cls} data-level={p.id} aria-label={`第 ${p.id} 关，${p.title}，未解锁`}>
              {content}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PuzzleStage({
  puzzle,
  solved,
  onSolved,
}: {
  puzzle: Puzzle | undefined;
  solved: Set<number>;
  onSolved: (id: number) => void;
}) {
  const engine = useEngineReady();
  const nav = useNavigate();

  if (!engine.ready) return <EngineStatus {...engine} fullPage />;

  if (!puzzle) {
    return (
      <div className="page">
        <PageHeader title="残局闯关" backTo="/puzzles" backLabel="‹ 关卡" />
        <div className="card">
          <p>找不到指定的残局关卡。</p>
          <button className="primary" onClick={() => nav('/puzzles')}>返回关卡列表</button>
        </div>
      </div>
    );
  }

  if (!isPuzzleUnlocked(puzzle.id, solved)) {
    const nextId = nextChallengePuzzleId(solved);
    return (
      <div className="page">
        <PageHeader title={`第 ${puzzle.id} 关`} backTo="/puzzles" backLabel="‹ 关卡" />
        <div className="card">
          <h3>尚未解锁</h3>
          <p className="muted">请先通关前置关卡后再来挑战第 {puzzle.id} 关。</p>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="primary" onClick={() => nav(`/puzzles/${nextId}`)}>前往第 {nextId} 关</button>
            <button onClick={() => nav('/puzzles')}>返回关卡列表</button>
          </div>
        </div>
      </div>
    );
  }

  return <PuzzleBoard key={puzzle.id} puzzle={puzzle} solved={solved} onSolved={onSolved} />;
}

function PuzzleBoard({
  puzzle,
  solved,
  onSolved,
}: {
  puzzle: Puzzle;
  solved: Set<number>;
  onSolved: (id: number) => void;
}) {
  const nav = useNavigate();
  const { game, move, undo, reset } = useGame(puzzle.fen);
  const [phase, setPhase] = useState<Phase>('play');
  const [hint, setHint] = useState<string | null>(null);
  const [hintBusy, setHintBusy] = useState(false);
  const [usedHint, setUsedHint] = useState(false);
  const [feedback, setFeedback] = useState(TURN_PROMPT);
  const [feedbackTone, setFeedbackTone] = useState<'normal' | 'error' | 'ok'>('normal');
  const [error, setError] = useState<string | null>(null);
  const [showResult, setShowResult] = useState(false);

  const epoch = useRef(0);
  const timerRef = useRef<number | null>(null);
  const offScriptRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      fn();
    }, ms);
  }, [clearTimer]);

  useEffect(() => {
    void getEngine().newGame();
    return () => {
      epoch.current++;
      clearTimer();
    };
  }, [clearTimer]);

  const title = `${puzzle.title}（${puzzle.source}）`;

  const askHint = async () => {
    if (phase !== 'play' || hintBusy) return;
    const my = epoch.current;
    setError(null);
    if (!offScriptRef.current && game.history.length < puzzle.solution.length) {
      setHint(puzzle.solution[game.history.length]);
      setUsedHint(true);
      return;
    }
    setHintBusy(true);
    try {
      const remaining = Math.max(1, puzzle.mateIn - Math.floor(game.history.length / 2));
      const r = await getEngine().analyze(game.startFen, game.moves(), { depth: Math.min(20, Math.max(12, remaining * 2 + 2)) });
      if (my !== epoch.current) return;
      if (r.bestmove) {
        setHint(r.bestmove);
        setUsedHint(true);
      } else {
        setError('暂无可用提示');
      }
    } catch (e) {
      if (my === epoch.current) setError((e as Error).message);
    } finally {
      if (my === epoch.current) setHintBusy(false);
    }
  };

  const revertWrongMove = (my: number, msg: string, minWait = 850) => {
    sound.wrong();
    setPhase('wrong');
    setFeedbackTone('error');
    setFeedback(msg);
    schedule(() => {
      if (my !== epoch.current) return;
      undo(1);
      setPhase('play');
      setFeedbackTone('normal');
      setFeedback(TURN_PROMPT);
    }, minWait);
  };

  const handleMove = (uci: string) => {
    if (phase !== 'play') return;
    const my = ++epoch.current;
    clearTimer();
    setHint(null);
    setHintBusy(false);
    setError(null);

    const plyBefore = game.history.length;
    const rec = move(uci);
    if (!rec) return;

    if (game.result) {
      if (game.result.winner === 'r') {
        setPhase('solved');
        setFeedbackTone('ok');
        setFeedback(game.result.reason === 'checkmate' ? '闯关成功！绝杀！' : '闯关成功！困毙获胜！');
        onSolved(puzzle.id);
        if (game.result.reason !== 'checkmate') sound.win();
        schedule(
          () => {
            if (my === epoch.current) setShowResult(true);
          },
          game.result.reason === 'checkmate' ? MOVE_ANIMATION_MS : 200,
        );
        return;
      }
      revertWrongMove(my, game.result.winner === 'b' ? '触发长将判负，请换一种走法' : '形成和棋，未能绝杀，再试试');
      return;
    }

    const redMovesPlayed = Math.ceil(game.history.length / 2);
    const remainingRed = puzzle.mateIn - redMovesPlayed;
    if (remainingRed <= 0) {
      revertWrongMove(my, '这步未能绝杀，再试试');
      return;
    }

    if (!offScriptRef.current && uci === puzzle.solution[plyBefore]) {
      const reply = puzzle.solution[plyBefore + 1];
      setPhase('replying');
      setFeedbackTone('normal');
      setFeedback('黑方应招中…');
      schedule(() => {
        if (my !== epoch.current) return;
        move(reply);
        setPhase('play');
        setFeedbackTone('normal');
        setFeedback(TURN_PROMPT);
      }, MOVE_ANIMATION_MS + 100);
      return;
    }

    setPhase('checking');
    setFeedbackTone('normal');
    setFeedback('检验招法中…');
    const t0 = Date.now();
    getEngine()
      .analyze(game.startFen, game.moves(), { depth: Math.min(20, Math.max(12, remainingRed * 2 + 2)) })
      .then((res) => {
        if (my !== epoch.current) return;
        const best = res.lines[0];
        if (isMateWithinRemaining(best?.mate, remainingRed) && res.bestmove) {
          offScriptRef.current = true;
          setPhase('replying');
          setFeedbackTone('normal');
          setFeedback('好棋！黑方应招中…');
          const wait = Math.max(0, MOVE_ANIMATION_MS + 100 - (Date.now() - t0));
          schedule(() => {
            if (my !== epoch.current) return;
            if (!move(res.bestmove!)) {
              setError(`引擎给出无效着法：${res.bestmove}`);
              undo(1);
              setPhase('play');
              setFeedback(TURN_PROMPT);
              return;
            }
            setPhase('play');
            setFeedbackTone('normal');
            setFeedback(TURN_PROMPT);
          }, wait);
        } else {
          const wait = Math.max(250, 800 - (Date.now() - t0));
          revertWrongMove(my, '这步不能完成绝杀，再想想', wait);
        }
      })
      .catch((e: Error) => {
        if (my !== epoch.current) return;
        undo(1);
        setPhase('play');
        setFeedbackTone('normal');
        setFeedback(TURN_PROMPT);
        setError(e.message);
      });
  };

  return (
    <div className="page game-page puzzle-game">
      <PageHeader title={`第 ${puzzle.id} 关 · ${puzzle.title}`} backTo="/puzzles" backLabel="‹ 关卡" />

      <div className="game-layout">
        <div className="board-wrap">
          <Board
            pos={game.pos}
            movable={phase === 'play' ? 'r' : null}
            lastMove={game.lastMove()}
            hint={hint}
            onMove={handleMove}
          />
        </div>

        <aside className="side">
          <div className="puzzle-meta">
            <span className="tag">{puzzle.source} · 红先</span>
            {solved.has(puzzle.id) && <span className="puzzle-solved-badge">已通关</span>}
          </div>
          <div className={`puzzle-feedback ${feedbackTone}`}>{feedback}</div>
          {error && <div className="error">{error}</div>}
          <MoveList history={game.history} />
          <div className="actions puzzle-actions">
            <button className="hint-button" onClick={() => void askHint()} disabled={phase !== 'play' || hintBusy}>
              <Lightbulb size={18} aria-hidden="true" />提示
            </button>
            <button className="icon-label-button" onClick={() => nav('/puzzles')}>
              <Undo2 size={18} aria-hidden="true" />
              返回列表
            </button>
          </div>
        </aside>
      </div>

      {showResult && phase === 'solved' && game.result && (
        <div className="modal-mask checkmate-mask" onClick={() => setShowResult(false)}>
          <div className="modal checkmate-modal" onClick={(e) => e.stopPropagation()}>
            <div className="checkmate-content">
              <div className="checkmate-reveal">
                <Swords size={48} strokeWidth={1.8} aria-hidden="true" />
                <h2>第 {puzzle.id} 关通关！</h2>
                <span className="muted">
                  {puzzle.title}（{puzzle.source}）· {RESULT_TEXT[game.result.reason]} · {usedHint ? '提示辅助' : '独立破解'}
                </span>
              </div>
              <div className="checkmate-actions online-result-actions">
                <button className="primary" onClick={() => nav(`/puzzles/${nextChallengePuzzleId(solved)}`)}>挑战下一关</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
