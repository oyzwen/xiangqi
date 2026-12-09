import { Game, resultToPgn, type Color } from '@xq/core';
import { newId, records } from './db';

/** 对局结束后存入本地棋谱库 */
export async function saveLocalRecord(
  game: Game,
  kind: string,
  red: string,
  black: string,
  title?: string,
  id = newId(),
  viewerSide?: Color,
  playerIds?: { redId?: string; blackId?: string },
) {
  if (game.history.length === 0 && (kind !== 'online' || !game.over)) return;
  await records.put({
    id,
    kind,
    title: title ?? `${red} vs ${black}`,
    red,
    black,
    redId: playerIds?.redId,
    blackId: playerIds?.blackId,
    startFen: game.startFen,
    moves: game.moves(),
    result: resultToPgn(game.result),
    reason: game.result?.reason,
    viewerSide,
    createdAt: Date.now(),
  });
}
