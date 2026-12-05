import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// tail <file> <from> <to>: instance [from,to] — paper/annotation, handle, hộp bao local (x0 y0 z0 x1 y1 z1), tịnh tiến M, số shell theo loại
const [f, a, b] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const n = m.instances.length; console.log('instances', n);
for (let i = Math.max(0, +a < 0 ? n + +a : +a); i <= Math.min(n - 1, +b < 0 ? n + +b : +b); i++) { const ins = m.instances[i]; const e = ins.M.elements;
 let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], L = 0, T = 0, S = 0;
 ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { s.text ? T++ : s.line ? L++ : S++; const v = s.verts; for (let k = 0; k + 2 < v.length; k += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], v[k+c]); mx[c] = Math.max(mx[c], v[k+c]); } }));
 console.log(i, ins.handle, ins.paper ? 'P' : '-', ins.annotation ? 'A' : '-', 'box', mn.map(x => x.toFixed(3)).join(','), '|', mx.map(x => x.toFixed(3)).join(','), 'M', e[12].toFixed(2), e[13].toFixed(2), 'L', L, 'T', T, 'S', S); }
