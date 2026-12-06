import { useCallback, useEffect, useRef, useState } from 'react';
import { saveOdaOriginalFile, saveOdaVsfx } from './odaApi';

export interface DownloadItem {
  id: number;
  /** Khoá nhận diện lượt tải (tránh bấm tải trùng cùng một mục) */
  key: string;
  name: string;
  /** 0..100, hoặc null khi server không trả về dung lượng */
  percent: number | null;
  phase: 'downloading' | 'error';
  error?: string;
}

/** Quản lý các lượt tải file (file gốc & .vsfx) từ server ODA, kèm tiến độ & huỷ. */
export function useOdaDownloads() {
  const [items, setItems] = useState<DownloadItem[]>([]);
  const nextId = useRef(0);
  const controllers = useRef(new Map<number, AbortController>());
  const activeKeys = useRef(new Set<string>());

  useEffect(() => () => {
    for (const ac of controllers.current.values()) ac.abort();
    controllers.current.clear();
    activeKeys.current.clear();
  }, []);

  const patch = (id: number, p: Partial<DownloadItem>) =>
    setItems(list => list.map(i => (i.id === id ? { ...i, ...p } : i)));

  const remove = (id: number) =>
    setItems(list => list.filter(i => i.id !== id));

  const start = useCallback((
    key: string,
    name: string,
    task: (onProgress: (ratio: number) => void, signal: AbortSignal) => Promise<void>,
  ) => {
    if (activeKeys.current.has(key)) return;
    const id = ++nextId.current;
    const ac = new AbortController();
    controllers.current.set(id, ac);
    activeKeys.current.add(key);
    setItems(list => [...list, { id, key, name, percent: null, phase: 'downloading' }]);

    task(r => patch(id, { percent: Math.round(r * 100) }), ac.signal)
      .then(() => {
        controllers.current.delete(id);
        activeKeys.current.delete(key);
        remove(id);
      })
      .catch(e => {
        controllers.current.delete(id);
        activeKeys.current.delete(key);
        if (e instanceof DOMException && e.name === 'AbortError') {
          remove(id);
          return;
        }
        console.error('[ODA download]', e);
        patch(id, { phase: 'error', error: e instanceof Error ? e.message : String(e) });
      });
  }, []);

  const downloadOriginal = useCallback((fileId: string, name: string, key = `orig:${name}`) => {
    start(key, name, (onProgress, signal) => saveOdaOriginalFile(fileId, name, onProgress, signal));
  }, [start]);

  const downloadVsfx = useCallback((key: string, fileId: string, name: string, modelId?: string) => {
    const display = /\.vsfx$/i.test(name) ? name : `${name.replace(/\.[^./\\]+$/, '')}.vsfx`;
    start(key, display, (onProgress, signal) => saveOdaVsfx(fileId, name, onProgress, modelId, signal));
  }, [start]);

  const dismiss = useCallback((id: number) => {
    const ac = controllers.current.get(id);
    if (ac) {
      controllers.current.delete(id);
      ac.abort();
    }
    setItems(list => {
      const target = list.find(i => i.id === id);
      if (target) activeKeys.current.delete(target.key);
      return list.filter(i => i.id !== id);
    });
  }, []);

  return { items, downloadOriginal, downloadVsfx, dismiss };
}
