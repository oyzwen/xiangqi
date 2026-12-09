import { Link } from 'react-router-dom';
import { BISHOP } from '@xq/core';
import { PieceIcon } from '../components/Board';
import { PUZZLES, loadSolvedPuzzles } from '../lib/puzzles';

export function Home() {
  const solvedCount = loadSolvedPuzzles().size;
  const entries = [
    { to: '/ai', title: '人机对战', desc: '六档难度，离线可用' },
    { to: '/lobby', title: '在线对局', desc: '随机匹配 · 好友房间' },
    { to: '/puzzles', title: '残局闯关', desc: solvedCount > 0 ? `已通关 ${solvedCount} / ${PUZZLES.length} 关` : `精选杀棋 · 共 ${PUZZLES.length} 关` },
    { to: '/custom', title: '残局破解', desc: 'AI破解自定义残局' },
    { to: '/records', title: '棋谱复盘', desc: '回看对局 · 引擎分析' },
    { to: '/profile', title: '我的', desc: '账号 · 等级分 · 战绩' },
  ];

  return (
    <div className="page home">
      <div className="logo">
        <PieceIcon color="r" type={BISHOP} theme="horn" className="logo-piece" label="牛角红相棋子" />
        <div>
          <h1 className="brand-name">文哥象棋</h1>
          <p className="muted">中国象棋 · 在线对局与人机对战</p>
        </div>
      </div>
      <nav className="home-grid">
        {entries.map((e) => (
          <Link key={e.to} to={e.to} className="home-card">
            <strong>{e.title}</strong>
            <span>{e.desc}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
