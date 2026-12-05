import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const ins = m.instances[+process.argv[3]]; const e = ins.M.elements; console.log('M', Array.from(e).map((x: any) => (+x).toFixed(3)).join(' '));
ins.parts.forEach((p: any) => p.shells.forEach((s: any) => console.log(Object.keys(s).filter(k => s[k] !== undefined && k !== 'verts' && k !== 'faces').join(','), 'recOnly', s.recOnly, 'n', s.verts.length/3, 'v0', Array.from(s.verts.slice(0, 6)).map((x: any) => (+x).toFixed(3)).join(','), 'last', Array.from(s.verts.slice(-3)).map((x: any) => (+x).toFixed(3)).join(','))));
