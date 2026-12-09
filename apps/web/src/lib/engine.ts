import { EngineClient } from '@xq/engine';

let client: EngineClient | null = null;

/** 全局唯一的引擎实例；资源放在 public/engine/ 下（安卓版打包进 APK） */
export function getEngine(): EngineClient {
  if (!client) client = new EngineClient(new URL('engine/', document.baseURI).href);
  return client;
}
