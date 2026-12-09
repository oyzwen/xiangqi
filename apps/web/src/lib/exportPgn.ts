import { Game, toPgn } from '@xq/core';

type FilePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{ createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }> }>;
};

export async function exportPgn(game: Game, title: string, red: string, black: string) {
  const filename = `${red}_vs_${black}.pgn`.replace(/[\\/:*?"<>|]/g, '_');
  const content = toPgn(game, { Event: title, Red: red, Black: black });
  const picker = (window as FilePickerWindow).showSaveFilePicker;

  if (picker) {
    const file = await picker.call(window, {
      suggestedName: filename,
      types: [{ description: '象棋棋谱', accept: { 'application/x-chess-pgn': ['.pgn'] } }],
    });
    const writable = await file.createWritable();
    await writable.write(content);
    await writable.close();
    return;
  }

  const url = URL.createObjectURL(new Blob([content], { type: 'application/x-chess-pgn;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
