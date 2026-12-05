// Dùng: run.sh vrec <file…> — mọi bản ghi view (scanViewRecords) + 20 f64 sau o+72 + chuỗi UTF-16 trong 400 byte trước
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { scanViewRecords } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/sheetViews';
for (const f of process.argv.slice(2)) {
  const buf = readFileSync(f);
  const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  console.log('==', f.split('/').pop());
  for (const r of scanViewRecords(raw)) {
    const tail: number[] = []; for (let k = 80; k < 200; k += 8) tail.push(+dv.getFloat64(r.o + k, true).toPrecision(5));
    const head: number[] = []; for (let k = -48; k < -16; k += 8) head.push(+dv.getFloat64(r.o + k, true).toPrecision(5));
    let str = ''; for (let q = r.o - 400; q < r.o - 16; q++) { if (raw[q + 1] === 0 && raw[q] >= 32 && raw[q] < 127) str += String.fromCharCode(raw[q]); else if (raw[q] === 0 && raw[q-1] >= 32 && raw[q-1] < 127) {} else str += raw[q] >= 32 && raw[q] < 127 && raw[q+1] !== 0 ? '' : ''; }
    console.log(r.o, 's', r.s, 'd', r.d.map(x => +x.toFixed(3)).join(','), 'P', r.p.map(x => +x.toFixed(2)).join(','), 'rot', r.rot, 'hw', +r.h.toFixed(1), +r.w.toFixed(1), '\n   head', head.join(' '), '\n   tail', tail.join(' '), '\n   str', str.slice(-60));
  }
}
