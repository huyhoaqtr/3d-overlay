import { readFileSync, writeFileSync } from 'fs';
import { deflateSync } from 'zlib';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
import { buildMeshData } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/meshData';
const [file, out, x0s, y0s, x1s, y1s, wS] = process.argv.slice(2);
if (process.env.NOHSR) (globalThis as any).__noHsr = true;
if (process.env.NOSZ) (globalThis as any).__noSz = true;
if (process.env.ABOVE) (globalThis as any).__above = +process.env.ABOVE;
const buf = readFileSync(file);
const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
const md: any = buildMeshData(m, { glass: true } as any);
const X0 = +x0s, Y0 = +y0s, X1 = +x1s, Y1 = +y1s, W = +(wS || 2400), H = Math.round(W * (Y1 - Y0) / (X1 - X0));
const img = new Uint8Array(W * H * 3).fill(255);
const px = (x: number, y: number) => [(x - X0) / (X1 - X0) * W, (1 - (y - Y0) / (Y1 - Y0)) * H];
const put = (x: number, y: number, c: number) => { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 3; img[i] = (c >> 16) & 255; img[i + 1] = (c >> 8) & 255; img[i + 2] = c & 255; };
const line = (a: number[], b: number[], c: number) => { let [x0, y0] = px(a[0], a[1]), [x1, y1] = px(b[0], b[1]); const n = Math.min(4000, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))) || 1; for (let i = 0; i <= n; i++) put(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, c); };
const tri = (a: number[], b: number[], c: number[], col: number) => { const P = [a, b, c].map(p => px(p[0], p[1])); const minx = Math.max(0, Math.floor(Math.min(...P.map(p => p[0])))), maxx = Math.min(W - 1, Math.ceil(Math.max(...P.map(p => p[0])))), miny = Math.max(0, Math.floor(Math.min(...P.map(p => p[1])))), maxy = Math.min(H - 1, Math.ceil(Math.max(...P.map(p => p[1]))));
  const d = (P[1][1] - P[2][1]) * (P[0][0] - P[2][0]) + (P[2][0] - P[1][0]) * (P[0][1] - P[2][1]); if (Math.abs(d) < 1e-9) return;
  for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) { const l1 = ((P[1][1] - P[2][1]) * (x - P[2][0]) + (P[2][0] - P[1][0]) * (y - P[2][1])) / d, l2 = ((P[2][1] - P[0][1]) * (x - P[2][0]) + (P[0][0] - P[2][0]) * (y - P[2][1])) / d; if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) put(x, y, col); } };
let nl = 0, nt = 0;
const _ord = [...md.chunks.filter((c: any) => c.kind !== 'wire'), ...md.chunks.filter((c: any) => c.kind === 'wire')];
for (const ch of _ord) {
  const p = ch.positions, col = ch.color || 0;
  if (ch.kind === 'wire') { const q = p.length ? p : ch.edges; for (let i = 0; i + 5 < q.length; i += 6) { line([q[i], q[i + 1]], [q[i + 3], q[i + 4]], 0x000000); nl++; } continue; }
  if (ch.kind === 'faceCol' && ch.colors) {   // màu theo đỉnh (Uint16 tuyến tính) -> sRGB
    const cc: any = ch.colors, s2 = (x: number) => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
    for (let i = 0; i + 8 < p.length; i += 9) { const k = i; const c = (s2(cc[k] / 65535) << 16) | (s2(cc[k + 1] / 65535) << 8) | s2(cc[k + 2] / 65535); tri([p[i], p[i + 1]], [p[i + 3], p[i + 4]], [p[i + 6], p[i + 7]], c); nt++; }
    continue;
  }
  if (col !== 0xffffff) for (let i = 0; i + 8 < p.length; i += 9) { tri([p[i], p[i + 1]], [p[i + 3], p[i + 4]], [p[i + 6], p[i + 7]], col); nt++; }
  const e = ch.edges; for (let i = 0; i + 5 < e.length; i += 6) line([e[i], e[i + 1]], [e[i + 3], e[i + 4]], 0x000000);
}
for (const t of md.texts) { const [x, y] = px(t.origin[0], t.origin[1]); const hh = Math.max(2, t.height / (X1 - X0) * W * 0.7); const ww = hh * 0.6 * [...t.text].length; for (let i = 0; i < ww; i++) { put(x + i, y, 0x0000ff); put(x + i, y - hh, 0x0000ff); } for (let j = 0; j < hh; j++) { put(x, y - j, 0x0000ff); put(x + ww, y - j, 0x0000ff); } }
console.log('chunks', md.chunks.length, 'wire segs', nl, 'tris', nt, 'texts', md.texts.length);
// PNG
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t: string, d: Uint8Array) => { const o = new Uint8Array(12 + d.length), dv = new DataView(o.buffer); dv.setUint32(0, d.length); for (let i = 0; i < 4; i++) o[4 + i] = t.charCodeAt(i); o.set(d, 8); dv.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length))); return o; };
const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer); dv.setUint32(0, W); dv.setUint32(4, H); ihdr[8] = 8; ihdr[9] = 2;
const rows = new Uint8Array((W * 3 + 1) * H); for (let y = 0; y < H; y++) rows.set(img.subarray(y * W * 3, (y + 1) * W * 3), y * (W * 3 + 1) + 1);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))].map(b => Buffer.from(b)));
writeFileSync(out, png);
