import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// wide <file> minRộng: shell/đường rộng theo X (toạ độ mô hình sau ma trận) — dò mặt đất, khung cắt
const [f, w, ax = "0"] = process.argv.slice(2); const A = +ax;
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (ins.paper) return; const e = ins.M.elements;
  ins.parts.forEach((p: any) => p.shells.forEach((sh: any, si: number) => { if (sh.text || sh.image) return; const v = sh.verts; let lo = [1e9,1e9,1e9], hi = [-1e9,-1e9,-1e9];
    for (let k = 0; k + 2 < v.length; k += 3) { const x=v[k],y=v[k+1],z=v[k+2]; const P=[e[0]*x+e[4]*y+e[8]*z+e[12], e[1]*x+e[5]*y+e[9]*z+e[13], e[2]*x+e[6]*y+e[10]*z+e[14]]; for (let d=0;d<3;d++){ if(P[d]<lo[d])lo[d]=P[d]; if(P[d]>hi[d])hi[d]=P[d]; } }
    if (hi[A]-lo[A] >= +w) console.log(i, ins.handle, sh.line?'line':'shell', 'col', (p.color??0).toString(16), 'X', lo[0].toFixed(1), hi[0].toFixed(1), 'Y', lo[1].toFixed(1), hi[1].toFixed(1), 'Z', lo[2].toFixed(1), hi[2].toFixed(1), 'v', v.length/3); })); });
