import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { parsePgn, resultToPgn } from '@xq/core';
import { PageHeader } from '../components/PageHeader';
import { LocalRecord, newId, records } from '../lib/db';

const ALLOWED_KINDS = new Set(['ai', 'online']);
const KIND: Record<string, string> = { ai: '人机', online: '在线' };
const RESULT: Record<string, string> = { '1-0': '红胜', '0-1': '黑胜', '1/2-1/2': '和棋', '*': '未完' };
const PAGE_SIZE = 10;

export function Records() {
  const [list, setList] = useState<LocalRecord[]>([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nav = useNavigate();

  const load = () =>
    records.list().then((all) => setList(all.filter((item) => ALLOWED_KINDS.has(item.kind))));
  useEffect(() => {
    void load();
  }, []);

  const visibleList = list.slice(0, visibleCount);
  const hasMore = visibleCount < list.length;

  const importPgn = async (file: File) => {
    setError(null);
    try {
      const text = await file.text();
      const { headers, game } = parsePgn(text);
      const id = newId();
      await records.put({
        id,
        kind: 'import',
        title: headers.Event || file.name.replace(/\.\w+$/, ''),
        red: headers.Red || '红方',
        black: headers.Black || '黑方',
        startFen: game.startFen,
        moves: game.moves(),
        result: headers.Result || resultToPgn(game.result),
        createdAt: Date.now(),
      });
      nav(`/replay/local/${id}`);
    } catch (e) {
      setError(`导入失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="棋谱"
        right={
          <>
            <button onClick={() => fileRef.current?.click()}>导入 PGN</button>
            <input
              ref={fileRef}
              type="file"
              accept=".pgn,.txt"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importPgn(f);
                e.target.value = '';
              }}
            />
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      <p className="muted">本机保存的人机对战与在线对局棋谱。</p>
      <div className="list">
        {list.length === 0 && <div className="muted">还没有棋谱，下完一局后会自动保存。</div>}
        {visibleList.map((r) => (
          <div key={r.id} className="list-item record-item">
            <span className="tag">{KIND[r.kind] ?? r.kind}</span>
            <Link to={`/replay/local/${r.id}`} className="grow record-summary">
              <span className="record-name red">
                {r.red}{r.result === '1-0' ? '（胜）' : ''}
              </span>
              <span className="muted"> vs </span>
              <span className="record-name black">
                {r.black}{r.result === '0-1' ? '（胜）' : ''}
              </span>
              <span className="muted">
                {' '}· {RESULT[r.result] ?? r.result} · {r.moves.length} 步 · {new Date(r.createdAt).toLocaleString()}
              </span>
            </Link>
            <button
              className="record-delete"
              onClick={async () => {
                if (!confirm('删除这份棋谱？')) return;
                await records.remove(r.id);
                void load();
              }}
            >
              删除
            </button>
          </div>
        ))}
      </div>
      {hasMore && (
        <div className="records-more">
          <button type="button" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
            显示更多
          </button>
        </div>
      )}
    </div>
  );
}
