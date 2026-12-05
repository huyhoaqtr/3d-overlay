import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const H = new Map<string, number>(); const SH = process.argv[3] === 'shell';
m.instances.forEach((ins: any) => { if (ins.paper) return; const e = ins.M.elements;
 ins.parts.forEach((p: any) => p.shells.forEach((sh: any) => { if (SH ? (sh.line || sh.circle || sh.text) : (!sh.line || sh.circle || sh.text)) return; let lo=1e9; const v=sh.verts;
  for (let k=0;k+2<v.length;k+=3){const z=e[2]*v[k]+e[6]*v[k+1]+e[10]*v[k+2]+e[14]; if(z<lo)lo=z;}
  const key=(Math.round(lo*2)/2).toFixed(1); H.set(key,(H.get(key)||0)+1); })); });
console.log([...H].sort((a,b)=>+a[0]-+b[0]).map(x=>x.join(':')).join(' '));
