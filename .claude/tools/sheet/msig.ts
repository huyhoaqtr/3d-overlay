import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
for (const f of process.argv.slice(2)) {
  const buf = readFileSync(f);
  const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const m: any = parseRaw(raw);
  const md: any = buildMeshData(m, { glass: true } as any);
  const h = createHash('md5');
  for (const c of md.chunks) { h.update(c.kind + c.color); h.update(c.positions); h.update(c.edges); }
  for (const t of md.texts) h.update(t.text + t.origin.map((x: number) => x.toFixed(5)).join());
  console.log(f.split('/').pop(), 'chunks', md.chunks.length, 'texts', md.texts.length, 'md5', h.digest('hex'));
}
