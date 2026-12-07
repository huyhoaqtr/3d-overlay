import type { ModifyChange } from 'vsfx-viewer';
import { applyModifyChangesToIfc, type SaveIfcResult } from './ifcSave';
import type { IfcSaveWorkerRequest, IfcSaveWorkerResponse } from './ifcSave.worker';

let worker: Worker | null = null;
let nextReqId = 1;
const pending = new Map<number, { resolve: (r: SaveIfcResult) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./ifcSave.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<IfcSaveWorkerResponse>) => {
      const msg = e.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if ('error' in msg) entry.reject(new Error(msg.error));
      else entry.resolve(msg.result);
    };
    worker.onerror = (e) => {
      const err = new Error(e.message || 'IFC save worker error');
      for (const entry of pending.values()) entry.reject(err);
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/**
 * Áp dụng các thay đổi vào file IFC trong Web Worker để không block main thread.
 * Sao chép `ifcBuffer` trước khi transfer để không làm detach buffer đang lưu trong cache.
 */
export function saveModifiedIfcInWorker(
  ifcBuffer: ArrayBuffer,
  changes: ModifyChange[],
): Promise<SaveIfcResult> {
  const w = getWorker();
  if (!w) return applyModifyChangesToIfc(ifcBuffer, changes);

  const id = nextReqId++;
  const copy = ifcBuffer.slice(0);
  const req: IfcSaveWorkerRequest = { id, ifcBuffer: copy, changes };
  return new Promise<SaveIfcResult>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage(req, [copy]);
  });
}
