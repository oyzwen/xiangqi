import { Color, GameResult, RESULT_TEXT } from '@xq/core';
import { Clock, Crown, Flag, Swords } from 'lucide-react';

interface Props {
  result: GameResult;
  /** 玩家执哪方；用于显示"你赢了/你输了"，null 表示旁观或本地双人 */
  me?: Color | null;
  extra?: React.ReactNode;
  onClose: () => void;
  actions?: React.ReactNode;
  matchupActions?: {
    red: string;
    black: string;
    redAvatar?: string | null;
    blackAvatar?: string | null;
    onRematch: () => void;
    rematchDisabled?: boolean;
    onReplay: () => void;
    onReturnToLobby?: () => void;
  };
}

export function resultTitle(result: GameResult, me?: Color | null) {
  if (!result.winner) return '和棋';
  if (me) return result.winner === me ? '你赢了' : '你输了';
  return result.winner === 'r' ? '红方胜' : '黑方胜';
}

export function PlayerMatchup({
  red,
  black,
  redAvatar,
  blackAvatar,
  winner,
}: {
  red: string;
  black: string;
  redAvatar?: string | null;
  blackAvatar?: string | null;
  winner: Color | null;
}) {
  return (
    <div className="checkmate-players">
      {(['r', 'b'] as const).map((color) => {
        const avatar = color === 'r' ? redAvatar : blackAvatar;
        return (
          <div className={`checkmate-player ${color}`} key={color}>
            <span className={`checkmate-avatar ${color}${avatar ? ' has-image' : ''}`} aria-hidden="true">
              {avatar ? <img src={avatar} alt="" /> : <span>{color === 'r' ? '帥' : '將'}</span>}
              {winner === color && <Crown className="checkmate-crown" size={25} fill="currentColor" />}
            </span>
            <span className="checkmate-name">{color === 'r' ? red : black}</span>
          </div>
        );
      })}
      <span className="checkmate-vs" aria-hidden="true">VS</span>
    </div>
  );
}

export function ResultDialog({ result, me, extra, onClose, actions, matchupActions }: Props) {
  const checkmate = result.reason === 'checkmate';
  const onReturnToLobby = matchupActions?.onReturnToLobby;
  const showMatchup = matchupActions;
  const timeout = result.reason === 'timeout' || result.reason === 'abandon';
  return (
    <div className={`modal-mask ${showMatchup ? 'checkmate-mask' : ''}`} onClick={onClose}>
      <div className={`modal ${showMatchup ? 'checkmate-modal' : ''}`} onClick={(e) => e.stopPropagation()}>
        {showMatchup ? (
          <div className="checkmate-content">
            <div className="checkmate-reveal">
              {checkmate && <Swords size={48} strokeWidth={1.8} aria-hidden="true" />}
              {timeout && <Clock size={48} strokeWidth={1.8} aria-hidden="true" />}
              {result.reason === 'resign' && <Flag className="result-flag" size={48} strokeWidth={1.8} fill="white" aria-hidden="true" />}
              <h2>{checkmate ? '绝杀！' : resultTitle(result, me)}</h2>
              {!checkmate && <span className="muted">{timeout ? '超时判负' : RESULT_TEXT[result.reason]}</span>}
            </div>
            <PlayerMatchup
              red={matchupActions.red}
              black={matchupActions.black}
              redAvatar={matchupActions.redAvatar}
              blackAvatar={matchupActions.blackAvatar}
              winner={result.winner}
            />
            {extra}
            <div className={`checkmate-actions ${onReturnToLobby ? 'online-result-actions' : ''}`}>
              <button className={onReturnToLobby ? undefined : 'primary'} disabled={matchupActions.rematchDisabled} onClick={matchupActions.onRematch}>再来一局</button>
              <button className={onReturnToLobby ? 'primary' : undefined} onClick={matchupActions.onReplay}>复盘</button>
              {onReturnToLobby && <button onClick={onReturnToLobby}>返回大厅</button>}
            </div>
          </div>
        ) : (
          <>
            <h2>{resultTitle(result, me)}</h2>
            <p className="muted">{RESULT_TEXT[result.reason]}</p>
            {extra}
            <div className="modal-actions">
              {actions}
              <button onClick={onClose}>关闭</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
