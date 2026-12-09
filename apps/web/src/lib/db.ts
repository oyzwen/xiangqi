// 极简 IndexedDB 封装：本地棋谱与键值存储
import type { Color } from '@xq/core';
const DB_NAME = 'xiangqi';
const VERSION = 1;

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: string, mode: IDBTransactionMode) {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export interface LocalRecord {
  id: string;
  /** ai / local / online / puzzle */
  kind: string;
  title: string;
  red: string;
  black: string;
  redId?: string;
  blackId?: string;
  startFen: string;
  moves: string[];
  result: string; // 1-0 / 0-1 / 1/2-1/2 / *
  reason?: string;
  viewerSide?: Color;
  createdAt: number;
}

export const records = {
  async list(): Promise<LocalRecord[]> {
    const all = (await wrap((await store('records', 'readonly')).getAll())) as LocalRecord[];
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  async get(id: string): Promise<LocalRecord | undefined> {
    return wrap((await store('records', 'readonly')).get(id));
  },
  async put(r: LocalRecord): Promise<void> {
    await wrap((await store('records', 'readwrite')).put(r));
  },
  async remove(id: string): Promise<void> {
    await wrap((await store('records', 'readwrite')).delete(id));
  },
};

export const kv = {
  async get<T>(key: string): Promise<T | undefined> {
    return wrap((await store('kv', 'readonly')).get(key));
  },
  async set(key: string, value: unknown): Promise<void> {
    await wrap((await store('kv', 'readwrite')).put(value, key));
  },
};

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
