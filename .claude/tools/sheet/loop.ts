import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { scanViewRecords } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/sheetViews';
// loop <file>: với mỗi bản ghi view tìm vòng chữ nhật khép 5 điểm (x1 y0|x1 y1|x0 y1|x0 y0|x1 y0) trong [o−3000, o+4000], in offset tương đối + hộp (dò khung cắt thật của view, kể cả ngoài cửa sổ)
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength); const f64 = (o: number) => dv.getFloat64(o, true);
const recs: any[] = scanViewRecords(raw);
for (const r of recs) { console.log('view o', r.o, 'rect', r.rect.map((x: number) => x.toFixed(3)).join(','), 'clip', r.clip?.map((x: number) => x.toFixed(3)).join(','));
 for (let q = Math.max(0, r.o - 3000); q + 80 < Math.min(raw.length, r.o + 4000); q++) { if (raw[q + 7] !== 0x3f && raw[q + 7] !== 0x40) continue;
  const x1 = f64(q), y0 = f64(q + 8); if (!(Math.abs(x1) < 50 && Math.abs(y0) < 50) || f64(q + 16) !== x1 || f64(q + 72) !== y0 || f64(q + 64) !== x1) continue;
  const y1 = f64(q + 24), x0 = f64(q + 32); if (f64(q + 40) !== y1 || f64(q + 48) !== x0 || f64(q + 56) !== y0 || !(x1 > x0 && y1 > y0)) continue;
  console.log('  loop at', q - r.o, [x0, y0, x1, y1].map(x => x.toFixed(3)).join(',')); } }
