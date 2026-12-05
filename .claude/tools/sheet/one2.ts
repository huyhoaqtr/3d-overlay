import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const keep = new Set(process.argv.slice(3).map(Number));
m.instances.forEach((ins: any, i: number) => { if (i >= 532 && !keep.has(i)) ins.parts = []; });
const md: any = buildMeshData(m, { glass: true } as any);
for (const ch of md.chunks) { if (ch.kind === 'wire') continue; const q = ch.positions; if (!q.length) continue; let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9; for (let k=0;k<q.length;k+=3){x0=Math.min(x0,q[k]);x1=Math.max(x1,q[k]);y0=Math.min(y0,q[k+1]);y1=Math.max(y1,q[k+1]);} if (x1>1 && x0 > 1.0 && x1-x0>0.02) console.log(ch.kind, ch.color.toString(16), ch.opacity, q.length/3, [x0,y0,x1,y1].map(x=>+x.toFixed(3)).join(',')); }
