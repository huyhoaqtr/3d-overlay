import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
for (let i = 532; i < m.instances.length; i++) for (const p of m.instances[i].parts) if (p.opacity !== undefined && p.opacity < 1) {
  let nv = 0, bb = [1e9,1e9,1e9,-1e9,-1e9,-1e9];
  for (const s of p.shells) { if (s.line||s.text) continue; for (let k=0;k<s.verts.length;k+=3){nv++; for(let d=0;d<3;d++){bb[d]=Math.min(bb[d],s.verts[k+d]);bb[d+3]=Math.max(bb[d+3],s.verts[k+d]);}} }
  console.log(i, 'h', m.instances[i].handle, 'op', p.opacity, 'color', p.color?.toString(16), 'shells', p.shells.length, 'v', nv, bb.map(x=>+x.toFixed(1)).join(','));
}
