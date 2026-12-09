import { useCallback, useMemo, useReducer, useRef } from 'react';
import { Game, INITIAL_FEN, MoveRecord } from '@xq/core';
import { playMoveSound } from './sound';

/** 把可变的 core.Game 包成 React 状态：每次变化 bump 一个版本号 */
export function useGame(fen: string = INITIAL_FEN) {
  const ref = useRef<Game | null>(null);
  if (!ref.current) ref.current = new Game(fen);
  const [version, bump] = useReducer((x: number) => x + 1, 0);

  const move = useCallback((uci: string, withSound = true): MoveRecord | null => {
    const rec = ref.current!.move(uci);
    if (rec) {
      if (withSound) playMoveSound(rec, ref.current!.result?.reason === 'checkmate');
      bump();
    }
    return rec;
  }, []);

  const undo = useCallback((n = 1) => {
    for (let i = 0; i < n; i++) ref.current!.undo();
    bump();
  }, []);

  const reset = useCallback((newFen: string = INITIAL_FEN, moves: string[] = []) => {
    ref.current = Game.fromMoves(newFen, moves);
    bump();
  }, []);

  const refresh = useCallback(() => bump(), []);

  const game = ref.current;
  return useMemo(
    () => ({ game, version, move, undo, reset, refresh }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game, version],
  );
}
