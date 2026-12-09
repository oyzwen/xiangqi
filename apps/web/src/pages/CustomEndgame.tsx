import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lightbulb, Undo2 } from 'lucide-react';
import { Color, opposite } from '@xq/core';
import { LEVELS, Level } from '@xq/engine';
import { Board, MOVE_ANIMATION_MS } from '../components/Board';
import { BoardEditor } from '../components/BoardEditor';
import { EngineStatus, useEngineReady } from '../components/EngineLoader';
import { MoreMenu } from '../components/MoreMenu';
import { MoveList } from '../components/MoveList';
import { PageHeader } from '../components/PageHeader';
import { PlayerBar } from '../components/PlayerBar';
import { ResultDialog } from '../components/ResultDialog';
import { useMyAvatar } from '../lib/avatar';
import { initialEditorState } from '../lib/customPosition';
import { newId } from '../lib/db';
import { getEngine } from '../lib/engine';
import { exportPgn } from '../lib/exportPgn';
import { saveLocalRecord } from '../lib/saveRecord';
import { sound } from '../lib/sound';
import { useGame } from '../lib/useGame';

const DEFAULT_CUSTOM_LEVEL_ID = 5;

function loadCustomLevel(): number {
  const saved = Number(localStorage.getItem('xq.customAiLevel'));
  return LEVELS.some((l) => l.id === saved) ? saved : DEFAULT_CUSTOM_LEVEL_ID;
}

export function CustomEndgame() {
  const engine = useEngineReady();
  const [editorState, setEditorState] = useState<{ board: Int8Array; turn: Color }>(() => initialEditorState());
  const [battleFen, setBattleFen] = useState<string | null>(null);

  if (battleFen === null) {
    return (
      <div className="page custom-editor-page">
        <PageHeader title="编辑棋盘" />
        <BoardEditor
          board={editorState.board}
          turn={editorState.turn}
          onChange={(board, turn) => setEditorState({ board, turn })}
          onStart={(fen) => setBattleFen(fen)}
        />
      </div>
    );
  }

  if (!engine.ready) return <EngineStatus {...engine} fullPage />;

  return <CustomBattle key={battleFen} startFen={battleFen} onEdit={() => setBattleFen(null)} />;
}

