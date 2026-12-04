import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { scanTexts } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/scan';
for (const f of process.argv.slice(2)) { const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer); const t = scanTexts(raw); console.log(f.split('/').pop(), t.length, t.filter((x: any) => x.text.abs).length); }
