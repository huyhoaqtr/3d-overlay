import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// ln <file> i0 i1: in instance i0..i1 (ma trận + toạ độ local của từng shell đường/chữ/vòng)
const [f, a, b] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
for (let i = +a; i <= +b; i++) { const ins = m.instances[i]; if (!ins) continue; const e = ins.M.elements;
  console.log('#' + i, 'h', ins.handle, 'paper', ins.paper, 'T', e[12].toFixed(2), e[13].toFixed(2), e[14].toFixed(2), 'R', [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]].map((x: number) => +x.toFixed(2)).join(','));
  for (const p of ins.parts) for (const sh of p.shells) { if (sh.text) console.log('   text', JSON.stringify(sh.text.s), 'abs', !!sh.text.abs, [...sh.verts].slice(0, 2).map((x: number) => +x.toFixed(2)), 'h', sh.text.h); else if (sh.line) console.log('   line', sh.circle ? 'circle r' + sh.circle.r : '', Array.from(sh.verts).map((x: number) => +x.toFixed(2)).join(',')); else console.log('   shell', sh.verts.length / 3); } }
