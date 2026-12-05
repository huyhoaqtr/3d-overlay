import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
for (const i of [1392,1417,1418,1474,1409]) { const ins=m.instances[i]; console.log(i, ins.M.elements.map((x:number)=>+x.toFixed(3)).join(' '));
 for (const p of ins.parts) for (const s of p.shells){ if(s.text) continue; let bb=[1e9,1e9,1e9,-1e9,-1e9,-1e9]; for(let k=0;k<s.verts.length;k+=3)for(let d=0;d<3;d++){bb[d]=Math.min(bb[d],s.verts[k+d]);bb[d+3]=Math.max(bb[d+3],s.verts[k+d]);} console.log('   ',s.line?'L':'S',s.verts.length/3,bb.map(x=>+x.toFixed(1)).join(','));}}
