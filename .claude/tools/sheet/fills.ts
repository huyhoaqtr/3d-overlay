// Dùng: run.sh fills <file> — shell có màu tô (Shell.fill): instance, handle, số đỉnh, màu, z
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => { for (const p of ins.parts) for (const s of p.shells) if (s.fill !== undefined) console.log(i, 'h', ins.handle, 'n', s.verts.length / 3, s.fill.toString(16), 'z', +s.verts[2].toFixed(2), 'paper', !!ins.paper); });
