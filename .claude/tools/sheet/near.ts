// Dùng: run.sh near <file> x y r — mọi shell (mặt/nét/vòng, không chữ) có điểm trong bán kính r (ft mô hình, sau ma trận instance) quanh (x,y)
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const [f, X, Y, R] = process.argv.slice(2);
const buf = readFileSync(f);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { const e = ins.M.elements;
  for (const p of ins.parts) for (const s of p.shells) { if (s.text) continue; let hit = 0, n = s.verts.length / 3;
    for (let k = 0; k + 2 < s.verts.length; k += 3) { const x = e[0]*s.verts[k]+e[4]*s.verts[k+1]+e[12], y = e[1]*s.verts[k]+e[5]*s.verts[k+1]+e[13]; if (Math.hypot(x - +X, y - +Y) < +R) hit++; }
    if (hit) console.log(i, 'h', ins.handle, s.line ? 'line' : s.circle ? 'circ' : 'face', 'n', n, 'col', (s.color ?? p.color)?.toString(16), 'off', s.off); } });
