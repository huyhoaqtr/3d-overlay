// Dùng: run.sh bis <file> <from> <to> <minRộng> — nhị phân tìm instance nào sinh ra chunk có hộp bao trên giấy rộng ≥ minRộng (bỏ chunk wire)
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
let lo = +process.argv[3], hi = +process.argv[4]; const mn = +process.argv[5];
const orig = m.instances.map((i: any) => i.parts);
const big = (a: number, b: number) => {   // chỉ giữ instance [a,b] trong khoảng view
  m.instances.forEach((ins: any, i: number) => { ins.parts = (i >= a && i <= b) || i < +process.argv[3] || i > +process.argv[4] ? orig[i] : []; });
  const md: any = buildMeshData(m, { glass: true } as any);
  let n = 0;
  for (const ch of md.chunks) { if (ch.kind === 'wire') continue; const q = ch.positions; if (!q.length) continue; let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9; for (let k=0;k<q.length;k+=3){x0=Math.min(x0,q[k]);x1=Math.max(x1,q[k]);y0=Math.min(y0,q[k+1]);y1=Math.max(y1,q[k+1]);} if (x1-x0>=mn && y1-y0>=mn && ch.opacity>=0 && ch.opacity<1) n++; }
  return n;
};
console.log('all', big(lo, hi));
while (hi > lo) { const mid = (lo + hi) >> 1; if (big(lo, mid) > 0) hi = mid; else lo = mid + 1; console.log(lo, hi); }
console.log('instance', lo);
