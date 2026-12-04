import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const from = +process.argv[3], to = +process.argv[4];
for (let k = from; k <= to; k++) {
  const i = m.instances[k]; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let txt: string[] = [], offs = [1e12, 0];
  for (const p of i.parts) for (const s of p.shells) { offs[0] = Math.min(offs[0], s.off); offs[1] = Math.max(offs[1], s.off); if (s.text) txt.push(s.text.s);
    for (let q = 0; q + 2 < s.verts.length; q += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], s.verts[q + d]); hi[d] = Math.max(hi[d], s.verts[q + d]); } }
  const e = i.M.elements;
  console.log(k, 'h', i.handle, 'parts', i.parts.length, 'sh', i.parts.reduce((n: number, p: any) => n + p.shells.length, 0), 'col', i.parts.map((p: any) => p.color.toString(16)).join(','), 'off', offs[0], offs[1], 'M', e[12].toFixed(1), e[13].toFixed(1), e[14].toFixed(1), 'local', lo.map(x => x.toFixed(3)).join(','), '..', hi.map(x => x.toFixed(3)).join(','), txt.slice(0, 6).join('|'));
}
