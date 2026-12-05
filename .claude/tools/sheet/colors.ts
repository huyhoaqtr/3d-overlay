// Dùng: run.sh colors <file> [from to] — thống kê màu (hex) của shell mặt/nét/chữ theo instance trong khoảng, bỏ trắng/đen/xám
import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const [f, a, b] = process.argv.slice(2);
const buf = readFileSync(f);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const cnt = new Map<string, { n: number; ex: number[]; kinds: Set<string> }>();
m.instances.forEach((ins: any, i: number) => {
  if (a && (i < +a || i > +b)) return;
  for (const p of ins.parts) for (const s of p.shells) {
    const c = s.color ?? p.color; if (c === undefined || c < 0) continue;
    const r = (c >> 16) & 255, g = (c >> 8) & 255, bl = c & 255;
    if (!process.env.ALL && Math.max(r, g, bl) - Math.min(r, g, bl) < 24) continue;
    const k = c.toString(16).padStart(6, '0'); const e = cnt.get(k) ?? { n: 0, ex: [], kinds: new Set() };
    e.n++; if (e.ex.length < 4) e.ex.push(i); e.kinds.add(s.text ? 'text' : s.line ? 'line' : s.circle ? 'circle' : s.image ? 'img' : 'face'); cnt.set(k, e);
  }
});
for (const [k, e] of [...cnt].sort((x, y) => y[1].n - x[1].n)) console.log(k, e.n, [...e.kinds].join('/'), 'inst', e.ex.join(','));
