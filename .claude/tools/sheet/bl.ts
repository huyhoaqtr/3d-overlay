import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
for (const f of process.argv.slice(2)) {
const buf = readFileSync(f);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const h: Record<string, number> = {};
for (const i of m.instances) if (i.paper) for (const p of i.parts) if (p.byLayer && (p.color & 0xffffff) !== 0x0a0a0a) h[(p.color>>>0).toString(16)] = (h[(p.color>>>0).toString(16)] ?? 0) + p.shells.length;
console.log(f.split('/').pop(), JSON.stringify(h)); }
