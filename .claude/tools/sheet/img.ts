import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { if (s.image) console.log(i, s.image.w, s.image.h, Array.from(s.verts).slice(0,12).map((x:any)=>+x.toFixed(3)).join(' '), ins.paper, ins.M.elements.slice(12,15)); })));
console.log('done');
