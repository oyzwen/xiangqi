import { useEffect, useRef } from 'react';
import type { MoveRecord } from '@xq/core';

interface Props {
  history: MoveRecord[];
  /** 高亮第几步（1 起）；复盘时用 */
  current?: number;
  onSelect?: (ply: number) => void;
  blackFirst?: boolean;
}

export function MoveList({ history, current, onSelect, blackFirst }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (current === undefined) {
      list.scrollTo({ left: list.scrollWidth, top: list.scrollHeight });
      return;
    }
    const active = list.querySelector<HTMLElement>('.mv.cur');
    if (!active) return;
    const listRect = list.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    list.scrollTop += activeRect.top - listRect.top - listRect.height / 2;
  }, [history.length, current]);

  const rows: { num: number; red?: [MoveRecord, number]; black?: [MoveRecord, number] }[] = [];
  let num = 1;
  history.forEach((h, i) => {
    if (i === 0 && blackFirst) rows.push({ num: num++, black: [h, i + 1] });
    else if (h.color === 'r') rows.push({ num: num++, red: [h, i + 1] });
    else {
      const last = rows[rows.length - 1];
      if (last && !last.black) last.black = [h, i + 1];
      else rows.push({ num: num++, black: [h, i + 1] });
    }
  });

  const cell = (x?: [MoveRecord, number]) =>
    x ? (
      <span className={`mv ${x[0].color === 'r' ? 'red' : 'black'} ${current === x[1] ? 'cur' : ''} ${onSelect ? 'clickable' : ''}`} onClick={() => onSelect?.(x[1])}>
        {x[0].notation}
      </span>
    ) : (
      <span className="mv">…</span>
    );

  return (
    <div className="move-list" ref={listRef}>
      {rows.map((r) => (
        <div key={r.num} className="move-row">
          <span className="num">{r.num}.</span>
          {cell(r.red)}
          {cell(r.black)}
        </div>
      ))}
    </div>
  );
}
