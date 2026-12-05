// Dùng: run.sh zhist <file> — mỗi view: histogram cao độ z (M[14]) của instance không-paper có chữ (thẻ phòng/cửa… nằm ở mặt phẳng cắt của view)
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.views.forEach((vw: any, vi: number) => { const h = new Map<string, number>();
  for (let k = vw.from; k <= vw.to; k++) { const ins = m.instances[k]; if (ins.paper) continue; if (!ins.parts.some((p: any) => p.shells.some((s: any) => s.text && !s.text.abs))) continue; const z = ins.M.elements[14].toFixed(2); h.set(z, (h.get(z) ?? 0) + 1); }
  console.log('view', vi, 'y0', vw.y0.toFixed(2), [...h].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([z, n]) => `${z}:${n}`).join(' ')); });
