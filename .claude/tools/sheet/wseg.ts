// wseg <file> x0 y0 x1 y1 : đoạn wire (toạ độ giấy) có điểm nằm trong hộp
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const md: any = buildMeshData(m, { glass: true } as any);
const [x0, y0, x1, y1] = process.argv.slice(3).map(Number);
for (const ch of md.chunks) { if (ch.kind !== "wire") continue; const q = ch.edges || ch.positions; for (let k = 0; k + 5 < q.length; k += 6) { const ax = q[k], ay = q[k + 1], bx = q[k + 3], by = q[k + 4]; if ((ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1) || (bx >= x0 && bx <= x1 && by >= y0 && by <= y1)) console.log([ax, ay, bx, by].map(v => +v.toFixed(4)).join(' ')); } }
