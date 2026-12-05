// Dùng: run.sh floor <file> <viewIndex> — bảng diện tích shell phẳng theo cao độ (planFloor) + instance có shell dưới mặt cắt của view, kèm z-range
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const [f, vi] = process.argv.slice(2);
const buf = readFileSync(f);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const vw = m.views[+vi];
console.log('view', vw.from, vw.to, 'y0', vw.y0);
const area = new Map<number, number>(); const rows: string[] = [];
for (let k = vw.from; k <= vw.to; k++) { const ins = m.instances[k]; if (ins.paper) continue; const e = ins.M.elements;
  for (const p of ins.parts) for (const sh of p.shells) { if (sh.line || sh.text || sh.image || !sh.faces.length) continue; const v = sh.verts;
    let z0 = 1e9, z1 = -1e9, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let q = 0; q + 2 < v.length; q += 3) { const z = e[2]*v[q]+e[6]*v[q+1]+e[10]*v[q+2]+e[14], x = e[0]*v[q]+e[4]*v[q+1]+e[8]*v[q+2]+e[12], y = e[1]*v[q]+e[5]*v[q+1]+e[9]*v[q+2]+e[13]; z0=Math.min(z0,z);z1=Math.max(z1,z);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y); }
    if (z1 - z0 <= 1e-4 && z0 <= vw.y0) { const key = Math.round(z0*100)/100; area.set(key, (area.get(key) ?? 0) + (x1-x0)*(y1-y0)); }
    if (z1 < vw.y0 - 0.05 && x1 - x0 < 12 && y1 - y0 < 25 && p.shells.length > 20) rows.push(`inst ${k} h ${ins.handle} z ${z0.toFixed(2)}..${z1.toFixed(2)} xy ${x0.toFixed(0)},${y0.toFixed(0)}..${x1.toFixed(0)},${y1.toFixed(0)} fill ${sh.fill ?? ''}`); } }
console.log([...area].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([z, a]) => `${z}:${a.toFixed(0)}`).join('  '));
console.log([...new Set(rows)].slice(0, 15).join('\n'));
