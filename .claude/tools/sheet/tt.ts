import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const [f, ...pats] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => ins.parts.forEach((p: any) => p.shells.forEach((sh: any) => { const t = sh.text; if (!t || !pats.some(x => t.s.includes(x))) return; const e = ins.M.elements;
 console.log(i, JSON.stringify(t.s), 'paper', !!ins.paper, 'x', (e[0]*sh.verts[0]+e[4]*sh.verts[1]+e[12]).toFixed(4), 'y', (e[1]*sh.verts[0]+e[5]*sh.verts[1]+e[13]).toFixed(4), 'h', t.h, 'center', t.center, 'mw', t.maxWidth, 'w', t.w); })));
