import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const a=+process.argv[3], b=+process.argv[4];
for (let i=a;i<=b&&i<m.instances.length;i++){ const ins=m.instances[i]; const e=ins.M.elements;
 const rows:string[]=[];
 for (const p of ins.parts){ let nv=0,ns=0,nl=0,bb=[1e9,1e9,1e9,-1e9,-1e9,-1e9];
  for(const s of p.shells){ if(s.text){continue;} if(s.line){nl++;} else ns++; for(let k=0;k<s.verts.length;k+=3){nv++; const x=e[0]*s.verts[k]+e[4]*s.verts[k+1]+e[8]*s.verts[k+2]+e[12],y=e[1]*s.verts[k]+e[5]*s.verts[k+1]+e[9]*s.verts[k+2]+e[13],z=e[2]*s.verts[k]+e[6]*s.verts[k+1]+e[10]*s.verts[k+2]+e[14]; const q=[x,y,z]; for(let d=0;d<3;d++){bb[d]=Math.min(bb[d],q[d]);bb[d+3]=Math.max(bb[d+3],q[d]);}}}
  rows.push(`c${(p.color>>>0).toString(16)} op${p.opacity} sh${ns} ln${nl} v${nv} [${bb.map(x=>x.toFixed(0)).join(',')}]`);}
 console.log(i,'h',ins.handle,rows.join(' | '));}
