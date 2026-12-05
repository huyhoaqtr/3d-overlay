import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const [f, ...ids] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
for (const id of ids) { const ins = m.instances[+id]; const e = ins.M.elements; let lo = 1e9, hi = -1e9, n = 0, ln = 0;
 ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { s.line ? ln++ : n++; const v = s.verts; for (let k = 0; k + 2 < v.length; k += 3) { const z = e[2]*v[k]+e[6]*v[k+1]+e[10]*v[k+2]+e[14]; lo = Math.min(lo, z); hi = Math.max(hi, z); } }));
 console.log(id, ins.handle, 'z', lo.toFixed(2), hi.toFixed(2), 'shells', n, 'lines', ln, ins.name ?? ''); }
