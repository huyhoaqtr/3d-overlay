import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const k = +process.argv[3];
const md: any = buildMeshData({ ...m, instances: [m.instances[k]] }, { glass: true } as any, { base: 0, idOf: [0], indices: [k] });
for (const ch of md.chunks) { const q = ch.kind === 'wire' && ch.positions.length ? ch.positions : ch.edges; console.log(ch.kind, q.length / 6, 'segs'); for (let i = 0; i + 5 < q.length && i < 60; i += 6) console.log('  ', [q[i], q[i + 1], q[i + 2], q[i + 3], q[i + 4], q[i + 5]].map(x => x.toFixed(4)).join(' ')); }
console.log(JSON.stringify(m.views.map((v: any) => [v.from, v.to])), 'view s', m.views[0].s, m.views[0].a);
