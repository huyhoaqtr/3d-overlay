// Dùng: run.sh pbox <file>  — mọi chunk của bản dựng đầy đủ: loại/màu/độ đục, số tam giác, hộp bao trên giấy
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const md: any = buildMeshData(m, { glass: true } as any);
md.chunks.forEach((ch: any, i: number) => {
  const q = ch.positions; if (!q.length) return;
  const bb = [1e9, 1e9, -1e9, -1e9];
  for (let k = 0; k < q.length; k += 3) { bb[0] = Math.min(bb[0], q[k]); bb[1] = Math.min(bb[1], q[k + 1]); bb[2] = Math.max(bb[2], q[k]); bb[3] = Math.max(bb[3], q[k + 1]); }
  console.log(i, ch.kind, 'color', ch.color?.toString(16), 'op', ch.opacity, 'verts', q.length / 3, 'bb', bb.map((x: number) => +x.toFixed(3)).join(','), Object.keys(ch).join('|'));
});
