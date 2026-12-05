// Dùng: run.sh insum <file> from to — mỗi instance: handle, số shell nét/chữ/vòng/shell thường, M có đơn vị không, bbox local các nét
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const [f, a, b] = process.argv.slice(2);
const buf = readFileSync(f);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
for (let i = +a; i <= +b; i++) {
  const ins = m.instances[i]; if (!ins) break;
  let nl = 0, nt = 0, nc = 0, ns = 0, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const cols = new Set<string>();
  for (const p of ins.parts) for (const s of p.shells) {
    if (s.text) nt++; else if (s.circle) nc++; else if (s.line) { nl++; cols.add((s.color ?? p.color ?? -1).toString(16)); for (let k = 0; k + 1 < s.verts.length; k += 3) { x0 = Math.min(x0, s.verts[k]); x1 = Math.max(x1, s.verts[k]); y0 = Math.min(y0, s.verts[k+1]); y1 = Math.max(y1, s.verts[k+1]); } } else ns++;
  }
  if (!nl) continue;
  const e = ins.M.elements; const id = e[0]===1&&e[5]===1&&e[12]===0&&e[13]===0;
  console.log(i, 'h', ins.handle, 'L', nl, 'T', nt, 'C', nc, 'S', ns, id ? 'I' : `M(${e[12].toFixed(1)},${e[13].toFixed(1)})`, 'bb', [x0,x1,y0,y1].map(x=>+x.toFixed(1)).join(','), [...cols].join('/'));
}
