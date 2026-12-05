// Dùng: run.sh seg <file> x0 y0 x1 y1  -> liệt kê instance sinh đoạn wire cắt hộp giấy (ft)
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const [bx0, by0, bx1, by1] = process.argv.slice(3, 7).map(Number);
const m: any = parseRaw(raw);
const parts = m.instances.map((i: any) => i.parts);
const hit = (md: any) => { let n = 0; for (const ch of md.chunks) { const q = ch.kind === 'wire' ? (ch.positions.length ? ch.positions : ch.edges) : ch.edges; if (!q) continue; for (let k = 0; k + 5 < q.length; k += 6) { const xa = q[k], ya = q[k+1], xb = q[k+3], yb = q[k+4]; if (Math.max(xa, xb) >= bx0 && Math.min(xa, xb) <= bx1 && Math.max(ya, yb) >= by0 && Math.min(ya, yb) <= by1) n++; } } return n; };
const all = (v: boolean) => m.instances.forEach((ins: any, i: number) => { ins.parts = v ? parts[i] : []; });
// bisect to groups of instances
const found: number[] = [];
const test = (a: number, b: number): void => {
  m.instances.forEach((ins: any, i: number) => { ins.parts = (i >= a && i <= b) || ins.paper ? parts[i] : []; });
  if (!hit(buildMeshData(m, { glass: true } as any))) return;
  if (a === b) { found.push(a); return; }
  const mid = (a + b) >> 1; test(a, mid); test(mid + 1, b);
};
console.log("root", (all(true), hit(buildMeshData(m, { glass: true } as any)))); test(0, m.instances.length - 1);
for (const i of found) { const ins = m.instances[i]; console.log(i, 'h', ins.handle, 'paper', !!ins.paper, 'ann', !!ins.annotation, 'viewAnn', !!ins.viewAnn); }
