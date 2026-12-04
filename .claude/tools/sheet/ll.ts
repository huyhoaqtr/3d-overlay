import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const [a, b] = [+process.argv[3], +process.argv[4]];
const f = (n: number) => n.toFixed(0);
for (let k = a; k <= b; k++) { const ins = m.instances[k]; if (ins.paper) continue; const e = ins.M.elements; let n = 0, len = 0, nc = 0; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], L = [1e9, 1e9, -1e9, -1e9];
  for (const p of ins.parts) for (const s of p.shells) { if (!s.line) continue; if (s.circle) nc++; n++; const w = s.verts; for (let q = 0; q + 2 < w.length; q += 3) { for (let d = 0; d < 3; d++) { const v = e[d]*w[q] + e[d+4]*w[q+1] + e[d+8]*w[q+2] + e[d+12]; lo[d] = Math.min(lo[d], v); hi[d] = Math.max(hi[d], v); } L[0] = Math.min(L[0], w[q]); L[1] = Math.min(L[1], w[q+1]); L[2] = Math.max(L[2], w[q]); L[3] = Math.max(L[3], w[q+1]); if (q + 5 < w.length) len += Math.hypot(w[q+3]-w[q], w[q+4]-w[q+1]); } }
  if (n) console.log(k, 'h', ins.handle, 'lines', n, 'circ', nc, 'len', f(len), 'M', f(e[12]), f(e[13]), f(e[14]), 'rot', e[0].toFixed(2), 'world', lo.map(f).join(','), '..', hi.map(f).join(','), 'local', L.map(f).join(','), ins.name); }
