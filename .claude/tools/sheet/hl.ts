import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// Liệt kê đường ngang dài (toạ độ mô hình sau ma trận) của view đầu tiên: hl <file> zmin zmax
const [f, a, b] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (ins.paper) return; const e = ins.M.elements;
  ins.parts.forEach((p: any, pi: number) => p.shells.forEach((sh: any, si: number) => { if (!sh.line || sh.circle) return; const v = sh.verts;
    for (let k = 0; k + 5 < v.length; k += 3) {
      const P = [0,1].map(j => { const x=v[k+j*3],y=v[k+j*3+1],z=v[k+j*3+2]; return [e[0]*x+e[4]*y+e[8]*z+e[12], e[1]*x+e[5]*y+e[9]*z+e[13], e[2]*x+e[6]*y+e[10]*z+e[14]]; });
      const dz = Math.abs(P[0][2]-P[1][2]), len = Math.hypot(P[1][0]-P[0][0], P[1][1]-P[0][1]);
      if (dz < 1e-3 && P[0][2] >= +a && P[0][2] <= +b && len > 20) console.log(i, ins.handle, ins.name, 'col', (p.color ?? 0).toString(16), 'sh', si, 'pts', sh.verts.length/3, 'z', P[0][2].toFixed(2), 'x', P[0][0].toFixed(1), '→', P[1][0].toFixed(1), 'y', P[0][1].toFixed(1), P[1][1].toFixed(1), 'M?', e[12].toFixed(1), e[13].toFixed(1), e[14].toFixed(1));
    } })); });
