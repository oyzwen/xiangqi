/// <reference lib="webworker" />
// 在 Web Worker 中运行单线程 Pikafish WASM。
// 协议：
//   → { type: 'init', base }               base 为 engine 资源目录 URL（以 / 结尾）
//   ← { type: 'download', active }
//   ← { type: 'progress', loaded, total }
//   ← { type: 'ready' } | { type: 'error', message }
//   → { type: 'run', id, commands: string[] }
//   ← { type: 'result', id, lines: string[] }

type Mod = {
  FS: { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void };
  _xq_init(): number;
  ccall(name: string, ret: null, types: string[], args: unknown[]): void;
};

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let mod: Mod | null = null;
let out: string[] = [];
const CACHE = 'xq-engine-v1';

async function fetchNnue(url: string): Promise<Uint8Array> {
  let cache: Cache | null = null;
  try {
    // 本地资源（Capacitor / 同源开发服务器）也可以缓存，失败时直接下载
    cache = await caches.open(CACHE);
    const hit = await cache.match(url);
    if (hit) {
      ctx.postMessage({ type: 'download', active: false });
      return new Uint8Array(await hit.arrayBuffer());
    }
  } catch {
    cache = null;
  }
  ctx.postMessage({ type: 'download', active: true });
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`下载权重失败：HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    ctx.postMessage({ type: 'progress', loaded, total });
  }
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.length;
  }
  if (cache) {
    try {
      await cache.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }));
    } catch {
      /* 空间不足等情况忽略 */
    }
  }
  return buf;
}

async function init(base: string) {
  const { default: create } = await import(/* @vite-ignore */ `${base}pikafish.js`);
  const nnue = await fetchNnue(`${base}pikafish.nnue`);
  const m: Mod = await create({
    locateFile: (f: string) => base + f,
    print: (s: string) => out.push(s),
    printErr: (s: string) => out.push('info string ERR ' + s),
  });
  m.FS.writeFile('/pikafish.nnue', nnue);
  m._xq_init();
  // 网络已加载进 WASM 内存，删除文件释放 JS 堆
  m.FS.unlink('/pikafish.nnue');
  mod = m;
}

ctx.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      if (!mod) await init(msg.base);
      ctx.postMessage({ type: 'ready' });
    } else if (msg.type === 'run') {
      if (!mod) throw new Error('引擎未初始化');
      out = [];
      for (const c of msg.commands as string[]) mod.ccall('xq_command', null, ['string'], [c]);
      ctx.postMessage({ type: 'result', id: msg.id, lines: out });
      out = [];
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
