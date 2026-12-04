import { readFileSync } from 'fs';
const raw = readFileSync(process.argv[2]);
const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
const f64 = (o: number) => dv.getFloat64(o, true);
const ok = (x: number, m = 1e6) => Number.isFinite(x) && Math.abs(x) < m;
const seen = new Set<string>();
const t0 = Date.now();
for (let o = 640; o + 80 <= raw.length; o++) {
  const w = f64(o - 8); if (!(w > 1e-3 && w < 1e5)) continue;
  const h = f64(o - 16); if (!(h > 1e-3 && h < 1e5)) continue;
  const ar = w / h; if (!(ar > 0.3 && ar < 4)) continue;
  const cx = f64(o), cy = f64(o + 8), px = f64(o + 16), py = f64(o + 24), pz = f64(o + 32), dx = f64(o + 40), dy = f64(o + 48), dz = f64(o + 56);
  if (![cx, cy, px, py, pz, dx, dy, dz].every(x => ok(x))) continue;
  if (Math.abs(Math.hypot(dx, dy, dz) - 1) > 1e-6) continue;
  let rect: number[] | null = null, sc = 0;
  for (const q of [...Array.from({ length: 653 }, (_, i) => o + 48 + i), ...Array.from({ length: 553 }, (_, i) => o - 600 + i)]) {
    const r = [f64(q), f64(q + 8), f64(q + 16), f64(q + 24)];
    if (q + 32 > raw.length || !r.every(x => ok(x, 50))) continue;
    const dw = r[2] - r[0], dh = r[3] - r[1];
    if (!(dw > 1e-3 && dh > 1e-3 && dw < 20)) continue;
    const sx = dw / w, sy = dh / h, n = Math.round(1 / sx);
    if (Math.abs(sx / sy - 1) > 0.01 || n < 1 || n > 1e4 || Math.abs(n * sx - 1) > 0.01) continue;
    rect = r; sc = 1 / n; break;
  }
  const key = [h, w, cx, cy, px, py, pz, dx, dy, dz].join();
  if (seen.has(key)) continue; seen.add(key);
  console.log(o, 'h', h.toFixed(3), 'w', w.toFixed(3), 'c', cx.toFixed(3), cy.toFixed(3), 'P', px.toFixed(3), py.toFixed(3), pz.toFixed(3), 'D', dx, dy, dz, 'rect', rect && rect.map(x => +x.toFixed(4)), 's', sc);
}
console.log('ms', Date.now() - t0);
