// Dùng: run.sh lns <file> from to [minLen=15] — instance trong khoảng có đường dài (toạ độ local): handle, M tịnh tiến, điểm đầu/cuối local, flag text/circle cùng instance
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const [a, b] = [+process.argv[3], +process.argv[4]], min = +(process.argv[5] ?? 15);
m.instances.forEach((ins: any, i: number) => { if (i < a || i > b) return; for (const p of ins.parts) for (const sh of p.shells) if (sh.line) { const v = sh.verts; let L = 0; for (let k = 0; k + 5 < v.length; k += 3) L += Math.hypot(v[k+3]-v[k], v[k+4]-v[k+1], v[k+5]-v[k+2]); if (L >= min) { const e = ins.M.elements; console.log(i, 'h', ins.handle, 'n', v.length / 3, 'L', L.toFixed(1), 'first', [v[0], v[1], v[2]].map((x: number) => +x.toFixed(1)), 'last', [v[v.length-3], v[v.length-2], v[v.length-1]].map((x: number) => +x.toFixed(1)), 'M', e[12].toFixed(1), e[13].toFixed(1), e[14].toFixed(1), 'rot', [e[0], e[1], e[4], e[5]].map((x: number) => +x.toFixed(2)).join(','), 'col', p.color?.toString(16)); } } });
