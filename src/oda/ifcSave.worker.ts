import type { ModifyChange } from 'vsfx-viewer';
import { applyModifyChangesToIfc, type SaveIfcResult } from './ifcSave';

export interface IfcSaveWorkerRequest {
  id: number;
  ifcBuffer: ArrayBuffer;
  changes: ModifyChange[];
}

export type IfcSaveWorkerResponse =
  | { id: number; result: SaveIfcResult }
  | { id: number; error: string };

self.onmessage = async (e: MessageEvent<IfcSaveWorkerRequest>) => {
  const { id, ifcBuffer, changes } = e.data;
  try {
    const result = await applyModifyChangesToIfc(ifcBuffer, changes);
    const resp: IfcSaveWorkerResponse = { id, result };
    // Transfer buffer kết quả về main thread (zero-copy)
    (self as unknown as Worker).postMessage(resp, [result.data.buffer]);
  } catch (err) {
    const resp: IfcSaveWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(resp);
  }
};
