import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// smallx <file>: instance không-paper chỉ có đường (không chữ/vòng/mặt), cạnh lớn nhất local < 0.5 ft: histogram theo cạnh (local, trước ma trận)
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const H = new Map<string, number>(); const ex: Record<string, string[]> = {};
m.instances.forEach((ins: any, i: number) => { if (ins.paper) return; let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], ok = true;
 ins.parts.forEach((p: any) => p.shells.forEach((s: any) => { if (!s.line || s.text || s.circle || s.recOnly) { ok = false; return; } const v = s.verts; for (let k = 0; k + 2 < v.length; k += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], v[k+a]); mx[a] = Math.max(mx[a], v[k+a]); } }));
 if (!ok || mn[0] > 1e8) return; const ext = Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]); if (ext >= 0.5) return;
 const b = ext < 0.01 ? '<.01' : ext < 0.03 ? '<.03' : ext < 0.06 ? '<.06' : ext < 0.1 ? '<.1' : ext < 0.2 ? '<.2' : '<.5'; H.set(b, (H.get(b) || 0) + 1); (ex[b] ??= []).length < 4 && ex[b].push(String(ins.handle)); });
console.log([...H].map(x => x.join(':')).join(' ')); for (const k in ex) console.log(k, ex[k].join(','));
