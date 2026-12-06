import { downloadOdaOriginalBuffer } from './odaApi';

const DB_NAME = 'vsfx-ifc-cache';
const STORE_NAME = 'files';
const DB_VERSION = 1;

interface CachedIfcRecord {
  fileId: string;
  name: string;
  data: ArrayBuffer;
  cachedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'fileId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Không mở được IndexedDB'));
  });
}

export async function getCachedIfc(fileId: string): Promise<ArrayBuffer | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  try {
    return await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(fileId);
      req.onsuccess = () => {
        const rec = req.result as CachedIfcRecord | undefined;
        resolve(rec?.data ?? null);
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function putCachedIfc(fileId: string, name: string, data: ArrayBuffer): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        fileId,
        name,
        data,
        cachedAt: Date.now(),
      } satisfies CachedIfcRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Xoá toàn bộ file `.ifc` đang cache trong IndexedDB (gọi khi đổi model hoặc đóng file). */
export async function clearIfcCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const inflight = new Map<string, Promise<ArrayBuffer>>();

/** Lấy `.ifc` gốc từ IndexedDB; nếu chưa có thì tải từ server về và lưu vào IndexedDB. */
export function ensureIfcCached(
  fileId: string,
  name: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const existing = inflight.get(fileId);
  if (existing) return existing;

  const p = (async () => {
    const cached = await getCachedIfc(fileId);
    if (cached) return cached;
    const buf = await downloadOdaOriginalBuffer(fileId, onProgress, signal);
    await putCachedIfc(fileId, name, buf);
    return buf;
  })().finally(() => {
    inflight.delete(fileId);
  });

  inflight.set(fileId, p);
  return p;
}
