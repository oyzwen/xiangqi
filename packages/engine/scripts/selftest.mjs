// 在 Node 中加载 WASM 引擎做冒烟测试：node scripts/selftest.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'build');
const { default: createPikafish } = await import(path.join(dir, 'pikafish.js'));

const lines = [];
const mod = await createPikafish({
  locateFile: (f) => path.join(dir, f),
  print: (s) => lines.push(s),
  printErr: (s) => lines.push('ERR ' + s),
});
mod.FS.writeFile('/pikafish.nnue', readFileSync(path.join(dir, 'pikafish.nnue')));
const t0 = Date.now();
mod._xq_init();
const cmd = (c) => mod.ccall('xq_command', null, ['string'], [c]);
cmd('uci');
console.log(lines.filter((l) => l.startsWith('option') || l.startsWith('id') || l === 'uciok').join('\n'));
lines.length = 0;
cmd('isready');
cmd('position startpos moves h2e2');
const t1 = Date.now();
cmd('go depth 12');
console.log(lines.filter((l) => l.includes('depth 12 ') || l.startsWith('bestmove') || l.startsWith('ERR') || l.includes('info string')).join('\n'));
console.log(`init ${t1 - t0}ms, search ${Date.now() - t1}ms`);
lines.length = 0;
cmd('position fen 4k4/R8/8R/9/9/9/9/9/9/3K5 w - - 0 1');
cmd('go depth 6');
console.log(lines.filter((l) => l.startsWith('bestmove') || l.includes('mate')).slice(-2).join('\n'));
