import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (ins.paper) return; const sig = ins.parts.flatMap((p: any) => p.shells.map((s: any) => s.line ? 'L' + s.verts.length / 3 : s.circle ? 'C' : s.text ? 'T' : s.faces?.length ? 'S' : '?')).join(',');
  if (/^L33,L2,L2,L2$/.test(sig) || /L33/.test(sig) && sig.length < 20) { const e = ins.M.elements; const z = ins.parts[0].shells[0].verts[2]*e[10]+e[14]; console.log(i, ins.handle, sig, 'z', z.toFixed(1), 'col', (ins.parts[0].color ?? 0).toString(16), ins.parts[0].byLayer ? 'byLayer' : 'own'); } });
