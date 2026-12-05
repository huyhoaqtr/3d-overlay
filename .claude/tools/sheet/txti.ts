// Dùng: run.sh txti <file> <chuỗi> [from to] — instance chứa chữ (kể cả cờ abs/absVar), local pos, tịnh tiến M
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const lo = +(process.argv[4] ?? 0), hi = +(process.argv[5] ?? 1e9);
m.instances.forEach((ins: any, i: number) => { if (i < lo || i > hi) return; for (const p of ins.parts) for (const sh of p.shells) if (sh.text && JSON.stringify(sh.text).includes(process.argv[3])) console.log(i, 'h', ins.handle, 'abs', sh.text.abs, 'v0', Array.from(sh.verts.slice(0, 3)).map((v: any) => +v.toFixed(2)), 'M', ins.M.elements[12].toFixed(2), ins.M.elements[13].toFixed(2), ins.M.elements[14].toFixed(2), 'viewAnn', ins.viewAnn, 'keys', Object.keys(sh.text).join()); });
