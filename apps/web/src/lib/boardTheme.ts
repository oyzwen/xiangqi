import { create } from 'zustand';

export type BoardTheme = 'wood' | 'horn' | 'jade';

interface BoardThemeState {
  theme: BoardTheme;
  setTheme(theme: BoardTheme): void;
}

export const useBoardTheme = create<BoardThemeState>((set) => ({
  theme: localStorage.getItem('xq.boardTheme') === 'wood' ? 'wood'
    : localStorage.getItem('xq.boardTheme') === 'jade' ? 'jade' : 'horn',
  setTheme(theme) {
    localStorage.setItem('xq.boardTheme', theme);
    set({ theme });
  },
}));