function CustomBattle({ startFen, onEdit }: { startFen: string; onEdit: () => void }) {
  const nav = useNavigate();
  const startTurn: Color = startFen.split(' ')[1] === 'b' ? 'b' : 'r';
  const { game, version, move, undo, reset, refresh } = useGame(startFen);
  const myAvatar = useMyAvatar();

  const [aiSide, setAiSide] = useState<Color>(startTurn);
  const [levelId, setLevelId] = useState<number>(loadCustomLevel);
  const [flipped, setFlipped] = useState<boolean>(() => startTurn === 'r');
  const [thinking, setThinking] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [hintBusy, setHintBusy] = useState(false);
  const [evalNote, setEvalNote] = useState<string | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMoves, setSavedMoves] = useState<string | null>(null);

  const recordId = useRef(newId());
  const epoch = useRef(0);
  const hintEpoch = useRef(0);
  const saved = useRef(false);

  const level: Level = LEVELS.find((l) => l.id === levelId) ?? LEVELS[DEFAULT_CUSTOM_LEVEL_ID - 1];
  const humanSide = opposite(aiSide);

  useEffect(() => {
    void getEngine().newGame();
    return () => {
      epoch.current++;
      hintEpoch.current++;
    };
  }, []);

  // 轮到电脑走棋时调用 Pikafish 引擎搜索
  useEffect(() => {
    if (game.over || game.turn !== aiSide) return;
    const my = ++epoch.current;
    const searchingSide = aiSide;
    setThinking(true);
    setError(null);
    const t0 = Date.now();
    const minDelay = game.history.at(-1)?.color === opposite(searchingSide) ? MOVE_ANIMATION_MS + 250 : 300;

    const search =
      level.tolerance <= 0
        ? getEngine()
            .analyze(game.startFen, game.moves(), {
              depth: level.depth,
              movetime: level.movetime,
              multipv: level.multipv,
            })
            .then((res) => ({ bestmove: res.bestmove, mate: res.lines[0]?.mate ?? null }))
        : getEngine()
            .bestMove(game.startFen, game.moves(), level)
            .then((bestmove) => ({ bestmove, mate: null as number | null }));

    search
      .then(async ({ bestmove, mate }) => {
        const wait = minDelay - (Date.now() - t0);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (my !== epoch.current) return;
        if (mate !== null && mate !== 0) {
          const winnerSide = mate > 0 ? searchingSide : opposite(searchingSide);
          setEvalNote(`引擎评估：${winnerSide === 'r' ? '红方' : '黑方'} ${Math.abs(mate)} 步杀`);
        } else {
          setEvalNote(null);
        }
        if (!bestmove || !move(bestmove)) {
          setError(`引擎给出无效着法：${bestmove}`);
        }
      })
      .catch((e: Error) => {
        if (my === epoch.current) setError(e.message);
      })
      .finally(() => {
        if (my === epoch.current) setThinking(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, aiSide, level.id]);

  // 终局后弹出结算并保存本地棋谱
  useEffect(() => {
    if (game.result && !saved.current) {
      saved.current = true;
      const timer = setTimeout(() => setShowResult(true), game.result?.reason === 'checkmate' ? MOVE_ANIMATION_MS : 0);
      if (game.result.reason !== 'checkmate') {
        if (game.result.winner === humanSide) sound.win();
        else if (game.result.winner === aiSide) sound.lose();
      }
      const names = {
        r: aiSide === 'r' ? `电脑·${level.name}` : '我',
        b: aiSide === 'b' ? `电脑·${level.name}` : '我',
      };
      void saveLocalRecord(game, 'custom', names.r, names.b, `残局破解（${level.name}）`, recordId.current, humanSide);
      return () => clearTimeout(timer);
    }
  }, [game.result, game, humanSide, aiSide, level.name]);

  const switchAiSide = (nextAi: Color) => {
    setFlipped(nextAi === 'r');
    if (nextAi === aiSide) return;
    epoch.current++;
    hintEpoch.current++;
    setThinking(false);
    setHint(null);
    setHintBusy(false);
    setError(null);
    setEvalNote(null);
    setAiSide(nextAi);
  };

  const changeLevel = (nextId: number) => {
    setLevelId(nextId);
    localStorage.setItem('xq.customAiLevel', String(nextId));
  };

  const canUndo =
    game.history.length > 0 &&
    !(game.history.length === 1 && game.turn === humanSide && startTurn === aiSide);

  const takeBack = () => {
    if (!canUndo) return;
    epoch.current++;
    hintEpoch.current++;
    setThinking(false);
    setHint(null);
    setHintBusy(false);
    setEvalNote(null);
    setShowResult(false);
    const n = game.turn === humanSide ? 2 : 1;
    undo(Math.min(n, game.history.length));
    saved.current = false;
  };

  const askHint = async () => {
    if (hintBusy || game.over || game.turn !== humanSide || thinking) return;
    const req = ++hintEpoch.current;
    setHintBusy(true);
    setHint(null);
    try {
      const res = await getEngine().analyze(game.startFen, game.moves(), { movetime: 1000, multipv: 1 });
      if (req === hintEpoch.current && res.bestmove) {
        setHint(res.bestmove);
        const mate = res.lines[0]?.mate;
        if (mate !== null && mate !== undefined && mate !== 0) {
          const winnerSide = mate > 0 ? humanSide : aiSide;
          setEvalNote(`引擎提示：${winnerSide === 'r' ? '红方' : '黑方'} ${Math.abs(mate)} 步杀`);
        }
      }
    } catch (e) {
      if (req === hintEpoch.current) setError((e as Error).message);
    } finally {
      if (req === hintEpoch.current) setHintBusy(false);
    }
  };

  const restart = () => {
    epoch.current++;
    hintEpoch.current++;
    saved.current = false;
    setThinking(false);
    setHint(null);
    setHintBusy(false);
    setEvalNote(null);
    setError(null);
    setShowResult(false);
    setFlipped(aiSide === 'r');
    recordId.current = newId();
    setSavedMoves(null);
    reset(startFen);
    void getEngine().newGame();
  };

  const resign = () => {
    if (!confirm('确定认输吗？')) return;
    epoch.current++;
    hintEpoch.current++;
    setThinking(false);
    game.finish({ winner: aiSide, reason: 'resign' });
    refresh();
  };

  const moveSignature = game.moves().join(' ');
  const redName = aiSide === 'r' ? `电脑·${level.name}` : '我';
  const blackName = aiSide === 'b' ? `电脑·${level.name}` : '我';

  const saveRecord = async () => {
    try {
      await exportPgn(game, `残局破解（${level.name}）`, redName, blackName);
      await saveLocalRecord(game, 'custom', redName, blackName, `残局破解（${level.name}）`, recordId.current, humanSide);
      setSavedMoves(moveSignature);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError(`导出棋谱失败：${(e as Error).message}`);
    }
  };

  const top: Color = flipped ? 'r' : 'b';
  const bottom: Color = opposite(top);
  const playerBar = (c: Color) => {
    const isAi = c === aiSide;
    return (
      <PlayerBar
        color={c}
        name={isAi ? `电脑·${level.name}` : '我'}
        avatar={isAi ? null : myAvatar}
        active={!game.over && game.turn === c}
      />
    );
  };

  const statusText = game.over
    ? '对局结束'
    : thinking
      ? `电脑（${aiSide === 'r' ? '红方' : '黑方'}）思考中…`
      : evalNote ?? (game.turn === 'r' ? '轮到红方走棋' : '轮到黑方走棋');

  return (
    <div className="page game-page play-page ai-game custom-battle">
      <PageHeader title="残局破解" />
      <div className="game-layout">
        <div className="board-wrap">
          <Board
            pos={game.pos}
            movable={!game.over && game.turn === humanSide && !thinking ? humanSide : null}
            flipped={flipped}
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
          {playerBar(top)}
          <div className="custom-ai-controls">
            <div className="custom-ai-row">
              <span className="custom-ai-label">电脑执子</span>
              <div className="seg custom-side-seg" role="group" aria-label="电脑执子">
                <button
                  type="button"
                  className={aiSide === 'r' ? 'on red' : ''}
                  aria-pressed={aiSide === 'r'}
                  onClick={() => switchAiSide('r')}
                >
                  电脑执红
                </button>
                <button
                  type="button"
                  className={aiSide === 'b' ? 'on black' : ''}
                  aria-pressed={aiSide === 'b'}
                  onClick={() => switchAiSide('b')}
                >
                  电脑执黑
                </button>
              </div>
            </div>
            <div className="custom-ai-row">
              <label className="custom-ai-label" htmlFor="custom-ai-level">引擎强度</label>
              <select
                id="custom-ai-level"
                className="custom-level-select"
                value={level.id}
                onChange={(e) => changeLevel(Number(e.target.value))}
              >
                {LEVELS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}（{l.desc}）
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="status">{statusText}</div>
          {error && <div className="error">{error}</div>}
          <MoveList history={game.history} blackFirst={startTurn === 'b'} />
          <div className="actions ai-actions">
            <button
              className="hint-button"
              onClick={() => void askHint()}
              disabled={game.over || game.turn !== humanSide || thinking || hintBusy}
            >
              <Lightbulb size={18} aria-hidden="true" />
              提示
            </button>
            <button className="icon-label-button undo-button" onClick={takeBack} disabled={!canUndo}>
              <Undo2 size={18} aria-hidden="true" />
              悔棋
            </button>
            <MoreMenu>
              <button onClick={onEdit}>编辑棋盘</button>
              <button onClick={restart}>重置局面</button>
              <button onClick={() => setFlipped((f) => !f)}>翻转棋盘</button>
              <button onClick={() => void saveRecord()} disabled={game.history.length === 0}>
                {savedMoves === moveSignature ? '棋谱已导出' : '导出棋谱'}
              </button>
              <button onClick={resign} disabled={game.over}>认输</button>
            </MoreMenu>
          </div>
          {playerBar(bottom)}
        </aside>
      </div>
      {showResult && game.result && (
        <ResultDialog
          result={game.result}
          me={humanSide}
          onClose={() => setShowResult(false)}
          matchupActions={{
            red: redName,
            black: blackName,
            redAvatar: aiSide === 'r' ? null : myAvatar,
            blackAvatar: aiSide === 'b' ? null : myAvatar,
            onRematch: restart,
            onReplay: () => {
              void saveLocalRecord(game, 'custom', redName, blackName, `残局破解（${level.name}）`, recordId.current, humanSide)
                .then(() => nav(`/replay/local/${recordId.current}`))
                .catch((e: Error) => setError(`打开复盘失败：${e.message}`));
            },
          }}
        />
      )}
    </div>
  );
}
