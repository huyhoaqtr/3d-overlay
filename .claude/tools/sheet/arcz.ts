import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// arcz <file>: histogram z (sau ma trận) của instance không-paper theo loại (line/recOnly cung/shell), để biết đối tượng nằm ở tầng nào
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const H: Record<string, Map<string, number>> = {};
m.instances.forEach((ins: any) => { if (ins.paper) return; const e = ins.M.elements;
 const kind = ins.parts.some((p: any) => p.shells.some((s: any) => s.recOnly)) ? 'arcInst' : ins.parts.some((p: any) => p.shells.some((s: any) => s.faces?.length && !s.line)) ? 'shellInst' : ins.parts.some((p: any) => p.shells.some((s: any) => s.text)) ? 'textInst' : 'lineInst';
 let lo = 1e9; ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { const v = s.verts; for (let k = 0; k + 2 < v.length; k += 3) lo = Math.min(lo, e[2]*v[k]+e[6]*v[k+1]+e[10]*v[k+2]+e[14]); }));
 const key = (Math.round(lo)).toString(); (H[kind] ??= new Map()).set(key, (H[kind].get(key) || 0) + 1); });
for (const k in H) console.log(k, [...H[k]].sort((a, b) => +a[0] - +b[0]).map(x => x.join(':')).join(' '));
