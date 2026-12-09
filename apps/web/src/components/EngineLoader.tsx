import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { KING } from '@xq/core';
import { getEngine } from '../lib/engine';
import { PieceIcon } from './Board';

type EngineState = {
  ready: boolean;
  error: string | null;
  progress: number | null;
  downloading: boolean;
};

const EngineContext = createContext<EngineState | null>(null);
const CACHED_ANIMATION_MS = 1400;

/** 网站启动时加载引擎；缓存命中时保留短暂的启动动画。 */
export function EngineProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<EngineState>({
    ready: false,
    error: null,
    progress: 0,
    downloading: false,
  });

  useEffect(() => {
    const engine = getEngine();
    let alive = true;
    let sourceKnown = false;
    let downloading = false;
    let ready = false;
    let started = 0;
    let frame = 0;
    const showCachedProgress = (now: number) => {
      if (!alive || downloading) return;
      const progress = Math.min(1, (now - started) / CACHED_ANIMATION_MS);
      setState((current) => ({ ...current, progress }));
      if (progress < 1) frame = requestAnimationFrame(showCachedProgress);
      else if (ready) setState({ ready: true, error: null, progress: 1, downloading: false });
    };
    const startCachedAnimation = () => {
      started = performance.now();
      frame = requestAnimationFrame(showCachedProgress);
    };

    engine.onDownload = (active) => {
      if (!alive) return;
      sourceKnown = true;
      downloading = active;
      if (active) {
        cancelAnimationFrame(frame);
        setState({ ready: false, error: null, progress: 0, downloading: true });
      } else {
        startCachedAnimation();
      }
    };
    engine.onProgress = (loaded, total) => {
      if (!alive) return;
      setState({
        ready: false,
        error: null,
        progress: total > 0 ? Math.min(1, loaded / total) : null,
        downloading: true,
      });
    };
    engine.init().then(
      () => {
        if (!alive) return;
        ready = true;
        if (downloading) setState({ ready: true, error: null, progress: 1, downloading: true });
        else if (!sourceKnown) startCachedAnimation();
        else if (performance.now() - started >= CACHED_ANIMATION_MS) {
          setState({ ready: true, error: null, progress: 1, downloading: false });
        }
      },
      (error: Error) => {
        if (!alive) return;
        cancelAnimationFrame(frame);
        setState({ ready: false, error: error.message, progress: 0, downloading: false });
      },
    );
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      engine.onDownload = undefined;
      engine.onProgress = undefined;
    };
  }, []);

  return <EngineContext.Provider value={state}>
    {state.ready ? children : <EngineStatus {...state} fullPage />}
  </EngineContext.Provider>;
}

export function useEngineReady() {
  const state = useContext(EngineContext);
  if (!state) throw new Error('EngineProvider is missing');
  return state;
}

export function EngineStatus({ ready, error, progress, downloading = false, fullPage = false }: EngineState & { fullPage?: boolean }) {
  if (ready) return null;
  if (error) return (
    <div className={fullPage ? 'engine-loading-page' : 'engine-loading-inline'} role="alert">
      <p className="error">准备失败：{error}</p>
      <button onClick={() => window.location.reload()}>重试</button>
    </div>
  );
  return (
    <div className={fullPage ? 'engine-loading-page' : 'engine-loading-inline'} role="status" aria-label={downloading ? '正在下载引擎' : '准备中'}>
      <div className="engine-loading-pieces" aria-hidden="true">
        <PieceIcon color="r" type={KING} theme="horn" className="engine-loading-piece red" />
        <PieceIcon color="b" type={KING} theme="horn" className="engine-loading-piece black" />
      </div>
      {fullPage && <strong>文哥象棋</strong>}
      <div className="engine-loading-track" role="progressbar" aria-label={downloading ? '引擎下载进度' : '准备进度'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}>
        <div className={progress === null ? 'indeterminate' : undefined} style={progress === null ? undefined : { width: `${Math.round(progress * 100)}%` }} />
      </div>
      {downloading && <p className="engine-loading-hint">正在下载引擎{progress === null ? '…' : ` ${Math.round(progress * 100)}%`}</p>}
    </div>
  );
}
