// Dùng: run.sh vbox <file…> — hộp cắt 3D (clipBox) của từng view cam
import { readFileSync } from 'fs';
import { readStream } from '../../../packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '../../../packages/vsfx-viewer/src/vsfx/parse';
for (const f of process.argv.slice(2)) {
  const b = readFileSync(f); const raw = await readStream(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  const m: any = parseRaw(raw);
  console.log(f.split('/').pop(), (m.views || []).map((v: any) => v.cam ? JSON.stringify(v.clipBox) : '-').join(' | '));
}
