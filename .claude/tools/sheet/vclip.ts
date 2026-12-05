// Dùng: run.sh vclip <file…> — rect/clip của từng bản ghi view
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { scanViewRecords } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/sheetViews';
for (const f of process.argv.slice(2)) {
  const buf = readFileSync(f);
  const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  for (const r of scanViewRecords(raw)) console.log(r.o, 'P', r.p.map((x: number) => +x.toFixed(2)).join(','), 'D', r.d.join(','), 'cut', r.cut, 'h,w', r.h, r.w, 'rect', r.rect.map(x => +x.toFixed(3)).join(','), 'clip', r.clip?.map(x => +x.toFixed(3)).join(','));
}
