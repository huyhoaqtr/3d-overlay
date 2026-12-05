import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// eid <file> <elementId…>: instance/part/shell của phần tử (handle) — loại, màu, số điểm, hộp bao sau ma trận
const [f, ...ids] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (!ids.includes(String(ins.handle))) return; const e = ins.M.elements;
 ins.parts.forEach((p: any) => p.shells.forEach((sh: any) => { let mn=[1e9,1e9,1e9], mx=[-1e9,-1e9,-1e9]; const v=sh.verts;
  for (let k=0;k+2<v.length;k+=3){ const P=[e[0]*v[k]+e[4]*v[k+1]+e[8]*v[k+2]+e[12], e[1]*v[k]+e[5]*v[k+1]+e[9]*v[k+2]+e[13], e[2]*v[k]+e[6]*v[k+1]+e[10]*v[k+2]+e[14]]; for(let a=0;a<3;a++){mn[a]=Math.min(mn[a],P[a]);mx[a]=Math.max(mx[a],P[a]);} }
  console.log(i, ins.handle, 'paper', !!ins.paper, 'kind', sh.line?'line':sh.circle?'circle':sh.text?'text':'shell', 'col', (p.color??0).toString(16), p.byLayer?'byLayer':'own', 'op', p.opacity, 'name', ins.name, 'n', v.length/3, 'bb', mn.map(x=>x.toFixed(1)).join(','), '→', mx.map(x=>x.toFixed(1)).join(',')); })); });
