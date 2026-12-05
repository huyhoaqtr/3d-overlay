import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const i=+process.argv[3]; const ins=m.instances[i]; const e=ins.M.elements;
console.log('M', e[12], e[13], 'parts', ins.parts.length);
let n=0, vx:number[][]=[]; ins.parts.forEach((p:any)=>p.shells.forEach((sh:any)=>{ if(sh.line){ const v=sh.verts; for(let k=0;k+5<v.length;k+=3) if(Math.abs(v[k]-v[k+3])<1e-5) vx.push([+v[k].toFixed(4),+Math.min(v[k+1],v[k+4]).toFixed(4),+Math.max(v[k+1],v[k+4]).toFixed(4)]); n++; }}));
console.log('lineshells',n,'vert segs',vx.length); console.log(JSON.stringify(vx.filter(a=>a[0]>3.2&&a[1]<0.8&&a[2]>0.3)).slice(0,1500));
