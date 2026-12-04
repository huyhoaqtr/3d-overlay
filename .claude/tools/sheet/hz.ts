import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
// So ảnh z-buffer (mặt, màu chunk) + tổng cạnh giữa bản có/không khử mặt khuất
const W = 2400;
for (const f of process.argv.slice(2)) {
  const buf = readFileSync(f);
  const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const run = (no: boolean) => {
    (globalThis as any).__noHsr = no; const m: any = parseRaw(raw); const t = performance.now(); const md: any = buildMeshData(m, { glass: true } as any); const ms = performance.now() - t;
    let X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity; for (const v of m.views ?? []) { X0 = Math.min(X0, v.crop[0]); Y0 = Math.min(Y0, v.crop[1]); X1 = Math.max(X1, v.crop[2]); Y1 = Math.max(Y1, v.crop[3]); }
    if (!isFinite(X0)) { X0 = 0; Y0 = 0; X1 = 3; Y1 = 2.2; }
    const H = Math.round(W * (Y1 - Y0) / (X1 - X0)), col = new Int32Array(W * H).fill(-1), zb = new Float32Array(W * H).fill(-Infinity);
    let tri = 0, seg = 0;
    const px = (x: number, y: number) => [(x - X0) / (X1 - X0) * W, (1 - (y - Y0) / (Y1 - Y0)) * H];
    for (const [ci, c] of md.chunks.entries()) {
      if (c.kind === 'wire') { seg += c.edges.length / 6; continue; }
      seg += c.edges.length / 6; const p = c.positions, cc = (c.color ?? 0) | (c.kind === 'glass' ? 1 << 30 : 0);
      for (let i = 0; i + 8 < p.length; i += 9) {
        tri++;
        const P = [0, 1, 2].map(j => [...px(p[i + j * 3], p[i + j * 3 + 1]), p[i + j * 3 + 2]]);
        const mnx = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), mxx = Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
        const mny = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))), mxy = Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
        const d = (P[1][1] - P[2][1]) * (P[0][0] - P[2][0]) + (P[2][0] - P[1][0]) * (P[0][1] - P[2][1]); if (Math.abs(d) < 1e-9) continue;
        for (let y = mny; y <= mxy; y++) for (let x = mnx; x <= mxx; x++) {
          const l1 = ((P[1][1] - P[2][1]) * (x + .5 - P[2][0]) + (P[2][0] - P[1][0]) * (y + .5 - P[2][1])) / d, l2 = ((P[2][1] - P[0][1]) * (x + .5 - P[2][0]) + (P[0][0] - P[2][0]) * (y + .5 - P[2][1])) / d, l3 = 1 - l1 - l2;
          if (l1 < 0 || l2 < 0 || l3 < 0) continue; const z = l1 * P[0][2] + l2 * P[1][2] + l3 * P[2][2], q = y * W + x;
          if (z > zb[q]) { zb[q] = z; col[q] = cc; }
        }
      }
    }
    return { col, tri, seg, ms };
  };
  const a = run(true), b = run(false);
  let diff = 0, cov = 0; for (let i = 0; i < a.col.length; i++) { if (a.col[i] >= 0) cov++; if (a.col[i] !== b.col[i]) diff++; }
  console.log(f.split('/').pop(), 'tri', a.tri, '→', b.tri, '| cạnh', a.seg | 0, '→', b.seg | 0, '| build ms', a.ms | 0, '→', b.ms | 0, '| pixel phủ', cov, 'khác', diff);
}
