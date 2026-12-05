// Dùng: run.sh longw <file> [minDàiGiấy=0.8] — từng instance dựng riêng, liệt kê nét wire dài hơn ngưỡng (ft giấy): chỉ ra nét "vắt" suốt trang
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const min = +(process.argv[3] ?? 0.8);
const m0: any = parseRaw(raw);
const n = m0.instances.length;
for (let i = 0; i < n; i++) {
  const saved = m0.instances.map((x: any) => x.parts);
  m0.instances.forEach((ins: any, k: number) => { if (k !== i) ins.parts = []; });
  const md: any = buildMeshData(m0, { glass: true } as any);
  m0.instances.forEach((ins: any, k: number) => { ins.parts = saved[k]; });
  for (const ch of md.chunks) { if (ch.kind !== 'wire') continue; const q = ch.positions.length ? ch.positions : ch.edges;
    for (let k = 0; k + 5 < q.length; k += 6) { const L = Math.hypot(q[k+3]-q[k], q[k+4]-q[k+1]); if (L > min) console.log('inst', i, 'handle', m0.instances[i].handle, 'len', L.toFixed(2), [q[k],q[k+1],q[k+3],q[k+4]].map((x: number) => +x.toFixed(3)).join(',')); } }
}
