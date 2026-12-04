import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
for (const f of process.argv.slice(2)) {
  const buf = readFileSync(f);
  const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const m: any = parseRaw(raw);
  const h = createHash('md5');
  for (const i of m.instances) { h.update(String(!!i.paper) + String(!!i.viewLabel) + String(!!i.annotation)); h.update(new Float64Array(i.M.elements)); for (const p of i.parts) for (const s of p.shells) { h.update(s.verts.length + ':' + (s.line ? 'L' : s.text ? 'T' : 'S')); } }
  console.log(f.split('/').pop(), 'sheet', m.sheet, 'plan', m.plan, 'inst', m.instances.length, 'views', JSON.stringify(m.views), 'md5', h.digest('hex'));
}
