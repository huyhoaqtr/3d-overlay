import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// dm2 <file>: mỗi instance có cung cửa recOnly (≥ 9 giá trị): bán kính cung (ước từ 3 điểm đầu/giữa/cuối) vs các đoạn thẳng trong instance (độ dài, vị trí local)
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { if (ins.paper) return; const e = ins.M.elements;
 const arcs = ins.parts.flatMap((p: any) => p.shells.filter((s: any) => s.line && s.recOnly && !s.circle && s.verts.length >= 99)); if (!arcs.length) return;
 const out: string[] = [];
 for (const a of arcs) { const v = a.verts, n = v.length/3; const A=[v[0],v[1]], B=[v[(n>>1)*3],v[(n>>1)*3+1]], C=[v[(n-1)*3],v[(n-1)*3+1]];
  const d = 2*(A[0]*(B[1]-C[1])+B[0]*(C[1]-A[1])+C[0]*(A[1]-B[1])); const ux=((A[0]**2+A[1]**2)*(B[1]-C[1])+(B[0]**2+B[1]**2)*(C[1]-A[1])+(C[0]**2+C[1]**2)*(A[1]-B[1]))/d, uy=((A[0]**2+A[1]**2)*(C[0]-B[0])+(B[0]**2+B[1]**2)*(A[0]-C[0])+(C[0]**2+C[1]**2)*(B[0]-A[0]))/d;
  out.push(`arc c(${ux.toFixed(2)},${uy.toFixed(2)}) r${Math.hypot(A[0]-ux,A[1]-uy).toFixed(2)} z${v[2].toFixed(1)}`); }
 ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { if (!s.line || s.recOnly || s.circle || s.verts.length !== 6) return; const v = s.verts; out.push(`L(${v[0].toFixed(2)},${v[1].toFixed(2)})→(${v[3].toFixed(2)},${v[4].toFixed(2)}) len${Math.hypot(v[3]-v[0],v[4]-v[1]).toFixed(2)}`); }));
 console.log(i, ins.handle, 'M', e[12].toFixed(1), e[13].toFixed(1), 'rot', Math.atan2(e[1], e[0]).toFixed(2), '|', out.join(' ; ')); });
