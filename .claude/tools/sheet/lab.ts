import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
for (const i of [0,1]) { const ins=m.instances[i]; console.log(i,'paper',ins.paper,'label',ins.viewLabel,'M',ins.M.elements.slice(12,15).map((x:number)=>+x.toFixed(3)).join(','));
 for (const p of ins.parts) for (const s of p.shells){ console.log('  ', s.text?'T '+s.text.s: s.line?'L':s.circle?'C r'+s.circle.r:'S', s.circle? '': Array.from(s.verts as any).slice(0,12).map((x:any)=>+x.toFixed(3)).join(' '));}}
