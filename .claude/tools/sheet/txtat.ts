// Dùng: run.sh txtat <file> x0 y0 x1 y1 — liệt kê chữ (sau dựng) nằm trong hộp giấy; kèm instance/handle nếu tìm được
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const [x0, y0, x1, y1] = process.argv.slice(3, 7).map(Number);
const m: any = parseRaw(raw);
const md: any = buildMeshData(m, { glass: true } as any);
for (const t of md.texts) { const p = t.origin; if (p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1) console.log(JSON.stringify({ s: t.text, p: p.map((v: number) => +v.toFixed(3)), h: +t.height.toFixed(4), z: +t.origin[2].toFixed(2) })); }
console.log(md.texts.length, JSON.stringify(md.texts[0]));
