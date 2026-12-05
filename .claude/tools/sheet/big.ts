// Dùng: run.sh big <file> <from> <to> [minVerts]  — liệt kê shell lớn (nhiều đỉnh) trong khoảng instance: màu, độ đục, bbox local
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const a = +process.argv[3], b = +process.argv[4], mv = +(process.argv[5] ?? 200);
for (let i = a; i <= b && i < m.instances.length; i++) {
  const ins = m.instances[i];
  for (const p of ins.parts) for (const s of p.shells) {
    if (s.line || s.text || s.circle || s.image || s.verts.length / 3 < mv) continue;
    const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let k = 0; k < s.verts.length; k += 3) for (let d = 0; d < 3; d++) { bb[d] = Math.min(bb[d], s.verts[k + d]); bb[d + 3] = Math.max(bb[d + 3], s.verts[k + d]); }
    console.log(i, 'h', ins.handle, 'v', s.verts.length / 3, 'color', ((s.color ?? p.color) >>> 0).toString(16), 'op', p.opacity, 'M.t', ins.M.elements.slice(12, 15).map((x: number) => +x.toFixed(1)).join(','), 'bb', bb.map(x => +x.toFixed(1)).join(','));
  }
}
