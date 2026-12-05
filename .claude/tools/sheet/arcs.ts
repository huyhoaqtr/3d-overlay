import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// arcs <file>: các cung recOnly (cung cửa) — handle, số điểm, bán kính ước (khoảng cách tâm→đầu), vị trí đầu sau ma trận, ma trận (tịnh tiến/xoay/tỉ lệ)
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (ins.paper) return; const e = ins.M.elements;
 const sc = [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6])].map(x => x.toFixed(3)).join('/');
 ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { if (!s.recOnly || !s.line || s.circle) return; const v = s.verts, n = v.length / 3; if (n < 3) return;
  const P = (k: number) => [e[0]*v[k*3]+e[4]*v[k*3+1]+e[8]*v[k*3+2]+e[12], e[1]*v[k*3]+e[5]*v[k*3+1]+e[9]*v[k*3+2]+e[13], e[2]*v[k*3]+e[6]*v[k*3+1]+e[10]*v[k*3+2]+e[14]];
  const a = P(0), b = P(n - 1); const chord = Math.hypot(b[0]-a[0], b[1]-a[1]);
  console.log(i, ins.handle, 'n', n, 'chord', chord.toFixed(2), 'from', a.map(x=>x.toFixed(1)).join(','), 'scale', sc, 'z', a[2].toFixed(1)); })); });
