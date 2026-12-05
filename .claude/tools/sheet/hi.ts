import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// hi <file> <minHandle>: instance có handle ≥ minHandle (không giấy): nhóm theo handle, số đường/điểm, hộp bao sau ma trận, ma trận
const [f, mh] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (ins.paper || !(+ins.handle >= +mh)) return; const e = ins.M.elements;
 let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], nl = 0, pts: number[] = [];
 ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { if (s.text) return; nl++; pts.push(s.verts.length / 3); const v = s.verts; for (let k = 0; k + 2 < v.length; k += 3) { const P = [e[0]*v[k]+e[4]*v[k+1]+e[8]*v[k+2]+e[12], e[1]*v[k]+e[5]*v[k+1]+e[9]*v[k+2]+e[13], e[2]*v[k]+e[6]*v[k+1]+e[10]*v[k+2]+e[14]]; for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], P[a]); mx[a] = Math.max(mx[a], P[a]); } } }));
 console.log(i, ins.handle, 'sh', nl, 'pts', pts.join(','), 'bb', mn.map(x => x.toFixed(1)).join(','), '→', mx.map(x => x.toFixed(1)).join(','), 'ext', (mx[0]-mn[0]).toFixed(1), (mx[1]-mn[1]).toFixed(1)); });
