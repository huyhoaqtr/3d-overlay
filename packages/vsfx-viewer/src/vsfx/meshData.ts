/* Dựng lưới (chạy trong worker): triangulate thủ công, áp ma trận instance, gộp theo màu/loại,
 * tính normal và cạnh. Kết quả là các mảng Float32Array thuần để chuyển giao về main thread. */
import * as THREE from 'three';
import { edgesFromTriangles, pruneCoplanarEdgesFast } from './edges';
import type { BuildOptions, ChunkKind, ImageItem, MeshChunk, MeshData, SheetView, Shell, TextItem, Vec3, VsfxModel } from './types';

/** Mặt bằng xoay (bản ghi view lưu góc xoay ở o+64): giấy = (a, b) + s·R(θ)·(x, y). */
const IDM = new THREE.Matrix4();
const vp = (v: SheetView, x: number, y: number): [number, number, number] => v.rot
  ? [v.a + v.s * (v.rot.c * x - v.rot.s * y), v.b + v.s * (v.rot.s * x + v.rot.c * y), 0]
  : [v.a + v.s * x, v.b + v.s * y, 0];

/** Viewport: ma trận mô hình -> giấy (nhìn theo +Y từ phía nam: X→x, Z→y, tỉ lệ s, dời (a, b));
 *  z' = −kz·(Y − y0) để vật gần camera (Y nhỏ) đứng trên khi nhìn từ trên xuống (đúng che khuất bằng depth test). */
/** Kính xanh trong view 3D: pha 65% trắng cho nhạt xuống (người dùng yêu cầu 2026-12-05). */
function lightenGlass(c: number): number {
  const m = (v: number) => Math.round(v + (255 - v) * 0.75);
  return (m(c >> 16 & 255) << 16) | (m(c >> 8 & 255) << 8) | m(c & 255);
}

function viewMatrix(v: SheetView, M: THREE.Matrix4): THREE.Matrix4 {
  const { s, a, b, y0 } = v;
  // độ sâu nén mạnh (kz ≪ s): mặt/đường vẫn che nhau đúng theo depth test nhưng nằm gần như phẳng — camera bản vẽ là phối cảnh nên
  // nếu để z' = −s·Y thì tấm địa hình dài vài chục ft lệch hẳn ra ngoài khung khi nhìn xiên.
  const kz = s * (v.cam ? 0.5 : 0.02) * (v.plan && v.rcp ? -1 : 1);   // view 3D (trực giao): độ sâu gần thật để depth buffer đủ độ phân giải (nén 0.02 → z-fighting, vỡ mảng)
  if (v.plan) { const c = v.rot?.c ?? 1, sn = v.rot?.s ?? 0; return new THREE.Matrix4().set(s * c, -s * sn, 0, a, s * sn, s * c, 0, b, 0, 0, kz, -kz * y0, 0, 0, 0, 1).multiply(M); }   // mặt bằng: X,Y → giấy (xoay theo view.rot), Z cao = gần camera   // mặt bằng: X,Y → giấy, Z cao = gần camera
  if (v.cam) {
    const { u, v: vv, d, p } = v.cam;
    const pu = p[0] * u[0] + p[1] * u[1] + p[2] * u[2], pv = p[0] * vv[0] + p[1] * vv[1] + p[2] * vv[2], pd = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
    return new THREE.Matrix4().set(
      s * u[0], s * u[1], s * u[2], a - s * pu,
      s * vv[0], s * vv[1], s * vv[2], b - s * pv,
      kz * d[0], kz * d[1], kz * d[2], -kz * pd,
      0, 0, 0, 1,
    ).multiply(M);
  }
  const dr = v.dir ?? 1, ax = v.axis === 'x', hc = ax ? 1 : 0, dc = ax ? 0 : 1, cd = ax ? dr : -dr;   // dir = hướng sang phải của giấy theo trục ngang; cd = hệ số độ sâu (gần camera = z' lớn)
  const m = [0, 0, 0, a, 0, 0, s, b, 0, 0, 0, -cd * kz * y0, 0, 0, 0, 1]; m[hc] = dr * s; m[8 + dc] = cd * kz;
  return new THREE.Matrix4().set(...(m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number])).multiply(M);
}

/** Chú thích của view (đầu level, vòng tròn lưới, chữ…) có kích thước tính theo TỈ LỆ IN (cao chữ 0.0098 ft = 3 mm giấy): chỉ VỊ TRÍ được chiếu và
 *  nhân tỉ lệ s, còn hình dạng giữ nguyên kích thước giấy. (Nhân s cho cả hình thì chữ và vòng tròn nhỏ đi 100 lần.) */
function annMatrix(v: SheetView, M: THREE.Matrix4, paperT?: Vec3): THREE.Matrix4 {
  const { s, a, b, y0 } = v, kz = s * (v.cam ? 0.5 : 0.02) * (v.plan && v.rcp ? -1 : 1), e = M.elements;
  const lin = M.clone(); lin.setPosition(0, 0, 0);
  if (v.plan) {
    const px = paperT ? paperT[0] : 0, py = paperT ? paperT[1] : 0;
    const q = vp(v, e[12] - px, e[13] - py), c = v.rot?.c ?? 1, sn = v.rot?.s ?? 0;
    return new THREE.Matrix4().set(c, -sn, 0, 0, sn, c, 0, 0, 0, 0, kz / s, 0, 0, 0, 0, 1).multiply(lin).setPosition(q[0] + c * px - sn * py, q[1] + sn * px + c * py, kz * (e[14] - y0));
  }
  if (v.cam) {
    const { u, v: vv, d, p } = v.cam, dx = e[12] - p[0], dy = e[13] - p[1], dz = e[14] - p[2];
    return new THREE.Matrix4().set(
      u[0], u[1], u[2], 0,
      vv[0], vv[1], vv[2], 0,
      (kz / s) * d[0], (kz / s) * d[1], (kz / s) * d[2], 0,
      0, 0, 0, 1,
    ).multiply(lin).setPosition(
      a + s * (dx * u[0] + dy * u[1] + dz * u[2]),
      b + s * (dx * vv[0] + dy * vv[1] + dz * vv[2]),
      kz * (dx * d[0] + dy * d[1] + dz * d[2]),
    );
  }
  const dr = v.dir ?? 1, ax = v.axis === 'x', hc = ax ? 1 : 0, dc = ax ? 0 : 1, cd = ax ? dr : -dr;
  const m = [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1]; m[hc] = dr; m[8 + dc] = cd * kz / s;
  const A = new THREE.Matrix4().set(...(m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number])).multiply(lin);
  return A.setPosition(a + dr * s * e[12 + hc], b + s * e[14], cd * kz * (e[12 + dc] - y0));
}

/** Shell/đường có kích thước local < 0.5 ft là hình tính theo tỉ lệ in (xem annMatrix). */
function isPaperSizedShell(sh: Shell): boolean {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k + 2 < sh.verts.length; k += 3) for (let d = 0; d < 3; d++) { const x = sh.verts[k + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
  return Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) < 0.5;
}

/** Cắt đa giác (toạ độ giấy x, y; z nội suy) theo khung chữ nhật — Sutherland–Hodgman. */
/** Cắt đa giác theo nửa không gian z ≤ 0 (z' = độ sâu đã chiếu; 0 = mặt phẳng cắt của view): mặt cắt thật, giữ phần phía sau mặt phẳng nhìn từ camera. */
function clipZ(pts: number[][]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], ip = p[2] <= 0, iq = q[2] <= 0;
    if (ip) out.push(p);
    if (ip !== iq) { const t = p[2] / (p[2] - q[2]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 0]); }
  }
  return out;
}

/** Cắt đoạn (đã chiếu) theo hộp cắt 3D của view (Liang–Barsky trong toạ độ mô hình), chiếu lại. null = nằm ngoài hộp. */
function clipSegBox(p: number[], q: number[], box: number[], vm: THREE.Matrix4, inv: THREE.Matrix4): number[][] | null {
  const a = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(inv), b = new THREE.Vector3(q[0], q[1], q[2]).applyMatrix4(inv);
  let t0 = 0, t1 = 1; const A = [a.x, a.y, a.z], D = [b.x - a.x, b.y - a.y, b.z - a.z];
  for (let ax = 0; ax < 3; ax++) for (const [val, dir] of [[box[ax], 1], [box[ax + 3], -1]] as [number, number][]) {
    const num = (A[ax] - val) * dir, den = D[ax] * dir;
    if (Math.abs(den) < 1e-12) { if (num < 0) return null; continue; }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  const o0 = new THREE.Vector3(A[0] + D[0] * t0, A[1] + D[1] * t0, A[2] + D[2] * t0).applyMatrix4(vm), o1 = new THREE.Vector3(A[0] + D[0] * t1, A[1] + D[1] * t1, A[2] + D[2] * t1).applyMatrix4(vm);
  return [[o0.x, o0.y, o0.z], [o1.x, o1.y, o1.z]];
}

/** Cắt đa giác (đã chiếu) theo hộp cắt 3D của view: đổi về toạ độ mô hình (inv), cắt 6 mặt phẳng (Sutherland–Hodgman), chiếu lại (vm). */
function clipBoxProj(pts: number[][], box: number[], vm: THREE.Matrix4, inv: THREE.Matrix4): number[][] {
  const t = new THREE.Vector3();
  let poly = pts.map(q => { t.set(q[0], q[1], q[2]).applyMatrix4(inv); return [t.x, t.y, t.z]; });
  for (let ax = 0; ax < 3 && poly.length; ax++) for (const [val, dir] of [[box[ax], 1], [box[ax + 3], -1]] as [number, number][]) {
    const next: number[][] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], pin = (p[ax] - val) * dir >= 0, qin = (q[ax] - val) * dir >= 0;
      if (pin) next.push(p);
      if (pin !== qin) { const k = (val - p[ax]) / (q[ax] - p[ax]); next.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k]); }
    }
    poly = next;
  }
  return poly.map(q => { t.set(q[0], q[1], q[2]).applyMatrix4(vm); return [t.x, t.y, t.z]; });
}

function clipPoly(pts: number[][], [x0, y0, x1, y1]: [number, number, number, number]): number[][] {
  const sides: [number, number, number][] = [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]];   // trục, giá trị, hướng trong
  let poly = pts;
  for (const [ax, val, dir] of sides) {
    const next: number[][] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const pin = (p[ax] - val) * dir >= 0, qin = (q[ax] - val) * dir >= 0;
      if (pin) next.push(p);
      if (pin !== qin) {
        const t = (val - p[ax]) / (q[ax] - p[ax]);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
      }
    }
    poly = next;
    if (!poly.length) break;
  }
  return poly;
}

/** Hatch chấm của sàn (mặt bằng): file KHÔNG lưu hình hatch (chỉ tham chiếu vật liệu/texture ngoài), ảnh gốc tô chấm ngẫu nhiên -> hiệu chỉnh theo ảnh:
 *  rải chấm (đoạn dài 0.0015 ft giấy) ngẫu nhiên có hạt giống cố định trong tam giác sàn (toạ độ mô hình), ~1 chấm mỗi 0.011 × 0.011 ft giấy. */
function stipple(P: number[][], v: SheetView, seed: number, out: number[]) {
  const cell = 0.00012, area = Math.abs((P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])) / 2 * v.s * v.s;
  let st = (seed ^ 0x9e3779b9) >>> 0;
  const rnd = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let n = area / cell; n = Math.floor(n) + (rnd() < n - Math.floor(n) ? 1 : 0);
  for (let i = 0; i < n; i++) {
    let u = rnd(), w = rnd();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    const x = v.a + v.s * (P[0][0] + u * (P[1][0] - P[0][0]) + w * (P[2][0] - P[0][0])), y = v.b + v.s * (P[0][1] + u * (P[1][1] - P[0][1]) + w * (P[2][1] - P[0][1]));
    const seg = clipSeg([x, y, 0], [x + 0.0015, y, 0], v.crop);
    if (seg) out.push(...seg[0], ...seg[1]);
  }
}

/** Sọc đen dọc của khoảng thông tầng (mặt bằng; hiệu chỉnh theo ảnh — khoảng trống giữa nhà là một tấm ở z = −0.5 ft, 6 tam giác, bbox 24..53 × −40..64):
 *  đường thẳng đứng (theo Y) cách nhau 0.0103 ft giấy, cắt theo tam giác. */
function stripes(P: number[][], v: SheetView, out: number[]) {
  const pitch = 0.0103, xs = P.map(q => v.a + v.s * q[0]);
  for (let px = Math.ceil(Math.min(...xs) / pitch) * pitch; px <= Math.max(...xs); px += pitch) {
    const ys: number[] = [];
    for (let j = 0; j < 3; j++) {
      const p = P[j], q = P[(j + 1) % 3], x0 = v.a + v.s * p[0], x1 = v.a + v.s * q[0];
      if ((x0 <= px) !== (x1 <= px) && x0 !== x1) ys.push(v.b + v.s * (p[1] + (q[1] - p[1]) * ((px - x0) / (x1 - x0))));
    }
    if (ys.length < 2) continue;
    const seg = clipSeg([px, Math.min(...ys), 0], [px, Math.max(...ys), 0], v.crop);
    if (seg) out.push(...seg[0], ...seg[1]);
  }
}

/** Nét gạch–chấm của đường lưới (mặt bằng; hiệu chỉnh theo ảnh gốc): gạch 0.06, hở 0.012, chấm 0.008, hở 0.012 ft giấy; bắt đầu bằng gạch. */
/** Hệ số làm tối màu gần trắng của mô hình 3D (xem tone3D trong buildMeshData) */
const WHITE_TONE = 0.9;

function dashDotSeg(p: number[], q: number[], out: number[]) {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (len < 1e-9) return;
  const pat = [0.06, 0.012, 0.008, 0.012], at = (d: number) => { const t = Math.min(1, d / len); return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]; };
  let d = 0;
  for (let i = 0; d < len; i++) {
    const l = pat[i % 4];
    if (i % 2 === 0) out.push(...at(d), ...at(d + l));
    d += l;
  }
}

/** Chia đoạn thẳng thành các nét đứt (hỗ trợ cả 2D và 3D). Bắt đầu bằng một nét. */
function dashSeg(p: number[], q: number[], dash: number, gap: number, out: number[]) {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  if (len <= dash) { out.push(...p, ...q); return; }
  const at = (d: number) => { const t = d / len; return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]; };
  for (let d = 0; d < len; d += dash + gap) out.push(...at(d), ...at(Math.min(len, d + dash)));
}

/** Tô xám nhạt (#dcdcdc) bên trong các vòng cắt kín của tường/cột trên mặt bằng (fromRecords) để phân biệt rõ khối bê tông cắt với khoảng trống và lưới trục.
 *  Cắt các ngã ba (T-junction), khử đoạn trùng, rồi dùng nửa cạnh có hướng (half-edge) rẽ trái gắt nhất để tách đúng từng mặt kín. */
function fillPlanCut(segs: [number[], number[]][], fo: number[], fcol: number[], c3: THREE.Color) {
  if (segs.length < 3) return;
  const key = (p: number[]) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
  const pts = new Map<string, number[]>(), rawSegs: [string, string][] = [];
  for (const [p0, p1] of segs) {
    const k0 = key(p0), k1 = key(p1);
    if (k0 === k1) continue;
    pts.set(k0, p0); pts.set(k1, p1);
    rawSegs.push([k0, k1]);
  }
  // Tách đoạn nếu có đỉnh khác nằm trên đoạn (ngã ba T giữa 2 tường chạm nhau)
  const splitSegs: [string, string][] = [], allPts = [...pts.entries()];
  for (const [ka, kb] of rawSegs) {
    const a = pts.get(ka)!, b = pts.get(kb)!, dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) continue;
    const minx = Math.min(a[0], b[0]) - 2e-5, maxx = Math.max(a[0], b[0]) + 2e-5;
    const miny = Math.min(a[1], b[1]) - 2e-5, maxy = Math.max(a[1], b[1]) + 2e-5;
    const mids: { k: string; t: number }[] = [];
    for (const [kc, c] of allPts) {
      if (kc === ka || kc === kb || c[0] < minx || c[0] > maxx || c[1] < miny || c[1] > maxy) continue;
      const t = ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / len2;
      if (t <= 1e-4 || t >= 1 - 1e-4) continue;
      const px = a[0] + t * dx - c[0], py = a[1] + t * dy - c[1];
      if (px * px + py * py < 4e-10) mids.push({ k: kc, t });
    }
    if (!mids.length) { splitSegs.push([ka, kb]); continue; }
    mids.sort((u, v) => u.t - v.t);
    let prev = ka;
    for (const m of mids) { if (m.k !== prev) { splitSegs.push([prev, m.k]); prev = m.k; } }
    if (kb !== prev) splitSegs.push([prev, kb]);
  }
  type HalfEdge = { to: string; ang: number; used: boolean };
  const adj = new Map<string, HalfEdge[]>(), seen = new Set<string>();
  for (const [k0, k1] of splitSegs) {
    if (k0 === k1) continue;
    const ek = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
    if (seen.has(ek)) continue;
    seen.add(ek);
    const p0 = pts.get(k0)!, p1 = pts.get(k1)!;
    let l0 = adj.get(k0); if (!l0) adj.set(k0, l0 = []);
    let l1 = adj.get(k1); if (!l1) adj.set(k1, l1 = []);
    l0.push({ to: k1, ang: Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), used: false });
    l1.push({ to: k0, ang: Math.atan2(p0[1] - p1[1], p0[0] - p1[0]), used: false });
  }
  const tau = Math.PI * 2;
  const outers: { poly: number[][]; area: number }[] = [];
  const inners: { poly: number[][]; area: number }[] = [];
  for (const [start, edges] of adj) {
    for (const e0 of edges) {
      if (e0.used) continue;
      const poly: number[][] = [pts.get(start)!];
      let prev = start, cur = e0.to, closed = false;
      e0.used = true;
      for (let step = 0; step < 2000; step++) {
        poly.push(pts.get(cur)!);
        if (cur === start) { closed = true; break; }
        const list = adj.get(cur);
        if (!list || !list.length) break;
        const pPrev = pts.get(prev)!, pCur = pts.get(cur)!;
        const backAng = Math.atan2(pPrev[1] - pCur[1], pPrev[0] - pCur[0]);
        let best: HalfEdge | null = null, bestDelta = Infinity;
        for (const e of list) {
          if (e.used || e.to === prev) continue;
          let d = (backAng - e.ang) % tau;
          if (d <= 1e-9) d += tau;
          if (d < bestDelta) { bestDelta = d; best = e; }
        }
        if (!best) break;
        best.used = true;
        prev = cur; cur = best.to;
      }
      if (!closed || poly.length < 4) continue;
      poly.pop();
      let area = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        area += a[0] * b[1] - b[0] * a[1];
      }
      area *= 0.5;
      if (area > 1e-6 && area < 0.5) outers.push({ poly, area });
      else if (area < -1e-6 && -area < 0.5) inners.push({ poly, area: -area });
    }
  }
  if (!outers.length) return;
  const pip = (pt: number[], poly: number[][]) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  outers.sort((a, b) => a.area - b.area);
  const holesFor = outers.map(() => [] as number[][][]);
  for (const h of inners) {
    for (let i = 0; i < outers.length; i++) {
      if (h.area < outers[i].area * 0.99 && h.poly.every(pt => pip(pt, outers[i].poly))) { holesFor[i].push(h.poly); break; }
    }
  }
  c3.setHex(0xdcdcdc, THREE.SRGBColorSpace);
  for (let i = 0; i < outers.length; i++) {
    const contour = outers[i].poly.map(p => new THREE.Vector2(p[0], p[1]));
    const holes = holesFor[i].map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const all = [contour, ...holes].flat();
    for (const [a, b, c] of tris) for (const v of [all[a], all[b], all[c]]) {
      fo.push(v.x, v.y, -0.001);
      fcol.push(c3.r, c3.g, c3.b);
    }
  }
}

/** Nhân 100 phần tuyến tính 3×3 của ma trận chú thích (giữ nguyên tịnh tiến) khi ở chế độ 3D và ma trận chưa được phóng tỉ lệ in. */
function scaleAnn3D(mat: THREE.Matrix4): THREE.Matrix4 {
  const e = mat.elements;
  if (Math.hypot(e[0], e[1], e[2]) >= 10) return mat;
  const s = mat.clone(), se = s.elements;
  for (let i = 0; i < 11; i++) if (i % 4 !== 3) se[i] *= 100;
  return s;
}

/** Mặt cắt địa hình của view (hiệu chỉnh theo ảnh gốc — file chỉ có vật liệu texture `strokes_ogs.tif`, không có hình hatch):
 *  tấm địa hình = shell lớn nhất (≥ 100 đỉnh, rộng > 100 ft) trong khoảng instance của view; đáy = shell phẳng rộng > 100 ft thấp nhất.
 *  Đường mặt cắt = giao các tam giác của tấm với mặt phẳng y = y0, trả về các điểm (X, Z) sắp theo X. */
function terrainCut(view: SheetView, instances: VsfxModel['instances']): { pts: number[][]; zb: number; zw: number; segs: number[][][] } | null {
  const ax = view.axis === 'x' ? 0 : 1, hz = 1 - ax, vm = viewMatrix(view, new THREE.Matrix4()), pv = new THREE.Vector3();
  const toPaper = (h: number, d: number, z: number) => { const w = [0, 0, z]; w[hz] = h; w[ax] = d; pv.set(w[0], w[1], w[2]).applyMatrix4(vm); return [(pv.x - view.a) / view.s, (pv.y - view.b) / view.s]; };   // (ngang, cao) quy về dạng a + s·x / b + s·z của hatchSegments
  let best: { sh: Shell; M: THREE.Matrix4 } | null = null, zb = Infinity;
  for (let i = view.from; i <= view.to; i++) {
    const ins = instances[i];
    if (ins.paper) continue;
    const e = ins.M.elements;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.line || sh.text || sh.circle || sh.verts.length < 24) continue;
      let xlo = Infinity, xhi = -Infinity, zlo = Infinity, zhi = -Infinity;
      for (let k = 0; k + 2 < sh.verts.length; k += 3) {
        const x = e[hz] * sh.verts[k] + e[4 + hz] * sh.verts[k + 1] + e[8 + hz] * sh.verts[k + 2] + e[12 + hz];
        const z = e[2] * sh.verts[k] + e[6] * sh.verts[k + 1] + e[10] * sh.verts[k + 2] + e[14];
        if (x < xlo) xlo = x; if (x > xhi) xhi = x; if (z < zlo) zlo = z; if (z > zhi) zhi = z;
      }
      if (xhi - xlo < 100) continue;
      if (zhi - zlo < 1e-3) { if (zlo < zb) zb = zlo; }                                     // đáy phẳng
      else if (!best || sh.verts.length > best.sh.verts.length) best = { sh, M: ins.M };
    }
  }
  if (!best || !(zb < Infinity) || best.sh.verts.length < 300) return null;
  const e = best.M.elements, v = best.sh.verts, tri = triangulateShell(best.sh);
  const W = (i: number) => [
    e[hz] * v[i * 3] + e[4 + hz] * v[i * 3 + 1] + e[8 + hz] * v[i * 3 + 2] + e[12 + hz],
    e[ax] * v[i * 3] + e[4 + ax] * v[i * 3 + 1] + e[8 + ax] * v[i * 3 + 2] + e[12 + ax],
    e[2] * v[i * 3] + e[6] * v[i * 3 + 1] + e[10] * v[i * 3 + 2] + e[14]];
  const pts: number[][] = [];
  for (let k = 0; k + 2 < tri.length; k += 3) {
    const P = [W(tri[k]), W(tri[k + 1]), W(tri[k + 2])], hit: number[][] = [];
    for (let j = 0; j < 3; j++) {
      const a = P[j], b = P[(j + 1) % 3], da = a[1] - view.y0, db = b[1] - view.y0;
      if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); hit.push(toPaper(a[0] + (b[0] - a[0]) * t, view.y0, a[2] + (b[2] - a[2]) * t)); }
    }
    if (hit.length === 2) pts.push(hit[0], hit[1]);
  }
  if (pts.length < 4) return null;
  const segs: number[][][] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) segs.push([pts[i], pts[i + 1]]);
  pts.sort((a, b) => a[0] - b[0]);
  return { pts, zb: toPaper(0, view.y0, zb)[1], zw: zb, segs };
}

/** Hatch gạch (đường kẻ) trong vùng giữa mặt cắt địa hình và đáy: các hàng cao `row`, mạch đứng cách `tile`, so le nửa viên theo hàng (đơn vị giấy). */
function hatchSegments(view: SheetView, cut: { pts: number[][]; zb: number; zw: number; segs: number[][][] }, out: number[], hole?: number[] | null) {
  const { a, b, s, crop } = view, row = 0.0074, tile = 0.0316, X = (x: number) => a + s * x, Y = (z: number) => b + s * z;
  const top = (xp: number): number | null => {       // cao độ giấy của mặt cắt tại xp (nội suy), null nếu ngoài
    if (view.fromRecords) {   // mặt địa hình có thể gấp nhiều lớp: lấy giao CAO NHẤT trong các đoạn cắt phủ xp
      let best: number | null = null;
      for (const [p0, p1] of cut.segs) {
        const xa = X(p0[0]), xb = X(p1[0]);
        if (xp < Math.min(xa, xb) - 1e-9 || xp > Math.max(xa, xb) + 1e-9 || Math.abs(xb - xa) < 1e-9) continue;
        const y = Y(p0[1] + (p1[1] - p0[1]) * (xp - xa) / (xb - xa));
        if (best === null || y > best) best = y;
      }
      return best;
    }
    const pts = cut.pts;
    let lo = 0, hi = pts.length - 1;
    if (xp < X(pts[0][0]) || xp > X(pts[hi][0])) return null;
    while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (X(pts[mid][0]) <= xp) lo = mid; else hi = mid; }
    const x0 = X(pts[lo][0]), x1 = X(pts[hi][0]);
    const t = x1 > x0 ? (xp - x0) / (x1 - x0) : 0;
    return Y(pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t);
  };
  const yb = Y(cut.zb), xmin = Math.max(crop[0], X(cut.pts[0][0])), xmax = Math.min(crop[2], X(cut.pts[cut.pts.length - 1][0]));
  const seg = (x0: number, y0: number, x1: number, y1: number) => out.push(x0, y0, 0, x1, y1, 0);
  if (view.fromRecords) {   // HOẠ TIẾT ĐAN RỔ (NGOẠI LỆ có chủ ý theo yêu cầu người dùng 2026-12-05; file không lưu hatch): ô vuông luân phiên 3 nét ngang / 3 nét đứng, chỉ dưới mặt cắt địa hình, chừa hố móng nhà
    const cell = 0.030, q = cell / 4;
    const hx0 = hole ? X(hole[0]) : 1e9, hx1 = hole ? X(hole[2]) : -1e9, hy0 = hole ? Y(hole[1]) : 1e9;   // hole đã ở dạng (ngang, cao) chuẩn hoá
    for (let cy = Math.floor(yb / cell) * cell, ry = 0; cy < crop[3]; cy += cell, ry++) for (let cx = Math.floor(xmin / cell) * cell, rx = 0; cx < xmax; cx += cell, rx++) {
      const x0 = cx, x1 = cx + cell, y0 = cy, y1 = cy + cell;
      if (x0 < xmin || x1 > xmax || y0 < yb || y0 < crop[1] || y1 > crop[3]) continue;
      if (x1 > hx0 && x0 < hx1 && y1 > hy0) continue;
      const t0 = top(x0), t1 = top(x1), tm = top((x0 + x1) / 2);
      if (t0 === null || t1 === null || tm === null || Math.min(t0, t1, tm) < y1) continue;
      const horiz = ((Math.round(cx / cell) + Math.round(cy / cell)) & 1) === 0;
      for (let k = 1; k <= 3; k++) { const o = k * q; if (horiz) seg(x0 + q / 2, y0 + o, x1 - q / 2, y0 + o); else seg(x0 + o, y0 + q / 2, x0 + o, y1 - q / 2); }
    }
  } else
  for (let r = 0, y = yb; y < crop[3]; r++, y += row) {
    const y1 = y + row;
    // các đoạn x mà cả hàng nằm dưới mặt cắt (đủ chiều cao hàng): lấy mẫu mịn 0.003 ft
    let runStart: number | null = null;
    for (let x = xmin; x <= xmax + 1e-9; x += 0.003) {
      const t = top(x), ok = t !== null && t >= y1 && y >= crop[1];
      if (ok && runStart === null) runStart = x;
      if ((!ok || x + 0.003 > xmax) && runStart !== null) {
        const x1 = ok ? x : x - 0.003;
        seg(runStart, y, x1, y); seg(runStart, y1, x1, y1);
        const off = (r % 2) * tile / 2;
        for (let xj = Math.ceil((runStart - off) / tile) * tile + off; xj <= x1; xj += tile) if (xj >= runStart) seg(xj, y, xj, y1);
        runStart = null;
      }
    }
  }
  // đường mặt cắt (trên) và đường đáy
  for (let i = 0; i + 1 < cut.pts.length; i++) {
    const x0 = X(cut.pts[i][0]), x1 = X(cut.pts[i + 1][0]);
    if (x1 < crop[0] || x0 > crop[2]) continue;
    seg(x0, Y(cut.pts[i][1]), x1, Y(cut.pts[i + 1][1]));
  }
  seg(xmin, yb, xmax, yb);
}

/** Cắt đoạn thẳng theo khung (Liang–Barsky); trả null nếu nằm ngoài. */
function clipSeg(p: number[], q: number[], [x0, y0, x1, y1]: [number, number, number, number]): number[][] | null {
  let t0 = 0, t1 = 1;
  const d = [q[0] - p[0], q[1] - p[1]];
  const chk = (pp: number, qq: number) => {
    if (pp === 0) return qq >= 0;
    const r = qq / pp;
    if (pp < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (!chk(-d[0], p[0] - x0) || !chk(d[0], x1 - p[0]) || !chk(-d[1], p[1] - y0) || !chk(d[1], y1 - p[1])) return null;
  const at = (t: number) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  return [at(t0), at(t1)];
}

interface Poly {
  outer: number[];
  holes: number[][];
}

/* Triangulate face list (n, i0..in-1; n âm = lỗ) bằng chiếu lên mặt phẳng Newell + ShapeUtils.
 * Lưu cache vào shell (sh.tri, sh.triFace = chỉ số face của từng tam giác để tô màu theo mặt). */
export function triangulateShell(sh: Shell): Int32Array | Uint16Array {
  if (sh.tri) return sh.tri;
  const { verts, faces } = sh, tri: number[] = [], polys: Poly[] = [], triFace: number[] = [];
  let p = 0;
  while (p < faces.length) {
    const c = faces[p], n = Math.abs(c), idx = Array.from(faces.subarray(p + 1, p + 1 + n));
    if (c > 0 || !polys.length) polys.push({ outer: idx, holes: [] });
    else polys[polys.length - 1].holes.push(idx);
    p += 1 + n;
  }
  const V = (i: number) => new THREE.Vector3(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]);
  for (let fi = 0; fi < polys.length; fi++) {
    const { outer, holes } = polys[fi], before = tri.length;
    const mark = () => { for (let t = before; t < tri.length; t += 3) triFace.push(fi); };
    if (outer.length === 3 && !holes.length) { tri.push(...outer); mark(); continue; }
    const nrm = new THREE.Vector3();
    for (let i = 0; i < outer.length; i++) {
      const a = V(outer[i]), b = V(outer[(i + 1) % outer.length]);
      nrm.x += (a.y - b.y) * (a.z + b.z); nrm.y += (a.z - b.z) * (a.x + b.x); nrm.z += (a.x - b.x) * (a.y + b.y);
    }
    if (nrm.lengthSq() === 0) continue;
    nrm.normalize();
    const u = new THREE.Vector3(Math.abs(nrm.x) > .9 ? 0 : 1, Math.abs(nrm.x) > .9 ? 1 : 0, 0).cross(nrm).normalize();
    const w = new THREE.Vector3().crossVectors(nrm, u);
    const to2 = (i: number) => { const q = V(i); return new THREE.Vector2(q.dot(u), q.dot(w)); };
    // Vòng ghi kín bằng điểm cuối trùng điểm đầu (file school.vsfx: các vòng lỗ của mặt địa hình): ShapeUtils tự bỏ điểm trùng đó
    // và trả chỉ số theo vòng ĐÃ rút gọn, nên phải rút gọn cùng cách trước khi ghép chỉ số — nếu không, các vòng sau bị lệch chỉ số
    // và tam giác nối sai đỉnh (ra mảnh thừa phủ vào lỗ).
    const loops = [outer, ...holes].map(l => {
      if (l.length > 3 && to2(l[0]).equals(to2(l[l.length - 1]))) return l.slice(0, -1);
      return l;
    });
    const all = loops.flat();
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(loops[0].map(to2), loops.slice(1).map(h => h.map(to2))))
      tri.push(all[a], all[b], all[c]);
    mark();
  }
  // Cache dạng mảng có kiểu (không phải number[]): model lớn (MP14-CTD: ~37 triệu tam giác) giữ cache này cho mọi shell — number[] tốn 8 byte/phần tử
  // trên Safari (≈ 1 GB) so với 2–4 byte; iPad tràn RAM ở bước dựng lưới.
  sh.triFace = polys.length <= 65535 ? Uint16Array.from(triFace) : Int32Array.from(triFace);
  return (sh.tri = verts.length / 3 <= 65535 ? Uint16Array.from(tri) : Int32Array.from(tri));
}

/* Kính: file không lưu transparency, nên nhận diện theo heuristic:
 * màu xanh (B > R + 40) VÀ tấm mỏng (chiều nhỏ nhất ≤ 30 mm, chiều thứ hai ≥ 200 mm). */
/** Cạnh của lưới tam giác rời = EdgesGeometry (góc 25°) rồi lọc cạnh thừa do T-junction; kết quả giống từng số với bản dùng THREE.EdgesGeometry + pruneCoplanarEdges (đã so trên hàng nghìn shell). */
export function edgesPruned(pos: Float32Array, silhouette = false): Float32Array {
  // Cạnh gấp THẬT (hai mặt lệch > 25°, không ngược chiều) chạm suốt chiều dài đoạn nên bước lọc T-junction luôn giữ nguyên -> không đưa vào bước lọc.
  // Kết quả như cũ nhưng nhanh hơn nhiều với lưới cong chia dày (cột thép có góc lượn, ống — MP14-CTD-…_250619.vsfx 37 triệu tam giác: lọc mọi cạnh
  // mất ~6 phút CPU vì tam giác dài mảnh phủ hàng chục ô lưới không gian).
  const { all, hard } = edgesFromTriangles(pos, 25, true, silhouette);
  if (hard >= all.length) return all;
  const rest = pruneCoplanarEdgesFast(pos, all.subarray(hard));
  if (!hard) return rest;
  const out = new Float32Array(hard + rest.length);
  out.set(all.subarray(0, hard));
  out.set(rest, hard);
  return out;
}

/** Kính trắng nằm trong khung (cửa sổ IFC dạng INSERT như factory.vsfx: `OdIfcRepresentationMap`, mọi shell cùng màu ffffff/dcdcdc nên
 *  heuristic màu không nhận ra). Một shell được coi là LÁ KÍNH khi: là tấm hộp rất mỏng (hộp ≤ 8 đỉnh, dày ≤ 5.5 mm, hai chiều kia ≥ 300 mm và ≤ 2 500 mm, dài ≥ 50 × dày; chặn tấm cao 2.6 m 6 mm của mp.vsfx — lá cửa, không phải ô cửa sổ),
 *  màu trung tính SÁNG (3 kênh chênh ≤ 24 và kênh thấp nhất ≥ c0), VÀ trong cùng part có shell khác dày hơn mà hộp bao của nó chứa trọn tấm này,
 *  rộng hơn ≥ 10 mm mỗi chiều dài (= khung ôm quanh kính). Ngưỡng chặt có chủ ý: thử trên các file IFC mẫu, nới dày tới 8 mm hay
 *  bỏ điều kiện màu thì lá cửa gỗ (file_16: tấm 825×8×1797 màu d3c7ab trong IfcDoor) và tấm 6 mm của mp.vsfx cũng bị coi là kính.
 *  Chỉ xét part ≤ 64 shell (tránh O(n²)). Kết quả lưu theo part. */
const framedPaneCache = new WeakMap<object, Set<Shell>>();
export function framedPanes(part: { shells: Shell[]; color?: number }, unitMM: number): Set<Shell> {
  const hit = framedPaneCache.get(part);
  if (hit) return hit;
  const out = new Set<Shell>();
  framedPaneCache.set(part, out);
  const shells = part.shells;
  if (shells.length < 2 || shells.length > 64) return out;
  const col = part.color ?? 0, cr = (col >> 16) & 255, cg = (col >> 8) & 255, cb = col & 255;
  if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) > 24 || Math.min(cr, cg, cb) < 0xc0) return out;   // chỉ màu trung tính sáng (trắng / xám nhạt)
  const boxes = shells.map(sh => {
    const v = sh.verts, b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let k = 0; k < v.length; k += 3) for (let d = 0; d < 3; d++) { const x = v[k + d] * unitMM; if (x < b[d]) b[d] = x; if (x > b[3 + d]) b[3 + d] = x; }
    return b;
  });
  const tol = 1;                                      // mm
  for (let i = 0; i < shells.length; i++) {
    if (shells[i].line || shells[i].text || shells[i].verts.length > 8 * 3) continue;   // lá kính là HỘP đơn giản (≤ 8 đỉnh); loại đĩa/mặt bích tròn nhiều đỉnh
    const a = boxes[i], ext = [a[3] - a[0], a[4] - a[1], a[5] - a[2]];
    const order = [0, 1, 2].sort((x, y) => ext[x] - ext[y]);
    const t = ext[order[0]], big1 = ext[order[1]], big2 = ext[order[2]];
    if (!(t > 0 && t <= 5.5 && big1 >= 300 && big2 <= 2500 && t * 50 <= big2)) continue;
    for (let j = 0; j < shells.length; j++) {
      if (j === i || shells[j].line || shells[j].text) continue;
      const f = boxes[j];
      if ([0, 1, 2].some(d => f[d] > a[d] + tol || f[3 + d] < a[3 + d] - tol)) continue;                 // hộp khung phải chứa hộp kính
      if (f[3 + order[0]] - f[order[0]] < t * 2) continue;                                                // khung dày hơn kính
      if (f[3 + order[1]] - f[order[1]] < big1 + 10 || f[3 + order[2]] - f[order[2]] < big2 + 10) continue; // và rộng hơn ≥ 10 mm mỗi chiều
      out.add(shells[i]);
      break;
    }
  }
  return out;
}

/** Shell dạng TẤM mỏng (lá kính): đo theo hệ trục của mặt lớn nhất — pháp tuyến n, cạnh đầu u, w = n × u — nên tấm đặt nghiêng vẫn đúng,
 *  còn thanh chéo (tay vịn cầu thang 25×25 mm: hộp AABB phình thành 25×1754×2794) không bị nhận nhầm vì một chiều trong mặt chỉ 25 mm.
 *  Tấm: dày ≤ 30 mm, hai chiều trong mặt ≥ 200 mm (hoặc hệ mét bị fallback unitMM = 1: dày ≤ 0.05, rộng ≥ 0.2 và ≥ 8 × dày). */
export function isPanel(sh: Shell, unitMM = 1): boolean {
  const v = sh.verts, f = sh.faces;
  let best = 0, nx = 0, ny = 0, nz = 0, ux = 0, uy = 0, uz = 0;
  for (let k = 0; k < f.length;) {
    const n = Math.abs(f[k]);
    if (f[k] > 0 && n >= 3) {
      const i0 = f[k + 1] * 3, i1 = f[k + 2] * 3, i2 = f[k + 3] * 3;
      const ax = v[i1] - v[i0], ay = v[i1 + 1] - v[i0 + 1], az = v[i1 + 2] - v[i0 + 2];
      const bx = v[i2] - v[i0], by = v[i2 + 1] - v[i0 + 1], bz = v[i2 + 2] - v[i0 + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      const area = cx * cx + cy * cy + cz * cz;
      if (area > best) { best = area; nx = cx; ny = cy; nz = cz; ux = ax; uy = ay; uz = az; }
    }
    k += 1 + n;
  }
  if (!best) return false;
  const ni = 1 / Math.sqrt(best), ul = Math.hypot(ux, uy, uz);
  if (!ul) return false;
  nx *= ni; ny *= ni; nz *= ni; ux /= ul; uy /= ul; uz /= ul;
  const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux;
  const span = (dx: number, dy: number, dz: number) => {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < v.length; k += 3) { const d = v[k] * dx + v[k + 1] * dy + v[k + 2] * dz; if (d < lo) lo = d; if (d > hi) hi = d; }
    return (hi - lo) * unitMM;
  };
  const t = span(nx, ny, nz), s = Math.min(span(ux, uy, uz), span(wx, wy, wz));
  return (t <= 30 && s >= 200) || (unitMM === 1 && t <= 0.05 && s >= 0.2 && s >= t * 8);
}

export function isGlass(color: number, sh: Shell, unitMM = 1): boolean {
  const r = color >> 16 & 255, g = color >> 8 & 255, b = color & 255;
  // xanh rõ (B > R + 40), hoặc kính nhạt ngả cyan (G >= B > R: fbffff của mặt bàn kính #110 trong file_13, dae3e0 — loại xám/trắng lạnh B > G > R như bồn tắm dde1e5 hay khung nhôm e6e9eb ở revit.vsfx)
  if (!(b > r + 40 || (r >= 0xd0 && b > r && g >= b))) return false;   // kính nhạt: chỉ khi RẤT sáng (R ≥ d0) và G ≥ B, để các tấm xám/trắng lạnh thường không bị coi là kính
  const v = sh.verts, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < v.length; k += 3) for (let d = 0; d < 3; d++) { mn[d] = Math.min(mn[d], v[k + d]); mx[d] = Math.max(mx[d], v[k + d]); }
  const ext = mx.map((x, d) => (x - mn[d]) * unitMM).sort((a, c) => a - c);
  // Hỗ trợ cả file IFC hệ mét bị fallback unitMM = 1 (vd file_10.vsfx: tấm kính dày ~0.02m, rộng ~0.71m)
  const thin = (t: number) => (t <= 30 && ext[1] >= 200) || (unitMM === 1 && t <= 0.05 && ext[1] >= 0.2 && ext[1] >= t * 8);
  if (thin(ext[0])) return true;
  if (!(ext[1] >= 200 || (unitMM === 1 && ext[1] >= 0.2))) return false;
  // Tấm kính đặt nghiêng (vd lá kính cửa chớp 368201 ở mp.vsfx): AABB bị phình theo góc nghiêng -> đo bề dày theo pháp tuyến của mặt lớn nhất
  const f = sh.faces;
  let bestArea = 0, nx = 0, ny = 0, nz = 0;
  for (let k = 0; k < f.length;) {
    const n = Math.abs(f[k]);
    if (f[k] > 0 && n >= 3) {
      const i0 = f[k + 1] * 3, i1 = f[k + 2] * 3, i2 = f[k + 3] * 3;
      const ax = v[i1] - v[i0], ay = v[i1 + 1] - v[i0 + 1], az = v[i1 + 2] - v[i0 + 2];
      const bx = v[i2] - v[i0], by = v[i2 + 1] - v[i0 + 1], bz = v[i2 + 2] - v[i0 + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      const area = cx * cx + cy * cy + cz * cz;
      if (area > bestArea) { bestArea = area; nx = cx; ny = cy; nz = cz; }
    }
    k += 1 + n;
  }
  if (!bestArea) return false;
  const inv = 1 / Math.sqrt(bestArea);
  nx *= inv; ny *= inv; nz *= inv;
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < v.length; k += 3) {
    const d = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return thin((hi - lo) * unitMM);
}

/** bbox world [x0, y0, z0, x1, y1, z1] của instance (lấy mẫu ≤ ~60 đỉnh mỗi shell — đủ cho chọn ô / phân loại); null nếu không có đỉnh. */
export function instanceBox(ins: VsfxModel['instances'][number]): number[] | null {
  const e = ins.M.elements;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of ins.parts) for (const sh of p.shells) {
    const v = sh.verts, step = Math.max(3, Math.floor(v.length / 60) * 3);
    for (let k = 0; k + 2 < v.length; k += step) {
      const x = e[0] * v[k] + e[4] * v[k + 1] + e[8] * v[k + 2] + e[12], y = e[1] * v[k] + e[5] * v[k + 1] + e[9] * v[k + 2] + e[13], z = e[2] * v[k] + e[6] * v[k + 1] + e[10] * v[k + 2] + e[14];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
  }
  return x1 >= x0 ? [x0, y0, z0, x1, y1, z1] : null;
}

/** Vật "chi tiết" (xem BuildOptions.detailSize): bbox world của instance nhỏ, hoặc mảnh dài (ống, thanh, lan can). */
export function isDetail(box: number[], size: number): boolean {
  const d = [box[3] - box[0], box[4] - box[1], box[5] - box[2]].sort((p, q) => q - p);
  return d[0] <= size || d[1] <= size / 8;
}

interface Acc {
  cell?: string;
  detail?: boolean;
  kind: ChunkKind;
  color: number;
  opacity: number;
  pos: Float32Array[];
  nor: Float32Array[];
  col: Uint16Array[];
  edg: Float32Array[];
  idx?: Uint32Array[];
  iRanges?: number[];
  ranges: number[];
  vCount: number;
  eCount: number;
  iCount: number;
}

const concat = (parts: Float32Array[], total: number): Float32Array => {
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

const concatU16 = (parts: Uint16Array[], total: number): Uint16Array => {
  const out = new Uint16Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

function fillColorU16(len: number, hex: number, c3: THREE.Color): Uint16Array {
  c3.setHex(hex, THREE.SRGBColorSpace);
  const r = Math.round(c3.r * 65535);
  const g = Math.round(c3.g * 65535);
  const b = Math.round(c3.b * 65535);
  const out = new Uint16Array(len);
  for (let i = 0; i < len; i += 3) {
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
  }
  return out;
}

/* Gộp mọi shell cùng vật liệu (loại + màu) của TOÀN model thành một khối lưới, kèm bảng range để biết
 * đoạn nào thuộc entity nào (chọn / ẩn / cô lập). Draw call = số vật liệu, không phụ thuộc số entity
 * (file Revit > 11 000 shell, mp.vsfx 2 389 instance). Triangulate/normal/cạnh vẫn tính theo từng part
 * nên kết quả hình học giống bản trước. */
/** Gán id đối tượng (đơn vị chọn/ẩn) cho từng instance, id cấp theo thứ tự xuất hiện. Một đối tượng = một PHẦN TỬ
 *  trong file: các instance cùng `handle` (IFC: node; Revit: Element ID) gộp chung, như viewer gốc (vd tường + các
 *  INSERT trong cùng node IFC; vách kính Revit gồm nhiều thanh). Instance không có handle thì gộp theo `group`.
 *  Dùng chung cho buildMeshData và inspectEntity để id trên màn hình khớp với dữ liệu trong worker. */
/** Kiểm tra một instance có phải thành phần chú thích / trắc đạc (lưới, cao độ, giấy...) không */
export function isAnnotationInstance(ins: VsfxModel['instances'][number]): boolean {
  if (ins.annotation || ins.paper || ins.viewLabel) return true;
  const name = ins.name || '';
  if (/^(Level|Grid|Levels|Grids|Dimensions|Reference Planes?|Annotations?)(\s*:|$)/i.test(name)) return true;
  return false;
}

const GENERIC_NAME = /^(tv|Element|\(block\)|OdIfcRepresentationMap)$/; export function entityIds(instances: VsfxModel['instances']): { idOf: number[]; names: string[]; handles: string[]; unselectable: number[] } {
  const idOf: number[] = [], names: string[] = [], handles: string[] = [], unselectableIds = new Set<number>(), idByKey = new Map<string, number>();
  instances.forEach((ins, i) => {
    const annot = isAnnotationInstance(ins);
    const key = annot
      ? `annot:${ins.handle != null ? ins.handle : ins.group != null ? ins.group : i}`
      : (ins.handle != null ? `h:${ins.handle}` : ins.group != null ? `g:${ins.group}` : `i:${i}`);
    let id = idByKey.get(key);
    if (id === undefined) {
      idByKey.set(key, id = names.length);
      names.push(ins.name);
      handles.push(ins.handle ?? `#${id}`);
      if (annot) unselectableIds.add(id);
    } else if (GENERIC_NAME.test(names[id]) && !GENERIC_NAME.test(ins.name)) {
      names[id] = ins.name;   // ưu tiên tên entity thật (INSERT thường đứng trước entity chính trong luồng)
    }
    if (annot) unselectableIds.add(id);
    idOf.push(id);
  });
  return { idOf, names, handles, unselectable: Array.from(unselectableIds) };
}

/** Tính gốc toạ độ dời (RTC - Relative to Center) cho model có toạ độ lớn (vd toạ độ trắc địa EPSG > 1 000 000 mm).
 *  Nếu toạ độ nhỏ thông thường (≤ 1 000 000 mm), trả về undefined (không dời). */
export function computeModelOrigin(model: VsfxModel): Vec3 | undefined {
  if (model.sheet || model.plan || !model.instances.length) return undefined;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (const ins of model.instances) {
    if (ins.paper) continue;
    const e = ins.M.elements;
    const x = e[12], y = e[13], z = e[14];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  // Nếu ma trận instance không mang toạ độ lớn (vd ma trận đơn vị), kiểm tra thêm toạ độ đỉnh của một số shell
  if (Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minY), Math.abs(maxY)) <= 1e6) {
    let checked = 0;
    for (const ins of model.instances) {
      if (ins.paper) continue;
      const e = ins.M.elements;
      for (const p of ins.parts) {
        for (const sh of p.shells) {
          if (sh.verts.length >= 3) {
            const vx = e[0] * sh.verts[0] + e[4] * sh.verts[1] + e[8] * sh.verts[2] + e[12];
            const vy = e[1] * sh.verts[0] + e[5] * sh.verts[1] + e[9] * sh.verts[2] + e[13];
            const vz = e[2] * sh.verts[0] + e[6] * sh.verts[1] + e[10] * sh.verts[2] + e[14];
            if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
            if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
            if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;
            checked++;
            if (checked >= 20) break;
          }
        }
        if (checked >= 20) break;
      }
      if (checked >= 20) break;
    }
  }

  const maxCoord = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minY), Math.abs(maxY));
  if (!Number.isFinite(maxCoord) || maxCoord <= 1e6) return undefined;

  return [
    Math.round((minX + maxX) / 2),
    Math.round((minY + maxY) / 2),
    Math.round((minZ + maxZ) / 2),
  ];
}

/** Chiều cao mô hình + ngưỡng lọc cạnh siêu nhỏ (bình phương, đơn vị file) theo kích thước toàn model (lấy mẫu đỉnh). */
export function modelScale(instances: VsfxModel['instances'], unitMM: number): { modelHeight: number; minEdgeLenSq: number } {
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (const ins of instances) {
    if (ins.paper) continue;
    const me = ins.M.elements;
    for (const part of ins.parts) {
      for (const sh of part.shells) {
        if (sh.line || sh.text) continue;
        const v = sh.verts;
        const step = Math.max(3, Math.floor(v.length / 30) * 3);
        for (let k = 0; k < v.length; k += step) {
          const x = me[0] * v[k] + me[4] * v[k + 1] + me[8] * v[k + 2] + me[12];
          const y = me[1] * v[k] + me[5] * v[k + 1] + me[9] * v[k + 2] + me[13];
          const z = me[2] * v[k] + me[6] * v[k + 1] + me[10] * v[k + 2] + me[14];
          if (x < xMin) xMin = x; if (x > xMax) xMax = x;
          if (y < yMin) yMin = y; if (y > yMax) yMax = y;
          if (z < zMin) zMin = z; if (z > zMax) zMax = z;
        }
      }
    }
  }
  const modelHeight = (zMax > zMin && isFinite(zMax) && isFinite(zMin)) ? (zMax - zMin) : 0;
  const spanRaw = (isFinite(xMax) && isFinite(yMax) && isFinite(zMax)) ? Math.max(xMax - xMin, yMax - yMin, zMax - zMin) : 0;
  const spanM = spanRaw * ((unitMM || 1) / 1000);
  const minEdgeM = spanM < 5 ? 0 : Math.min(0.02, spanM * 0.0003);
  return { modelHeight, minEdgeLenSq: minEdgeM > 0 ? ((minEdgeM * 1000) / (unitMM || 1)) ** 2 : 0 };
}

/** `slice`: dựng lưới cho MỘT LÁT liên tiếp của danh sách instance (dựng song song nhiều worker): `base` = chỉ số toàn cục của instance đầu lát, `idOf` = bảng id đối tượng TOÀN CỤC
 *  (tính một lần từ cả danh sách instance). Chỉ dùng cho model thường (không phải bản vẽ). */
/** Khử mặt khuất cho view không phải mặt bằng (mặt đứng/mặt cắt): file lưu cả mô hình 3D cho mỗi viewport nên chiếu xuống giấy còn cả mặt sau/nội thất bị che.
 *  Raster độ sâu BẢO TOÀN: ô chỉ tính "được che" khi nằm TRỌN trong một mặt đặc; mỗi ô lưu độ sâu XA NHẤT của mặt che (z' lớn = gần camera → min z' của mặt).
 *  Tam giác chỉ bị bỏ khi mọi ô trong hộp bao của nó đều có mặt che gần hơn điểm gần nhất của nó (kèm dung sai) → ảnh không đổi, chỉ bớt tam giác. */
interface Occ { cx0: number; cy0: number; cell: number; nx: number; ny: number; cover: Float32Array; eps: number; tris: number[] }
function makeOcc(v: SheetView): Occ {
  const [x0, y0, x1, y1] = v.crop, N = 1536, cell = Math.max(x1 - x0, y1 - y0) / N;
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell));
  return { cx0: x0, cy0: y0, cell, nx, ny, cover: new Float32Array(nx * ny).fill(-Infinity), eps: v.s * 0.001, tris: [] };
}
function fillOcc(o: Occ): void {
  const { cx0, cy0, cell, nx, ny, cover } = o, t = o.tris, L = new Float64Array(ny + 1), R = new Float64Array(ny + 1);
  for (let k = 0; k + 8 < t.length; k += 9) {
    const ax = t[k], ay = t[k + 1], bx = t[k + 3], by = t[k + 4], cx = t[k + 6], cy = t[k + 7];
    const ymin = Math.min(ay, by, cy), ymax = Math.max(ay, by, cy), zmin = Math.min(t[k + 2], t[k + 5], t[k + 8]);
    if (ymax - ymin < cell || Math.max(ax, bx, cx) - Math.min(ax, bx, cx) < cell) continue;
    const jlo = Math.max(0, Math.ceil((ymin - cy0) / cell)), jhi = Math.min(ny, Math.floor((ymax - cy0) / cell));
    if (jhi - jlo < 1) continue;
    for (let j = jlo; j <= jhi; j++) {
      const y = cy0 + j * cell; let lo = Infinity, hi = -Infinity;
      const edge = (px: number, py: number, qx: number, qy: number) => {
        if (py === qy || (y < Math.min(py, qy)) || (y > Math.max(py, qy))) return;
        const x = px + (qx - px) * (y - py) / (qy - py); if (x < lo) lo = x; if (x > hi) hi = x;
      };
      edge(ax, ay, bx, by); edge(bx, by, cx, cy); edge(cx, cy, ax, ay);
      L[j] = lo; R[j] = hi;
    }
    for (let j = jlo; j < jhi; j++) {
      const lo = Math.max(L[j], L[j + 1]) + 1e-9, hi = Math.min(R[j], R[j + 1]) - 1e-9;
      if (!(hi > lo)) continue;
      const i0 = Math.max(0, Math.ceil((lo - cx0) / cell)), i1 = Math.min(nx - 1, Math.floor((hi - cx0) / cell) - 1);
      for (let i = i0; i <= i1; i++) { const q = j * nx + i; if (cover[q] < zmin) cover[q] = zmin; }
    }
  }
  o.tris = [];
}
function occHidden(o: Occ, P: number[][]): boolean {
  const { cx0, cy0, cell, nx, ny, cover, eps } = o;
  const x0 = Math.min(P[0][0], P[1][0], P[2][0]), x1 = Math.max(P[0][0], P[1][0], P[2][0]), y0 = Math.min(P[0][1], P[1][1], P[2][1]), y1 = Math.max(P[0][1], P[1][1], P[2][1]);
  const i0 = Math.max(0, Math.floor((x0 - cx0) / cell)), i1 = Math.min(nx - 1, Math.floor((x1 - cx0) / cell));
  const j0 = Math.max(0, Math.floor((y0 - cy0) / cell)), j1 = Math.min(ny - 1, Math.floor((y1 - cy0) / cell));
  if (i1 < i0 || j1 < j0 || (i1 - i0 + 1) * (j1 - j0 + 1) > 40000) return false;
  const zmax = Math.max(P[0][2], P[1][2], P[2][2]) + eps;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (!(cover[j * nx + i] > zmax)) return false;
  return true;
}

/** Khử NÉT khuất: chia đoạn (6 số/đoạn: x y z x y z, z = độ sâu đã chiếu) thành các mẫu ~8 ô raster, bỏ mẫu có giữa đoạn nằm sau một mặt đặc đã phủ trọn ô (như `occHidden` cho tam giác). Giữ phần nhìn thấy. */
function visibleSegs(o: Occ, e: ArrayLike<number>): Float32Array {
  const out: number[] = [], { cx0, cy0, cell, nx, ny, cover, eps } = o;
  const hid = (x: number, y: number, z: number) => { const i = Math.floor((x - cx0) / cell), j = Math.floor((y - cy0) / cell); return i >= 0 && j >= 0 && i < nx && j < ny && cover[j * nx + i] > z + eps; };
  for (let k = 0; k + 5 < e.length; k += 6) {
    const ax = e[k], ay = e[k + 1], az = e[k + 2], bx = e[k + 3], by = e[k + 4], bz = e[k + 5];
    const n = Math.max(1, Math.min(160, Math.ceil(Math.hypot(bx - ax, by - ay) / (cell * 8)))), at = (t: number) => [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t];
    let st = -1;
    for (let i = 0; i < n; i++) {
      const m = at((i + 0.5) / n), vis = !hid(m[0], m[1], m[2]);
      if (vis && st < 0) st = i;
      if ((!vis || i === n - 1) && st >= 0) { const en = vis ? n : i, p = at(st / n), q = at(en / n); out.push(p[0], p[1], p[2], q[0], q[1], q[2]); st = -1; }
    }
  }
  return Float32Array.from(out);
}

export function buildMeshData(model: VsfxModel, { debugColors, glass: glassOn, noEdges, quantEdges, indexed, origin: optOrigin, edgeMaxTris, detailSize, minEdgeLenSq: optMinEdge, noCells }: BuildOptions, slice?: { base: number; idOf: number[]; indices?: number[] }): MeshData {
  const origin = optOrigin ?? (!slice ? computeModelOrigin(model) : undefined);
  const [ox, oy, oz] = origin ?? [0, 0, 0];
  const { instances, unitMM } = model;
  const accs = new Map<string, Acc>();
  const v = new THREE.Vector3(), c3 = new THREE.Color();
  const { idOf, names: entities, handles, unselectable } = slice ? { idOf: slice.idOf, names: [] as string[], handles: [] as string[], unselectable: [] as number[] } : entityIds(instances);
  const base = slice?.base ?? 0;
  const texts: TextItem[] = [];
  const images: ImageItem[] = [];
  /** model 3D (không phải bản vẽ): chú thích nhỏ (chữ level, ký hiệu lưới) phóng theo tỉ lệ in — xem scaleAnn3D. Bản vẽ (sheet/plan) KHÔNG phóng:
   *  instance trang giấy (khung tên, nhãn view) cũng không có view nên trước đây bị phóng ×100, camera fit theo chữ -> bản vẽ thu thành một chấm. */
  const ann3D = !model.sheet && !model.plan;
  // Mô hình 3D: màu gần trắng (mọi kênh ≥ E6 — nhiều file Revit/IFC lưu mặt FFFFFF) ánh sáng chiếu vào thành trắng tinh, lẫn với nền sáng ->
  // hạ nhẹ độ sáng (× 0.9: FFFFFF -> E6E6E6), giữ sắc độ. Chỉ áp ngoài viewport/bản vẽ (giấy trắng như ảnh gốc) và không áp cho màu thật.
  const tone3D = (c: number) => {
    if (!ann3D) return c;
    const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    if (r < 0xe6 || g < 0xe6 || b < 0xe6) return c;
    const k = WHITE_TONE;
    return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k);
  };

  // Ước tính kích thước mô hình để scale độ lệch dz cho IfcSite và ngưỡng lọc cạnh siêu nhỏ theo tỉ lệ model
  const scale = modelScale(instances, unitMM);
  const modelHeight = scale.modelHeight;
  const minEdgeLenSq = optMinEdge ?? scale.minEdgeLenSq;

  // vùng XY của mô hình (shell lưới, không tính chú thích) — dùng để nhận ra đường lưới mang ma trận bậy trong mặt bằng
  let planBounds: number[] | null = null;
  const gridCols: { x: number; lo: number; hi: number }[] = [];
  const gridAxisX: number[] = [], gridAxisY: number[] = [];
  if (model.sheet && model.views?.some(w => w.plan)) {
    const B = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ins of instances) {
      if (ins.paper) continue;
      const e = ins.M.elements;
      for (const p of ins.parts) for (const sh of p.shells) {
        if (sh.line || sh.text || isPaperSizedShell(sh)) continue;
        for (let k = 0; k + 2 < sh.verts.length; k += 3) {
          const x = e[0] * sh.verts[k] + e[4] * sh.verts[k + 1] + e[8] * sh.verts[k + 2] + e[12], y = e[1] * sh.verts[k] + e[5] * sh.verts[k + 1] + e[9] * sh.verts[k + 2] + e[13];
          if (x < B[0]) B[0] = x;
          if (y < B[1]) B[1] = y;
          if (x > B[2]) B[2] = x;
          if (y > B[3]) B[3] = y;
        }
      }
    }
    if (B[0] < Infinity) planBounds = B;
    // Đường lưới dọc (đường thẳng đứng dài > 20 ft, toạ độ tuyệt đối trong vùng mô hình): khoảng Y của mỗi X
    if (planBounds) {
      for (const ins of instances) {
        if (ins.paper) continue;
        for (const p of ins.parts) for (const sh of p.shells) {
          if (sh.circle && sh.circle.r < 0.025 && !ins.parts.some(pp => pp.shells.some(q => q.faces.length > 0))) {
            const e = ins.M.elements;
            gridAxisX.push(e[0] * sh.circle.c[0] + e[4] * sh.circle.c[1] + e[8] * sh.circle.c[2] + e[12]);
            gridAxisY.push(e[1] * sh.circle.c[0] + e[5] * sh.circle.c[1] + e[9] * sh.circle.c[2] + e[13]);
          }
          const vv = sh.verts;
          if (!sh.line || sh.circle || vv.length !== 6 || Math.abs(vv[0] - vv[3]) > 1e-6 || Math.abs(vv[1] - vv[4]) < 20) continue;
          if (vv[0] < planBounds[0] - 40 || vv[0] > planBounds[2] + 40) continue;
          const g = gridCols.find(c => Math.abs(c.x - vv[0]) < 0.3);
          const lo = Math.min(vv[1], vv[4]), hi = Math.max(vv[1], vv[4]);
          if (g) { g.lo = Math.min(g.lo, lo); g.hi = Math.max(g.hi, hi); } else gridCols.push({ x: vv[0], lo, hi });
        }
      }
    }
  }
  /** Bong bóng lưới: file chỉ lưu đầu bong bóng ở một đầu đường lưới (đầu dưới, tâm cách đầu đường 2.13 ft = bán kính vòng) nhưng ảnh gốc còn vẽ đầu trên của những đường lưới dài suốt;
   *  vòng + chữ ở đầu dưới thì sao chép lên đầu trên của đường lưới đó (dịch theo Y). Trả về độ dịch (ft mô hình) hoặc null. */
  const topShift = (view: SheetView, px: number, py: number, tolX: number, tolY: number): number | null => {
    const X = (px - view.a) / view.s, Y = (py - view.b) / view.s;
    // chỉ những đường lưới chạm tới mép trên của cả lưới (116.2 ft ở school_sheet_1: lưới 1, 1.1, 2, 3, 4, 5, 6) mới có bong bóng đầu trên; đầu dưới ở mép dưới của cả lưới
    if (!gridCols.length) return null;
    const lo = Math.min(...gridCols.map(g => g.lo)), hi = Math.max(...gridCols.map(g => g.hi));
    for (const g of gridCols) if (g.hi >= hi - 1 && Math.abs(X - g.x) < tolX && Math.abs(Y - (lo - 2.13)) < tolY) return hi - lo + 4.26;
    return null;
  };

  // Cầu thang trong mặt bằng: một đối tượng gồm ≥ 100 shell nhỏ (mỗi bậc một shell), bề ngang < 12 ft, dài < 70 ft, cao ≥ 5 ft (school_sheet_1: 219/220, 253/254, mỗi cái 180 shell).
  // Mặt phẳng cắt chỉ cắt vài bậc, nhưng ảnh gốc vẽ MỌI bậc dưới mặt cắt -> với cầu thang vẽ thêm cạnh (theo trục) của mặt bậc nằm ngang dưới mặt cắt.
  const stairs = new Map<number, number>();   // chỉ số instance -> độ cao thấp nhất
  const columns: { i: number; x: number; y: number }[] = [];
  const stairBoxes: number[][] = [];            // bbox XY (x0, y0, x1, y1) của các cầu thang
  if (model.sheet && model.views?.some(w => w.plan)) {
    instances.forEach((ins, i) => {
      if (ins.paper) return;
      const e = ins.M.elements, b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let n = 0;
      for (const p of ins.parts) for (const sh of p.shells) {
        if (sh.line || sh.text) continue;
        n++;
        for (let k = 0; k + 2 < sh.verts.length; k += 3) for (let d = 0; d < 3; d++) {
          const w = e[d] * sh.verts[k] + e[d + 4] * sh.verts[k + 1] + e[d + 8] * sh.verts[k + 2] + e[d + 12];
          if (w < b[d]) b[d] = w;
          if (w > b[d + 3]) b[d + 3] = w;
        }
      }
      const w = b[3] - b[0], l = b[4] - b[1], h = b[5] - b[2];
      if (n >= 100 && Math.min(w, l) < 12 && Math.max(w, l) < 70 && h >= 5) { stairs.set(i, b[2]); stairBoxes.push([b[0], b[1], b[3], b[4]]); }
      // cột thép chữ I (≤ 20 shell, tiết diện < 1 ft, cao ≥ 8 ft) bị mặt cắt đi qua: ảnh gốc vẽ ký hiệu = tiết diện chữ I trong một vòng tròn (vòng không có trong file)
      const zc = model.views?.find(q => q.plan)?.y0 ?? 0;
      if (n > 0 && n <= 20 && w < 1 && l < 1 && h >= 8 && b[2] <= zc && b[5] >= zc) columns.push({ i, x: (b[0] + b[3]) / 2, y: (b[1] + b[4]) / 2 });
    });
  }

  // Mặt bằng đọc từ file: cao độ sàn của view = mặt phẳng nằm ngang (dưới mặt cắt) có tổng diện tích lớn nhất trong bản sao mô hình của view (111_sheet_05: 21.65 / 32.48 ft).
  // Vật nằm giữa sàn và mặt cắt (bàn ghế…) hiện trong mặt bằng bằng nét viền chiếu từ trên xuống; vật ở sàn khác / trên mặt cắt (đèn trần) thì không.
  const planFloor = new Map<SheetView, number>();
  if (model.sheet) for (const vw of model.views ?? []) {
    if (!vw.plan || !vw.fromRecords) continue;
    const area = new Map<number, number>();
    for (let k = vw.from; k <= vw.to && k < model.instances.length; k++) {
      const ins = model.instances[k];
      if (ins.paper) continue;
      const e = ins.M.elements;
      for (const p of ins.parts) for (const sh of p.shells) {
        if (sh.line || sh.text || sh.image || !sh.faces.length) continue;
        const v = sh.verts;
        let z0 = Infinity, z1 = -Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let q = 0; q + 2 < v.length; q += 3) {
          const z = e[2] * v[q] + e[6] * v[q + 1] + e[10] * v[q + 2] + e[14], x = e[0] * v[q] + e[4] * v[q + 1] + e[8] * v[q + 2] + e[12], y = e[1] * v[q] + e[5] * v[q + 1] + e[9] * v[q + 2] + e[13];
          if (z < z0) z0 = z; if (z > z1) z1 = z; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        if (z1 - z0 > 1e-4 || z0 > vw.y0) continue;
        const key = Math.round(z0 * 100) / 100;
        area.set(key, (area.get(key) ?? 0) + (x1 - x0) * (y1 - y0));
      }
    }
    let best = -Infinity, bestA = 0;
    for (const [z, a] of area) if (a > bestA) { bestA = a; best = z; }
    let floorZ = best;
    for (const [z, a] of area) if (z < floorZ && best - z <= 3.0 && a >= bestA * 0.3) floorZ = z;   // sàn giật cấp (S102 nửa trái −6.75 thấp hơn nửa phải −4.29): lấy cao độ sàn thấp nhất trong cùng tầng
    if (bestA > 0 && vw.y0 - floorZ >= 2) planFloor.set(vw, floorZ);
  }

  // thẻ chú thích mặt đứng (view đọc từ bản ghi): vòng tròn cỡ giấy + số + tay dẫn có khi nằm ở các instance KHÁC NHAU cùng handle -> handle của thẻ
  const tagHandles = new Set<string>();
  if (model.sheet && model.views?.some(v => v.fromRecords && !v.plan)) for (const ins of instances) if (!ins.paper && ins.handle && ins.parts.some(pp => pp.shells.some(q => q.circle && q.circle.r < 0.05))) tagHandles.add(ins.handle);
  // keynote dạng ô chữ nhật + tay dẫn 3 điểm toạ độ tuyệt đối (A2 - Sections View 4: 07620.B1…): ô + chữ có thể đặt tại X mặt tường sau mặt phẳng cắt
  const keynoteHandles = new Set<string>();
  if (model.sheet && model.views?.some(v => v.fromRecords && !v.plan)) {
    const hasTxt = new Set<string>(), hasBox = new Set<string>();
    for (const ins of instances) if (!ins.paper && ins.handle) {
      if (ins.parts.some(pp => pp.shells.some(q => q.text && !q.text.abs))) hasTxt.add(ins.handle);
      if (ins.parts.some(pp => pp.shells.filter(q => q.line && !q.circle && q.verts.length === 6 && q.verts.every(x => Math.abs(x) < 0.5)).length === 4)) hasBox.add(ins.handle);
    }
    for (const h of hasTxt) if (hasBox.has(h)) keynoteHandles.add(h);
  }
  // NGOẠI LỆ CÓ CHỦ Ý (người dùng 2026-12-05, A104: phần tử 812954/972953 gây nhiễu): đường gấp khúc 3D dài (≥ 9 điểm, > 100 ft — đường ranh giới/địa hình) và các shell cùng handle của chúng
  // (mũi tên, khối nêm) không vẽ trong view mặt đứng/cắt `fromRecords`; instance đường level/lưới (chỉ đoạn 2 điểm) cùng handle vẫn giữ. Không có cờ ẩn trong file.
  const junkIns = new Set<VsfxModel['instances'][number]>();
  if (model.sheet && model.views?.some(v => v.fromRecords && !v.plan)) {
    const longPoly = (ins: VsfxModel['instances'][number]) => ins.parts.some(pp => pp.shells.some(q => { if (!q.line || q.circle || q.verts.length < 27) return false; let L = 0; for (let k = 0; k + 5 < q.verts.length; k += 3) L += Math.hypot(q.verts[k + 3] - q.verts[k], q.verts[k + 4] - q.verts[k + 1], q.verts[k + 5] - q.verts[k + 2]); return L > 100; }));
    const lineOnly2 = (ins: VsfxModel['instances'][number]) => ins.parts.some(pp => pp.shells.some(q => q.line && !q.circle && q.verts.length === 6));
    const H = new Set<string>(), keep = new Set<string>();
    for (const ins of instances) { if (ins.paper || !ins.handle) continue; if (longPoly(ins)) H.add(ins.handle); else if (lineOnly2(ins)) keep.add(ins.handle); }
    for (const ins of instances) if (!ins.paper && (longPoly(ins) || (ins.handle && H.has(ins.handle) && !keep.has(ins.handle) && !ins.parts.some(pp => pp.shells.some(q => q.line || q.text || q.circle))))) junkIns.add(ins);
  }
  const hsr = !(globalThis as any).__noHsr && !!model.sheet && !!model.views?.some(v => !v.plan);
  const boxMats = new Map<SheetView, { vm: THREE.Matrix4; inv: THREE.Matrix4 }>();
  const occs = new Map<SheetView, Occ>(), triCache = new Map<Shell, ReturnType<typeof triangulateShell>>();
  // đường level/lưới chú thích (toạ độ local tuyệt đối, ma trận dời = đầu hoặc cuối đường): thuộc MỘT mặt phẳng view -> độ sâu = toạ độ local theo trục độ sâu
  const annLineDepth = (ins: VsfxModel['instances'][number], ax: number): number | undefined => {
    if (ins.paper || ins.viewAnn) return undefined;
    let d: number | undefined;
    const me = ins.M.elements;
    for (const pp of ins.parts) for (const q of pp.shells) {
      if (!q.line || q.faces.length || q.text || q.circle) return undefined;
      const v = q.verts; if (v.length < 6) return undefined;
      const ok = (o: number) => Math.abs(v[o] - me[12]) < 1e-3 && Math.abs(v[o + 1] - me[13]) < 1e-3 && Math.abs(v[o + 2] - me[14]) < 1e-3;
      if (!(ok(0) || ok(v.length - 3)) || Math.abs(me[12]) + Math.abs(me[13]) + Math.abs(me[14]) < 1e-9) return undefined;
      d = v[ax];
    }
    return d;
  };
  // đường lưới/level dài toạ độ tuyệt đối với ma trận đơn vị (ĐO ĐƯỢC A104: lưới A–G handle 1000807 x=−34.7, z −1…38.5; mỗi bản sao view chỉ chứa một phần các đường)
  const gridLineDepth = (ins: VsfxModel['instances'][number], ax: number): number | undefined => {
    if (ins.paper) return undefined;
    let d: number | undefined;
    for (const pp of ins.parts) for (const q of pp.shells) {
      if (!q.line || q.faces.length || q.text || q.circle) return undefined;
      const v = q.verts; if (v.length !== 6 || Math.abs(v[ax] - v[3 + ax]) > 1e-3) return undefined;
      if (Math.hypot(v[3] - v[0], v[4] - v[1], v[5] - v[2]) < 15) return undefined;
      d = v[ax];
    }
    return d;
  };
  const procIns = (collect: boolean, ins: VsfxModel['instances'][number], li: number, forced?: SheetView) => {
    const ii = slice?.indices ? slice.indices[li] : li + base;
    // file bản vẽ: trang giấy vẽ nguyên; nội dung viewport = bản sao mô hình của view chiếu lên giấy; còn lại bỏ
    let view: SheetView | undefined, M = ins.M;
    if (model.sheet && !ins.paper) {
      view = forced ?? model.views?.find(w => ii >= w.from && ii <= w.to);
      if (!view) return;
      M = viewMatrix(view, ins.M);
    }
    if (collect && (!view || view.plan)) return;
    if (view && !view.plan && !view.cam && view.fromRecords && junkIns.has(ins)) return;   // ngoại lệ A104 chỉ cho mặt đứng/cắt; view 3D (cam) giữ đường mặt trời + đất
    if (view && !view.plan && view.fromRecords && view.nearClip && !forced) { const dd = annLineDepth(ins, view.axis === 'x' ? 0 : 1); if (dd !== undefined && Math.abs(dd - view.y0) > 2.5) return; }
    const insHasText = !!view?.cam && ins.parts.some(pp => pp.shells.some(q => q.text));   // tay dẫn/ghi chú của view 3D: không cắt theo hộp
    const annInst = !!view && !ins.paper && (keynoteHandles.has(ins.handle ?? '') || ins.parts.some(pp => pp.shells.some(q => (q.text && (!q.text.abs || view.annPlane === undefined)) || q.circle)));   // instance chú thích (thẻ/bong bóng/keynote): cắt theo khung chú thích rộng, không theo khung cắt mô hình
    const yIn = (sh: Shell) => {   // lát cắt độ sâu: MỌI đỉnh nằm trong [y0 − ε, y0 + depth] (Y world, trước khi chiếu)
      if (!view) return true;                // (tấm địa hình/cây chỉ chạm lát bằng một đỉnh thì loại, như ảnh gốc)
      const e = (sh.textM ?? ins.M).elements, vv = sh.verts;
      if (view.plan) {   // mặt bằng: chú thích/đường luôn giữ; mặt phải bị mặt phẳng cắt Z = y0 cắt qua
        if (sh.line || sh.text || isPaperSized(sh) || (view.fromRecords && sh.fill !== undefined)) return true;
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k + 2 < vv.length; k += 3) {
          const z = e[2] * vv[k] + e[6] * vv[k + 1] + e[10] * vv[k + 2] + e[14];
          if (z < lo) lo = z;
          if (z > hi) hi = z;
        }
        if (view.rcp) return hi >= view.y0 - 0.05;   // mặt bằng trần (D.z < 0): nhìn lên trên -> giữ phần nằm trên mặt cắt y0
        if ((stairs.get(ii) ?? Infinity) <= view.y0) return true;   // cầu thang bắt đầu dưới mặt cắt: vẽ cả đoạn thang (bậc nằm trên mặt cắt cũng có, như ảnh gốc)
        const fz = planFloor.get(view);
        if ((fz === undefined ? view.fromRecords : hi >= fz - 0.05) && hi < view.y0 - 0.05) return true;   // dưới mặt cắt, chạm hoặc nằm trên sàn của view (kể cả dầm/tường giật cấp, hoặc không có sàn che như mặt bằng móng S100): vẽ nét viền chiếu từ trên xuống
        return (lo <= view.y0 && hi >= view.y0 - 0.05) || (view.hatchZ !== undefined && lo <= view.hatchZ + 0.05 && hi >= view.hatchZ - 0.05) || (view.stripeZ !== undefined && lo <= view.stripeZ + 0.05 && hi >= view.stripeZ - 0.05);   // hoặc chạm mặt sàn (rải chấm)
      }
      if ((view.nearClip || view.cutGeo) && !ins.viewAnn && !keynoteHandles.has(ins.handle ?? '') && !sh.text && !sh.circle && !(sh.line && vv.length === 6 && Math.abs(vv[view.axis === 'x' ? 0 : 1] - vv[3 + (view.axis === 'x' ? 0 : 1)]) < 1e-3 && Math.abs(vv[view.axis === 'x' ? 0 : 1] - view.y0) <= 2.5 && Math.hypot(vv[3] - vv[0], vv[4] - vv[1], vv[5] - vv[2]) >= 15)) {   // chỉ giữ hình học TRƯỚC camera (D hướng từ đích về camera: phía trước = −D); shell nằm trọn sau mặt phẳng camera thì bỏ
        const ax = view.axis === 'x' ? 0 : 1, sg = view.axis === 'x' ? -(view.dir ?? 1) : (view.dir ?? 1);
        let any = false;
        for (let k = 0; k + 2 < vv.length && !any; k += 3) any = sg * (e[ax] * vv[k] + e[4 + ax] * vv[k + 1] + e[8 + ax] * vv[k + 2] + e[12 + ax] - view.y0) >= -0.05;
        if (!any) return false;
      }
      if (view.slab === 'all') return true;   // mặt đứng đọc từ bản ghi: vẽ cả bản sao mô hình
      if (view.slab === 'cut') {   // shell cắt qua mặt phẳng view (hoặc nằm trong lát mỏng quanh nó, như chú thích)
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k + 2 < vv.length; k += 3) {
          const y = e[1] * vv[k] + e[5] * vv[k + 1] + e[9] * vv[k + 2] + e[13];
          if (y < lo) lo = y;
          if (y > hi) hi = y;
        }
        return lo <= view.y0 + view.depth && hi >= view.y0 - 0.05;
      }
      for (let k = 0; k + 2 < vv.length; k += 3) {
        const y = e[1] * vv[k] + e[5] * vv[k + 1] + e[9] * vv[k + 2] + e[13];
        const inSlab = y >= view.y0 - 0.05 && y <= view.y0 + view.depth;
        if (view.slab === 'touch' ? inSlab : !inSlab) return view.slab === 'touch';
      }
      return view.slab !== 'touch';
    };
    const Mann = view ? annMatrix(view, ins.M, ins.paperT) : M;
    // Mặt bằng: shell nhỏ (< 0.5 ft) chỉ là chú thích tính theo tỉ lệ in khi instance có chữ/đường; vật nhỏ thật của mô hình (0.49 ft) thì cắt như mọi thứ
    // Cả instance phải nhỏ: ký hiệu đồ đạc (ghế: nhiều nét 0.06–1 ft) là hình học mô hình thật, không phải chú thích cỡ giấy — nếu coi từng nét < 0.5 ft là chú thích thì chúng bị phóng 100 lần (đường chéo rác).
    // mặt bằng: khung cắt chú thích (annCrop = rect, rộng hơn khung viewport) cho đường lưới/dây kích thước/bong bóng nằm ngoài khung viewport.
    // SUY LUẬN: file không lưu khung chú thích riêng; nét mô hình thuần ôm TRỌN cửa sổ viewport (ranh giới khu đất 154×243 ft > khung 114×86 ft) vẫn cắt theo khung viewport
    let lineAnnCrop = true;
    if (view?.plan && view.annCrop) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const e = ins.M.elements;
      for (const p of ins.parts) for (const sh of p.shells) if (sh.line) for (let k = 0; k + 1 < sh.verts.length; k += 3) {
        const X = e[0] * sh.verts[k] + e[4] * sh.verts[k + 1] + e[12], Y = e[1] * sh.verts[k] + e[5] * sh.verts[k + 1] + e[13];
        if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
      }
      if (x1 - x0 > (view.crop[2] - view.crop[0]) / view.s && y1 - y0 > (view.crop[3] - view.crop[1]) / view.s) lineAnnCrop = false;
    }
    let annot = (!view?.plan && !view?.cam && !view?.fromRecords) || ins.parts.some(p => p.shells.some(s => s.text || s.line || (view?.fromRecords && s.circle)));
    if (annot && view?.fromRecords) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const p of ins.parts) for (const sh of p.shells) for (let k = 0; k + 2 < sh.verts.length; k += 3) for (let d = 0; d < 3; d++) { const x = sh.verts[k + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
      // mặt đứng: thẻ chú thích (vòng tròn + số + tay dẫn dài) là một instance MỖI THẺ -> vòng/số cỡ giấy, tay dẫn là toạ độ mô hình tuyệt đối
      const symbol = !view.plan && (tagHandles.has(ins.handle ?? '') || ins.parts.some(p => p.shells.some(q => q.circle && q.circle.r < 0.05)));
      const extMax = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
      if (extMax >= 0.5 && !symbol) annot = false;
      // mặt bằng: instance CHỈ có đường/cung (không chữ/vòng tròn nhỏ) cạnh local >= 0.025 ft là ký hiệu/phụ kiện cỡ MÔ HÌNH (đầu dây điện 0.1–0.28, cút/van ống 0.039–0.052 ft), không phải chú thích cỡ giấy
      // (vạch đầu dây kích thước / mũi tên giấy thật < 0.025 ft) → chiếu theo tỉ lệ s, nếu giữ 1:1 giấy sẽ phình 96–100× (E201, P402)
      else if (view.plan && extMax >= 0.025 && !(globalThis as any).__noSz && !ins.parts.some(p => p.shells.some(q => !q.line || q.text || (q.circle && q.circle.r < 0.05)))) annot = false;
    }
    const isPaperSized = (sh: Shell) => annot && isPaperSizedShell(sh);
    const id = idOf[ii];

    // Phân cụm không gian (Spatial Grid Cell) cho mô hình 3D (không áp cho bản vẽ 2D):
    // Chia không gian thành các ô ~16m để Three.js Frustum Culling loại bỏ mạnh các vùng ngoài tầm nhìn khi zoom/pan.
    //  - Ô chọn theo TÂM bbox của instance (trước đây theo đỉnh đầu tiên: vật dài rơi vào ô ở một đầu của nó).
    //  - Vật LỚN (cạnh dài nhất của bbox > nửa ô: tường / ống / dầm chạy dài, sàn, mái) vào chunk riêng 'L' của ô: hình cầu bao của chunk
    //    ô thường không bị chúng kéo phình ra cả chục mét (khiến ô gần như luôn bị coi là trong khung nhìn), chunk 'L' thì ôm sát các vật lớn đó.
    let cellKey = '';
    if (!view && !model.sheet && !model.plan && !noCells) {
      const SPATIAL_CELL_SIZE = 16000 / (unitMM || 1); // 16m theo đơn vị file
      const box = instanceBox(ins);
      if (box) {
        const gx = Math.floor(((box[0] + box[3]) / 2 - ox) / SPATIAL_CELL_SIZE);
        const gy = Math.floor(((box[1] + box[4]) / 2 - oy) / SPATIAL_CELL_SIZE);
        const gz = Math.floor(((box[2] + box[5]) / 2 - oz) / SPATIAL_CELL_SIZE);
        cellKey = `${gx}_${gy}_${gz}`;
        if (Math.max(box[3] - box[0], box[4] - box[1], box[5] - box[2]) > SPATIAL_CELL_SIZE / 2) cellKey += 'L';
        if (detailSize && isDetail(box, detailSize)) cellKey += 'd';   // 'd' luôn ở cuối (xem `detail` bên dưới)
      } else cellKey = '0_0_0';
    }
    const detail = cellKey.endsWith('d');

    // CHÚ THÍCH CỦA VIEW KHÁC (ĐO ĐƯỢC A104): mỗi bản sao mô hình chứa thẻ level/lưới của MỌI view (Roof Line, Level 2… đặt trên mặt phẳng riêng của từng view: M.x −34.74 cho West, 10.14 cho mặt cắt…),
    // nên thẻ của view khác lọt vào cửa sổ view này, chồng lên nhà. Instance chú thích (có chữ/vòng tròn) nằm lệch mặt phẳng view > 2.5 ft theo trục độ sâu thì không thuộc view này → bỏ.
    if (view && !view.plan && view.fromRecords && view.nearClip && !ins.paper && !ins.viewAnn) {
      let minH = Infinity;
      for (const pp of ins.parts) for (const q of pp.shells) if (q.text?.abs && q.text.h < minH) minH = q.text.h;
      if (minH < Infinity && minH * view.s < 0.0055 && (model.views ?? []).some(u => u !== view && u.fromRecords && !u.plan && u.axis === view.axis && Math.abs(u.y0 - view.y0) < 0.01 && u.s > view.s * 1.5 && minH * u.s <= 0.025)) return;
    }
    if (view && !view.plan && view.fromRecords && view.nearClip && !ins.paper && (keynoteHandles.has(ins.handle ?? '') || ins.parts.some(pp => pp.shells.some(q => (q.text && !q.text.abs) || q.circle)))) {
      const dep = ins.M.elements[12 + (view.axis === 'x' ? 0 : 1)];
      if (!ins.viewAnn && !keynoteHandles.has(ins.handle ?? '') && Math.abs(dep - view.y0) > 2.5 && Math.hypot(ins.M.elements[12], ins.M.elements[13]) > 5) return;
      // cùng mặt phẳng nhưng thẻ nằm trong khung cắt của một view NHỎ HƠN (chi tiết 1:10 / mặt cắt tường cùng mặt phẳng x = 11.14) thì thuộc view đó, không phải view lớn này
      const hh = ins.M.elements[13 + (view.axis === 'x' ? 0 : -1)], zz = ins.M.elements[14], area = (v: SheetView) => (v.crop[2] - v.crop[0]) * (v.crop[3] - v.crop[1]);
      for (const u of model.views ?? []) {
        if (u === view || !u.fromRecords || u.plan || u.axis !== view.axis || Math.abs(u.y0 - view.y0) > 0.01 || u.s <= view.s || area(u) >= area(view)) continue;
        const px = u.a + (u.dir ?? 1) * u.s * hh, py = u.b + u.s * zz;
        const cc = keynoteHandles.has(ins.handle ?? '') && u.annCrop ? u.annCrop : u.crop;
        if (px >= cc[0] - 0.12 && px <= cc[2] + 0.12 && py >= cc[1] - 0.12 && py <= cc[3] + 0.12) return;
      }
    }
    ins.parts.forEach(part => {
      // viewport: mô hình xuất ở kiểu "hidden line" — mặt, chữ, đường đều TRẮNG (nét đen do cạnh); trên giấy trắng chữ/đường trắng sẽ vô hình,
      // nên chữ và đường của viewport luôn vẽ đen như ảnh gốc (mặt vẫn giữ màu file: trắng, kính xanh).
      // nhãn view trên giấy: ảnh gốc vẽ xanh lá (màu này không có trong bản ghi màu của file — hiệu chỉnh theo ảnh): chữ dài (không phải "1 : 100"/số) và đường
      const labelInk = ins.viewLabel && model.views?.length && !model.views.some(v => v.fromRecords) ? 0x008000 : 0;   // view đọc từ bản ghi: nhãn đen như ảnh gốc (111_sheet_05)
      const lineInk = view ? 0x0a0a0a : 0;
      const satCol = (c: number) => Math.max(c >> 16 & 255, c >> 8 & 255, c & 255) - Math.min(c >> 16 & 255, c >> 8 & 255, c & 255) >= 0x40;
      // mặt bằng từ bản ghi: màu bão hòa THẬT của file (không ByLayer rò) được giữ, không ép đen (A102: 003bbd, 007f00)
      const keepFile = (c: number, byLayer?: boolean) => (view?.plan && view.fromRecords && !byLayer && c > 0 && satCol(c) ? c : 0);
      const redKeep = (sh: Shell, c: number) => (sh.recOnly && c === 0xff0000 ? c : keepFile(c));   // ký hiệu 消 (parseTv) giữ màu đỏ như legend
      const color = debugColors ? new THREE.Color().setHSL((ii * 0.618) % 1, .55, .6).getHex() : view && !view.cam && part.opacity !== undefined && part.opacity < 1 ? (part.color || 0xffffff) : view?.cam && part.opacity !== undefined && part.opacity < 1 && (part.color & 0xff) > (part.color >> 16 & 0xff) + 24 ? lightenGlass(part.color) : (view && !view.plan && view.fromRecords && part.color === 0x484848 ? 0xa6a6a6 : tone3D(part.color || 0xb0b0b0));   // kính trong viewport: xanh nhạt (file lưu trắng); mặt đất mặt đứng 484848 → xám a6a6a6 (GIỮ theo yêu cầu người dùng 2026-12-05; HIỆU CHỈNH THEO ẢNH)
      const buckets: Record<ChunkKind, number[]> = { opaque: [], glass: [], faceCol: [], wire: [] };
      // KHỬ NÉT KHUẤT (người dùng yêu cầu 2026-12-05): view mặt đứng/cắt chỉ vẽ nét phía trước; nét sau mặt đặc bị bỏ. Chú thích (chữ/vòng tròn/viewAnn/giấy) luôn vẽ.
      const gax = view?.axis === 'x' ? 0 : 1;
      const gridOnPlane = !!view && !view.plan && view.fromRecords && ins.parts.some(pp => pp.shells.some(q => { const vq = q.verts; return q.line && vq.length === 6 && Math.abs(vq[gax] - vq[3 + gax]) < 1e-3 && Math.abs(vq[gax] - view.y0) <= 2.5 && Math.hypot(vq[3] - vq[0], vq[4] - vq[1], vq[5] - vq[2]) >= 15; }));   // đường lưới/level nằm trên mặt phẳng view: nét chú thích, vẽ xuyên mô hình như ảnh gốc
      const hideBehind = !!view && !view.plan && hsr && !ins.viewAnn && !ins.paper && !gridOnPlane && !ins.parts.some(pp => pp.shells.some(q => q.text || q.circle));
      const occ = hideBehind ? occs.get(view!) : undefined;
      const spans: Record<ChunkKind, number[]> = { opaque: [], glass: [], faceCol: [], wire: [] };   // vị trí (số float) cuối mỗi shell trong bucket, để lọc cạnh theo từng shell
      const skipEdge: Record<ChunkKind, [number, number][]> = { opaque: [], glass: [], faceCol: [], wire: [] };
      const evEdges: Record<ChunkKind, number[]> = { opaque: [], glass: [], faceCol: [], wire: [] };
      const idxOpaque: number[] = [];
      const fcol: number[] = [];
      const alpha = part.opacity ?? -1;     // ≥ 0: vật liệu trong file có độ đục < 1 (kính, khối trong suốt)
      const cutSegs: [number[], number[]][] = [];
      for (const sh of part.shells) {
        if (!(sh.text?.abs) && !yIn(sh)) continue;
        if (collect && (sh.text || sh.line || sh.image)) continue;
        if (sh.text?.abs && !view) continue;   // chữ toạ độ mô hình chỉ có nghĩa trong viewport
        if (sh.text?.cam3 && !view?.cam) continue;   // chữ 3D không độ sâu chỉ dựng trong view 3D (ở view khác (x, y) không phải toạ độ mô hình)
        if (sh.text?.p3 && view?.cam) {   // chữ nhãn đường mặt trời / la bàn: ĐO ĐƯỢC (so với ảnh tool ODA: pix = 3.97·(x, −y) + gốc) (x, y) là toạ độ TRONG MẶT PHẲNG camera (u, v), gốc = p của view, KHÔNG phải X, Y mô hình; số f64 đầu (A) chỉ là độ sâu
          const { u, v: vv, p } = view.cam;
          const px = view.a + view.s * (sh.verts[0] - (p[0] * u[0] + p[1] * u[1] + p[2] * u[2])), py = view.b + view.s * (sh.verts[1] - (p[0] * vv[0] + p[1] * vv[1] + p[2] * vv[2]));
          const cc = view.annCrop ?? view.crop;
          if (px < cc[0] || px > cc[2] || py < cc[1] || py > cc[3]) continue;
          const cr = Math.cos(sh.text.rot || 0), sr = Math.sin(sh.text.rot || 0);
          texts.push({ entity: id, color: sh.color ?? color, text: sh.text.s, height: sh.text.h * view.s, origin: [px, py, 0.03], ax: [cr, sr, 0], ay: [-sr, cr, 0] });
          continue;
        }
        // mặt bằng: chữ cao > 0.05 ft là chữ TÍNH THEO ĐƠN VỊ MÔ HÌNH (số đo của dây kích thước "7315", ghi chú "Exterior overhead canopy…": cao 0.82 ft = 2.5 mm × 100) — chiếu có nhân tỉ lệ s
        const modelText = !!sh.text && !!view?.plan && !sh.text.abs && sh.text.h > 0.05;
        if (sh.text && (sh.text.abs || modelText) && view) {
          // nhãn level thứ cấp: x = X, y = Z (toạ độ mô hình), cao chữ theo đơn vị mô hình -> chiếu có nhân tỉ lệ s, trục chữ = trục giấy
          const [px, py] = vp(view, sh.verts[0], sh.verts[1]);   // sh.verts[0] đã là toạ độ ngang trên mặt phẳng view (cả mặt bằng lẫn mặt đứng/mặt cắt/triển khai)
          { const cc = view.annCrop && (ins.viewAnn || !view.nearClip || annInst) ? view.annCrop : view.crop; if (px < cc[0] || px > cc[2] || py < cc[1] || py > cc[3]) continue; }
          texts.push({ entity: id, color: redKeep(sh, color) || lineInk || color, text: sh.text.s, height: sh.text.h * view.s, origin: [px, py, view.fromRecords && !view.plan ? 0.03 : 0], ax: [Math.cos(sh.text.rot + (view.rot?.a ?? 0)), Math.sin(sh.text.rot + (view.rot?.a ?? 0)), 0], ay: [-Math.sin(sh.text.rot + (view.rot?.a ?? 0)), Math.cos(sh.text.rot + (view.rot?.a ?? 0)), 0] });
          continue;
        }
        if (sh.image) {   // ảnh bitmap (logo khung tên): danh sách riêng, dựng bằng texture ở main thread; góc ảnh qua ma trận instance (như chữ)
          if (view) continue;
          const e = Mann.elements, v = sh.verts;
          const wp = (k: number) => [e[0] * v[k * 3] + e[4] * v[k * 3 + 1] + e[8] * v[k * 3 + 2] + e[12] - ox, e[1] * v[k * 3] + e[5] * v[k * 3 + 1] + e[9] * v[k * 3 + 2] + e[13] - oy, e[2] * v[k * 3] + e[6] * v[k * 3 + 1] + e[10] * v[k * 3 + 2] + e[14] - oz];
          const p0 = wp(0), p1 = wp(1), p3 = wp(3);
          images.push({
            entity: id, w: sh.image.w, h: sh.image.h, stride: sh.image.stride, bgr: sh.image.bgr,
            origin: p0 as Vec3, ax: [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], ay: [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]],
          });
          continue;
        }
        if (sh.text) {   // chữ: đưa ra danh sách riêng (dựng bằng texture canvas ở main thread)
          if (view && !view.plan && ins.viewAnn && view.annPlane !== undefined && tagHandles.has(ins.handle ?? '') && Math.abs(ins.M.elements[12 + (view.axis === 'x' ? 0 : 1)] - view.annPlane) > 2) continue;   // bỏ chữ của thẻ có vòng tròn lệch annPlane (vd thẻ cửa SD 2 ở mặt sau đè lên bong bóng (3) của 19_A)
          const rawM = sh.textM ? (view ? annMatrix(view, sh.textM) : sh.textM) : Mann;
          const e = (ann3D && !view && !sh.text.abs && sh.text.h < 0.2 ? scaleAnn3D(rawM) : rawM).elements, [x, y] = sh.verts;
          const c = Math.cos(sh.text.rot), sn = Math.sin(sh.text.rot);   // trục chữ local (c, sn) và (−sn, c), rồi qua ma trận instance
          const ax = new THREE.Vector3(e[0] * c + e[4] * sn, e[1] * c + e[5] * sn, e[2] * c + e[6] * sn);
          const ay = new THREE.Vector3(-e[0] * sn + e[4] * c, -e[1] * sn + e[5] * c, -e[2] * sn + e[6] * c);
          const sy = ay.length() || 1;
          if (view) {   // chữ ngoài khung viewport thì bỏ
            const px = e[0] * x + e[4] * y + e[12], py = e[1] * x + e[5] * y + e[13];
            { const cc = view.annCrop && (ins.viewAnn || !view.nearClip || annInst) ? view.annCrop : view.crop; if (px < cc[0] || px > cc[2] || py < cc[1] || py > cc[3]) continue; }
          }
          const dupY = view?.plan ? topShift(view, e[0] * x + e[4] * y + e[12], e[1] * x + e[5] * y + e[13], 2.5, 1.5) : null;
          if (dupY !== null && view) {
            const oy = e[1] * x + e[5] * y + e[13] + view.s * dupY;
            if (oy <= view.crop[3]) texts.push({ entity: id, color: redKeep(sh, color) || lineInk || color, text: sh.text.s, height: sh.text.h * sy, origin: [e[0] * x + e[4] * y + e[12], oy, 0], ax: ax.clone().normalize().toArray() as [number, number, number], ay: ay.clone().normalize().toArray() as [number, number, number] });
          }
          const sx = ax.length() || 1;
          const isPaperText = !view && ins.paper && sy < 0.9 && sh.text.h <= 0.02;
          const th = isPaperText ? Math.min(sh.text.h, 0.0095) : sh.text.h * sy;
          const px = e[0] * x + e[4] * y + e[12] - (view ? 0 : ox);
          let py = e[1] * x + e[5] * y + e[13] - (view ? 0 : oy);
          if (isPaperText && texts.length) {
            const prev = texts[texts.length - 1];
            const dyPaper = prev.origin[1] - py;
            if (Math.abs(prev.origin[0] - px) < 1e-3 && prev.ax[0] > 0.99 && dyPaper > 1e-5 && dyPaper < th * 1.35) py = prev.origin[1] - th * 1.35;
          }
          texts.push({
            entity: id, color: redKeep(sh, color) || lineInk || (labelInk && sh.text.s.length > 3 && !sh.text.s.includes(':') ? labelInk : color), text: sh.text.s, height: th,
            origin: [px, py, e[2] * x + e[6] * y + e[14] - (view ? 0 : oz) + (view && !view.plan && view.fromRecords ? 0.03 : 0)],   // chữ chú thích mặt đứng/mặt cắt luôn nằm trên hình học mô hình (Revit vẽ chú thích đè lên mô hình)

            ax: ax.normalize().toArray() as [number, number, number], ay: ay.normalize().toArray() as [number, number, number],
            ...(sh.text.center ? { center: true } : {}),
            ...(sh.text.maxWidth ? { maxWidth: sh.text.maxWidth * sx } : {}),
          });
          continue;
        }
        if (sh.line) {   // đường gấp khúc: các đoạn nối tiếp giữa điểm k và k+1, áp ma trận instance
          const w = buckets.wire; let vv = sh.verts;
          let Ml = view && isPaperSized(sh) ? Mann : M;
          if (ann3D && !view && ins.name === 'Grid' && sh.circle && sh.circle.r < 0.05) Ml = scaleAnn3D(Ml);
          let gridLine = false, leader = false;
          const nxIns = view?.plan && view.fromRecords && vv.length === 6 ? instances[li + 1] : undefined;
          const nx = nxIns && nxIns.parts.some(pp => pp.shells.some(q => q.faces.length > 0)) ? nxIns.M.elements : undefined;
          const hitNx = !!(nx && (Math.hypot(nx[12] - vv[0], nx[13] - vv[1]) < 0.2 || Math.hypot(nx[12] - vv[3], nx[13] - vv[4]) < 0.2));
          if (view?.plan && Ml === M && planBounds) {
            // Đường lưới của mặt bằng: toạ độ local đã là toạ độ mô hình tuyệt đối nhưng instance mang ma trận bậy (dời 180.6, −52.2, 7.1 và lật) -> văng ra ngoài
            // vùng mô hình. Nếu áp ma trận làm đường rơi khỏi vùng (± 40 ft) mà bỏ ma trận thì nằm trong -> bỏ ma trận (như đường level của mặt đứng).
            // Với view đọc từ bản ghi (vd bản vẽ Plumbing/MEP chỉ có thiết bị ở một góc tầng), vùng hợp lệ mở rộng theo khung nhìn viewport trên mô hình.
            let bx0 = planBounds[0] - 40, by0 = planBounds[1] - 40, bx1 = planBounds[2] + 40, by1 = planBounds[3] + 40;
            if (view.fromRecords) {
              const cc = view.annCrop ?? view.crop;
              const corners = [[cc[0], cc[1]], [cc[2], cc[1]], [cc[2], cc[3]], [cc[0], cc[3]]];
              for (const [cxp, cyp] of corners) {
                const dx = (cxp - view.a) / view.s, dy = (cyp - view.b) / view.s;
                const mx = view.rot ? view.rot.c * dx + view.rot.s * dy : dx;
                const my = view.rot ? -view.rot.s * dx + view.rot.c * dy : dy;
                if (mx < bx0) bx0 = mx; if (mx > bx1) bx1 = mx;
                if (my < by0) by0 = my; if (my > by1) by1 = my;
              }
            }
            const inside = (mat: THREE.Matrix4) => {
              const e = mat.elements, vv = sh.verts;
              for (let k = 0; k + 2 < vv.length; k += 3) {
                const x = e[0] * vv[k] + e[4] * vv[k + 1] + e[8] * vv[k + 2] + e[12], y = e[1] * vv[k] + e[5] * vv[k + 1] + e[9] * vv[k + 2] + e[13];
                if (x < bx0 || x > bx1 || y < by0 || y > by1) return false;
              }
              return true;
            };
            let len = 0;
            for (let k = 0; k + 5 < sh.verts.length; k += 3) len += Math.hypot(sh.verts[k + 3] - sh.verts[k], sh.verts[k + 4] - sh.verts[k + 1]);
            // đường dài (> 20 ft) đã nằm trong vùng mô hình với ma trận đơn vị: đường lưới — một số mảnh vẫn rơi vào vùng sau khi áp ma trận bậy nên kiểm "rơi ngoài" là chưa đủ
            // đường ngắn nhưng toạ độ local đã ở xa gốc (> 20 ft: tay dẫn ghi chú "Exterior overhead canopy" — 3 điểm, dài 18 ft) trong instance mang ma trận bậy cũng là toạ độ tuyệt đối;
            // đường quanh gốc (cánh cửa: local ±3 ft) thì ma trận là thật
            const cx = (Math.min(sh.verts[0], sh.verts[sh.verts.length - 3]) + Math.max(sh.verts[0], sh.verts[sh.verts.length - 3])) / 2, cy = (sh.verts[1] + sh.verts[sh.verts.length - 2]) / 2;
            const notIdent = ins.M.elements.some((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) > 1e-9);
            const absolute = Math.hypot(cx, cy) > 20 && notIdent && (Math.hypot(ins.M.elements[12], ins.M.elements[13], ins.M.elements[14]) > 20 || (!!view.fromRecords && len > 20));
            if (inside(new THREE.Matrix4()) && (!inside(ins.M) || (!view.fromRecords && len > 20) || (view.fromRecords && vv.length === 6 && len > 80 && Math.abs(vv[2] - vv[5]) < 1e-3) || absolute)) {
              Ml = viewMatrix(view, new THREE.Matrix4());
              gridLine = len > 20 && ins.M.elements.some((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) > 1e-9);
              if (view.fromRecords) gridLine = false;
              leader = !gridLine && absolute && vv.length === 9;   // đường lưới mang ma trận bậy; dây kích thước (ma trận đơn vị) thì liền nét
            }
            const onGridAxis = (Math.abs(vv[1] - vv[4]) < 1e-3 && gridAxisY.some(gy => Math.abs(gy - vv[1]) < 0.15)) || (Math.abs(vv[0] - vv[3]) < 1e-3 && gridAxisX.some(gx => Math.abs(gx - vv[0]) < 0.15));
            if (view.fromRecords && !sh.circle && !hitNx && vv.length === 6 && Math.abs(vv[2] - vv[5]) < 1e-3 && (len > 80 || (len > 35 && onGridAxis)) && (ins.M.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-9) || Ml !== M)) gridLine = true;   // đường lưới (dài > 80 ft, hoặc > 35 ft trùng trục bong bóng lưới; trừ đường mặt cắt trùng ký hiệu có tam giác): vẽ gạch-chấm
          }
          let planDash = false;
          if (view?.plan && view.fromRecords && (Ml === M || ins.M.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-9)) && !sh.circle && !sh.recOnly && !ins.parts.some(pp => pp.shells.some(q => q.recOnly && !q.circle))) {   // instance có cung mở cửa: cánh cửa (đường thẳng z ≈ 7 ft) cũng hiện   // nét mô hình nằm trên mặt cắt (đèn trần, thiết bị treo trần) không hiện trong mặt bằng
            const e = ins.M.elements;
            let lo = Infinity, hi = -Infinity;
            for (let k = 0; k + 2 < vv.length; k += 3) { const z = e[2] * vv[k] + e[6] * vv[k + 1] + e[10] * vv[k + 2] + e[14]; if (z < lo) lo = z; if (z > hi) hi = z; }
            if (view.rcp ? hi < view.y0 - 0.05 : lo > view.y0 + 0.05) continue;
            { const fz = planFloor.get(view);
              // đường ranh giới khu đất (đoạn 2 điểm, ma trận đơn vị, nằm ở cao độ đất) vẫn hiện ở mọi tầng như ODA; ký hiệu ngắn ở tầng khác (xe) thì không
              const identLong = ins.M.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-9) && vv.length === 6;
              const vertPt = vv.length === 6 && Math.hypot(vv[3] - vv[0], vv[4] - vv[1]) < 1e-6 && Math.abs(vv[5] - vv[2]) > 5;   // đường thẳng đứng = đỉnh ranh giới (chiếu thành 1 điểm)
              if (!view.rcp && view.y0 < 100 && fz !== undefined && hi < fz - 0.05 && !identLong && !vertPt) continue;   // nét nằm trọn DƯỚI sàn của view (ký hiệu xe ở tầng trệt hiện trong Level 2): ngoài dải nhìn của view -> tool ODA không vẽ
              if (!gridLine && vv.length === 6 && Math.abs(lo - hi) < 1e-3 && fz !== undefined && lo <= fz + 0.02 && hi < view.y0 - 1.2) {
                const l2 = Math.hypot(vv[3] - vv[0], vv[4] - vv[1]);
                if (l2 > 8 && l2 <= 80) planDash = true;   // dầm / xà gồ nằm dưới đáy sàn (S104 z=18.33 <= fz): vẽ nét đứt
              }
            }
          }
          // vòng thẻ nằm lệch mặt phẳng chú thích của view (annPlane) > 2 ft là vật lẫn trong dải (15_A: 4 vòng r 0.0098 ở y = −1.79 trong khi annPlane = 9.85) -> bỏ (nhánh vòng đi đường riêng nên không qua bộ lọc bên dưới)
          if (sh.circle && view && !view.plan && ins.viewAnn && view.annPlane !== undefined && Math.abs(ins.M.elements[12 + (view.axis === 'x' ? 0 : 1)] - view.annPlane) > 2) continue;
          if (view && !view.plan && view.fromRecords && Ml === M && (tagHandles.has(ins.handle ?? '') || ins.parts.some(pp => pp.shells.some(q => q.circle && q.circle.r < 0.05)))) Ml = viewMatrix(view, new THREE.Matrix4());   // tay dẫn của thẻ: toạ độ tuyệt đối, ma trận instance chỉ đặt vòng/số
          if (view && !view.plan && Ml === M) {
            // Đường level của view (instance chung với đầu level): toạ độ đã là TOẠ ĐỘ MÔ HÌNH tuyệt đối (x, y0, 0) nhưng ma trận
            // của đầu level (dời 95.8, y0, 0 và xoay) vẫn bị áp -> rơi xuống z = y0 ≈ −62 ft, ra ngoài khung. Nếu áp ma trận làm đường
            // văng khỏi dải cao độ của mô hình (z ∉ [−30, 60] ft) mà dùng ma trận đơn vị thì vào dải đó -> dùng ma trận đơn vị.
            const zr = (mat: THREE.Matrix4) => {
              const e = mat.elements;
              let lo = Infinity, hi = -Infinity;
              for (let k = 0; k + 2 < vv.length; k += 3) { const z = e[2] * vv[k] + e[6] * vv[k + 1] + e[10] * vv[k + 2] + e[14]; if (z < lo) lo = z; if (z > hi) hi = z; }
              return [lo, hi];
            };
            const [lo, hi] = zr(ins.M), [ilo, ihi] = zr(new THREE.Matrix4());
            // ĐO ĐƯỢC (09 - 断面図(1)): điểm đầu đường level TRÙNG đúng điểm dời của ma trận instance (local (−13.74, 28.32, z) = T) -> toạ độ đã tuyệt đối, ma trận chỉ đặt đầu level.
            // Quy luật chính xác này thay cho ngưỡng dải z (bỏ sót 3 trong 9 level: bị áp ma trận → đường thừa ở Z + 28 ft).
            const me = ins.M.elements, absStart = vv.length >= 6 && Math.abs(vv[0] - me[12]) < 1e-3 && Math.abs(vv[1] - me[13]) < 1e-3 && Math.abs(vv[2] - me[14]) < 1e-3 && !ins.M.equals(new THREE.Matrix4());
            // đường level view mặt đứng lưu CUỐI đường = điểm dời T của ma trận (A104: level 196629/245423/311, đầu (−34.7, 79) → cuối (−34.7, −86.7) = T): toạ độ cũng tuyệt đối
            const absEnd = !absStart && !!view && !view.plan && view.fromRecords && vv.length >= 6 && Math.abs(vv[vv.length - 3] - me[12]) < 1e-3 && Math.abs(vv[vv.length - 2] - me[13]) < 1e-3 && Math.abs(vv[vv.length - 1] - me[14]) < 1e-3 && !ins.M.equals(new THREE.Matrix4());
            // ĐO ĐƯỢC (10 - 断面図(2)): instance của dây kích thước chứa chữ tuyệt đối (`text.abs`, số đo "11,000"…) cùng các đường cùng toạ độ MÔ HÌNH tuyệt đối (20.83, 0, −8.1 → 20.83, 36.09, −8.1),
            // còn ma trận instance (T = 20.83, 39.99, −10.64, xoay 90°) chỉ là ma trận của đầu ký hiệu → áp vào làm dây kích thước rơi ra ngoài khung.
            const absInst = ins.parts.some(pp => pp.shells.some(q => q.text?.abs));
            // ĐO ĐƯỢC (11 - 展開図(1)): nét trong dải chú thích RIÊNG của view (`viewAnn`) có toạ độ local = toạ độ MÔ HÌNH tuyệt đối (đường 1FL, dây kích thước, đường dóng: (30.27, 20.01, −1.64)…)
            // còn ma trận instance chỉ đặt đầu mũi/thẻ -> nét lớn (> 0.5 ft) dùng ma trận đơn vị; nét cỡ giấy (vòng thẻ, vạch đầu dây ~0.02 ft) giữ ma trận.
            const absNote = (!!ins.viewAnn || (keynoteHandles.has(ins.handle ?? '') && vv[view.axis === 'x' ? 0 : 1] === 0)) && vv.some(x => Math.abs(x) > 0.5);
            // ĐO ĐƯỢC (11): chú thích thật của view nằm trên MỘT mặt phẳng độ sâu (`annPlane`: 1FL, dây kích thước, thẻ, đường dóng đều ở y = 20.01 / 9.87…); nét lệch > 2 ft là vật khác lẫn trong dải
            // (đường dài 57 ft ở y = 0.2, vòng nhỏ không chữ ở y = −1.79 — nằm sau camera / ngoài view) -> bỏ.
            if (ins.viewAnn && view.annPlane !== undefined) {
              const ax = view.axis === 'x' ? 0 : 1, dep = absNote ? vv[ax] : ins.M.elements[12 + ax];
              if ((!absNote || Math.abs(dep) > 1e-3) && Math.abs(dep - view.annPlane) > 2) continue;   // đường leader ghi chú vật liệu lưu toạ độ độ sâu = 0 -> giữ
            }
            const absGrid = !absStart && !absEnd && !!view && !view.plan && view.fromRecords && vv.length === 6 && Math.abs(vv[view.axis === 'x' ? 0 : 1] - vv[3 + (view.axis === 'x' ? 0 : 1)]) < 1e-3 && Math.abs(vv[view.axis === 'x' ? 0 : 1] - view.y0) <= 2.5 && Math.hypot(vv[3] - vv[0], vv[4] - vv[1], vv[5] - vv[2]) >= 15;   // lưới/level dài: toạ độ local = toạ độ mô hình, nằm đúng mặt phẳng view -> bỏ ma trận (A104 lưới ở bản sao mặt cắt mang ma trận bậy)
            if (absInst || absStart || absEnd || absGrid || absNote || ((lo < -30 || hi > 60) && ilo >= -30 && ihi <= 60)) Ml = viewMatrix(view, new THREE.Matrix4());
          }
          // Nét đứt (hiệu chỉnh theo ảnh gốc): đường lưới và đường level nằm ĐÚNG trên mặt phẳng view (Y = y0) và dài > 5 ft; file không lưu kiểu nét
          // trong bản ghi đường (cờ màu cb/04 hay 80/02 đều giống đường liền) nên chưa đọc được từ dữ liệu.
          let dashed = false;
          if (view?.plan && !sh.circle && vv.length === 6 && !gridLine && !leader) {
            // khung chạy thang (đường mô hình liền quanh thang, lớn hơn bậc ~ 2 ft mỗi bên): ảnh gốc vẽ nét đứt mảnh (file không lưu kiểu nét)
            const mat = Ml.elements, X = (k: number) => mat[0] * vv[k] + mat[4] * vv[k + 1] + mat[8] * vv[k + 2] + mat[12], Y = (k: number) => mat[1] * vv[k] + mat[5] * vv[k + 1] + mat[9] * vv[k + 2] + mat[13];
            const x0 = (X(0) - view.a) / view.s, y0 = (Y(0) - view.b) / view.s, x1 = (X(3) - view.a) / view.s, y1 = (Y(3) - view.b) / view.s;
            if (stairBoxes.some(q => Math.min(x0, x1) >= q[0] - 2.6 && Math.max(x0, x1) <= q[2] + 2.6 && Math.min(y0, y1) >= q[1] - 2.6 && Math.max(y0, y1) <= q[3] + 2.6 && Math.hypot(x1 - x0, y1 - y0) > 3 && (Math.abs(x1 - x0) < 1e-3 || Math.abs(y1 - y0) < 1e-3))) { for (let k = 0; k + 5 < vv.length; k += 3) { const q0 = [X(k), Y(k), 0], q1 = [X(k + 3), Y(k + 3), 0], sg = clipSeg(q0, q1, view.crop); if (sg) dashSeg(sg[0], sg[1], 0.012, 0.009, w); } continue; }
          }
          if (view && !view.plan && !sh.circle) {
            let lo = Infinity, hi = -Infinity, len = 0;
            const e = Ml === Mann ? Mann.elements : ins.M.elements;
            for (let k = 0; k + 2 < vv.length; k += 3) {
              const y = Ml === M ? e[1] * vv[k] + e[5] * vv[k + 1] + e[9] * vv[k + 2] + e[13] : vv[k + 1];
              if (y < lo) lo = y;
              if (y > hi) hi = y;
              if (k + 5 < vv.length) len += Math.hypot(vv[k + 3] - vv[k], vv[k + 4] - vv[k + 1], vv[k + 5] - vv[k + 2]);
            }
            dashed = planDash || (Math.abs(lo - view.y0) < 0.01 && Math.abs(hi - view.y0) < 0.01 && len > 5);
          }
          if (planDash) dashed = true;
          const secDash = false;
          const zf = view && !view.plan && view.fromRecords && (tagHandles.has(ins.handle ?? '') || gridOnPlane) ? 0.03 : 0;   // thẻ chú thích mặt đứng luôn nằm trên mô hình (kể cả trên mặt đất)
          for (let k = 0; k + 5 < vv.length; k += 3) {
            v.set(vv[k], vv[k + 1], vv[k + 2]).applyMatrix4(Ml);
            const p0 = [v.x - (view ? 0 : ox), v.y - (view ? 0 : oy), v.z - (view ? 0 : oz) + zf];
            v.set(vv[k + 3], vv[k + 4], vv[k + 5]).applyMatrix4(Ml);
            const p1 = [v.x - (view ? 0 : ox), v.y - (view ? 0 : oy), v.z - (view ? 0 : oz) + zf];
            const bxw = view?.cam && view.clipBox && !ins.paper && !ins.viewAnn && !insHasText && !sh.text && !sh.circle ? (boxMats.get(view) ?? (boxMats.set(view, { vm: viewMatrix(view, new THREE.Matrix4()), inv: viewMatrix(view, new THREE.Matrix4()).invert() }), boxMats.get(view)!)) : undefined;
            if (bxw) { const bs = clipSegBox(p0, p1, view!.clipBox!, bxw.vm, bxw.inv); if (!bs) continue; p0.splice(0, 3, ...bs[0]); p1.splice(0, 3, ...bs[1]); }
            const seg = view ? clipSeg(p0, p1, view.annCrop && lineAnnCrop && (view.plan ? (sh.circle || vv.length === 6) : (sh.circle || gridOnPlane || ins.viewAnn || annInst)) && (ins.viewAnn || !view.nearClip || annInst || (forced && vv.length === 6)) ? view.annCrop : view.crop) : [p0, p1];   // mặt bằng: chỉ vòng tròn (bong bóng) và đoạn 2 điểm (lưới, dây kích thước) được nới ra khung chú thích; đường gấp khúc (đường mặt cắt) cắt theo khung viewport
            // Đường mô hình xanh lá trong view 3D (0x80ff80; 0x00ff00 = "Model Lines" của rmeadvancedsampleproject {3D}, viewer gốc vẽ nét đứt): file không lưu kiểu nét -> theo màu
            if (seg) { if (gridOnPlane && vv.length === 6 && !sh.circle) { if (Math.abs(seg[1][1] - seg[0][1]) > Math.abs(seg[1][0] - seg[0][0])) dashDotSeg(seg[0], seg[1], w); else dashSeg(seg[0], seg[1], 0.03, 0.012, w); } else if (secDash) dashSeg(seg[0], seg[1], 0.03, 0.012, w); else if (gridLine) dashDotSeg(seg[0], seg[1], w); else if (dashed) dashSeg(seg[0], seg[1], 0.03, 0.012, w); else if (!view && !sh.circle && (color === 0x80ff80 || color === 0x00ff00)) dashSeg(seg[0], seg[1], 1.5, 1.0, w); else if (view?.plan && view.fromRecords && !sh.circle && vv.length === 6 && Math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]) < 1e-7 && Math.abs(vv[5] - vv[2]) > 5) { const d = 0.0016, n = 12; for (let a = 0; a < n; a++) { const t0 = a / n * 2 * Math.PI, t1 = (a + 1) / n * 2 * Math.PI; w.push(seg[0][0] + d * Math.cos(t0), seg[0][1] + d * Math.sin(t0), seg[0][2], seg[0][0] + d * Math.cos(t1), seg[0][1] + d * Math.sin(t1), seg[0][2]); } }   // đường THẲNG ĐỨNG (suy ra chiếu từ trên xuống thành 1 điểm): ODA vẽ chấm tại đỉnh ranh giới khu đất
 else w.push(...seg[0], ...seg[1]); }
          }
          if (leader) {   // tay dẫn ghi chú: đầu mũi tên mở (file không lưu mũi tên — hiệu chỉnh theo ảnh: dài 1.8 ft mô hình, mở ±10° so với đường dẫn)
            const dx = vv[6] - vv[3], dy = vv[7] - vv[4], d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, A = 1.8, th = (10 * Math.PI) / 180;
            for (const sg of [-1, 1]) {
              const c = Math.cos(th), sn = Math.sin(sg * th), wx = vv[6] - A * (ux * c - uy * sn), wy = vv[7] - A * (ux * sn + uy * c);
              v.set(vv[6], vv[7], vv[8]).applyMatrix4(Ml);
              const t0 = [v.x, v.y, v.z];
              v.set(wx, wy, vv[8]).applyMatrix4(Ml);
              const sg2 = clipSeg(t0, [v.x, v.y, v.z], view!.crop);
              if (sg2) w.push(...sg2[0], ...sg2[1]);
            }
          }
          if (view?.plan && sh.circle) {
            const cc = new THREE.Vector3(sh.circle.c[0], sh.circle.c[1], sh.circle.c[2]).applyMatrix4(Ml), dy = topShift(view, cc.x, cc.y, 0.5, 0.6);
            if (dy !== null) for (let k = 0; k + 5 < vv.length; k += 3) {
              v.set(vv[k], vv[k + 1], vv[k + 2]).applyMatrix4(Ml);
              const q0 = [v.x, v.y + view.s * dy, v.z];
              v.set(vv[k + 3], vv[k + 4], vv[k + 5]).applyMatrix4(Ml);
              const sg = clipSeg(q0, [v.x, v.y + view.s * dy, v.z], view.crop);
              if (sg) w.push(...sg[0], ...sg[1]);
            }
          }
          continue;
        }
        const glass = glassOn && !debugColors && (alpha >= 0 || (!(view?.fromRecords && !view.plan) && (isGlass(part.color, sh, unitMM) || framedPanes(part, unitMM).has(sh))));   // mặt đứng/cắt của bản vẽ: chỉ vật liệu có độ đục trong file mới là kính (heuristic màu của IFC làm vách eff7f7 thành kính che thiết bị phía sau)
        const faceColors = debugColors ? null : sh.faceColors;
        // Sheet không có viewport (vd S600): mặt cắt chi tiết (thép I, móng bê tông, cốt thép: ≥ 12 đỉnh, kích thước trên giấy ≥ 0.08 ft) lưu màu trắng nên chìm vào nền;
        // tô xám nhạt (#dcdcdc) như fillPlanCut và đặt z = -0.0015 (trên nền che trắng -0.002, dưới nét vẽ 0).
        let flatCut = false;
        if (!view && model.sheet && !model.views?.length && !debugColors && !faceColors && !glass && color === 0xffffff && sh.verts.length >= 36) {
          const e = M.elements;
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
          for (let q = 0; q + 2 < sh.verts.length; q += 3) {
            const vx = sh.verts[q], vy = sh.verts[q + 1], vz = sh.verts[q + 2];
            const wx = e[0] * vx + e[4] * vy + e[8] * vz + e[12], wy = e[1] * vx + e[5] * vy + e[9] * vz + e[13];
            if (wx < x0) x0 = wx; if (wx > x1) x1 = wx;
            if (wy < y0) y0 = wy; if (wy > y1) y1 = wy;
          }
          flatCut = Math.max(x1 - x0, y1 - y0) >= 0.08;
        }
        const tri = hsr ? (triCache.get(sh) ?? (triCache.set(sh, triangulateShell(sh)), triCache.get(sh)!)) : triangulateShell(sh), out = buckets[faceColors || flatCut ? 'faceCol' : glass ? 'glass' : 'opaque'];
        const triFace = sh.triFace ?? [];
        if (view?.plan && view.fromRecords && sh.fill !== undefined) {   // màu tô phòng / ô Room Legend LƯU TRONG FILE (scanShells fill, scanFills): chiếu đa giác phẳng xuống giấy, nằm dưới nét
          // ĐO ĐƯỢC (A102): toạ độ local của ô tô là TUYỆT ĐỐI, ma trận instance là ma trận "bậy" (xoay 180°/dời) như đường lưới -> dùng ma trận đơn vị (khít tường/lưới, ô Legend khớp chữ)
          const e = IDM.elements; c3.setHex(sh.fill, THREE.SRGBColorSpace);
          const fo = buckets.faceCol;
          for (let k = 0; k + 2 < tri.length; k += 3) {
            const P = [0, 1, 2].map(j => { const x = sh.verts[tri[k + j] * 3], y = sh.verts[tri[k + j] * 3 + 1], z = sh.verts[tri[k + j] * 3 + 2]; const q = vp(view, e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13]); return [q[0], q[1], -0.002]; });
            const poly = clipPoly(P, view.crop);
            for (let j = 1; j + 1 < poly.length; j++) for (const q of [poly[0], poly[j], poly[j + 1]]) { fo.push(q[0], q[1], q[2]); fcol.push(c3.r, c3.g, c3.b); }
          }
          continue;
        }
        if (view?.plan && !isPaperSized(sh)) {
          // Mặt bằng: không chiếu mặt đứng (suy biến thành vệt) mà lấy GIAO của từng tam giác với mặt phẳng cắt Z = y0 -> các đoạn thẳng (đường cắt tường/cột…)
          const w = buckets.wire, e = ins.M.elements, z0 = view.y0;
          if (view.fromRecords) {
            let zl = Infinity, zh = -Infinity;
            for (let q = 0; q + 2 < sh.verts.length; q += 3) { const z = e[2] * sh.verts[q] + e[6] * sh.verts[q + 1] + e[10] * sh.verts[q + 2] + e[14]; if (z < zl) zl = z; if (z > zh) zh = z; }
            if (view.rcp ? zl > z0 + 0.05 : zh < z0 - 0.05) {   // hoàn toàn phía nhìn thấy (dưới mặt cắt với mặt bằng sàn; trên mặt cắt với mặt bằng trần): nét viền chiếu
              const pos = new Float32Array(tri.length * 3);
              for (let k = 0; k < tri.length; k++) {
                const x = sh.verts[tri[k] * 3], y = sh.verts[tri[k] * 3 + 1], z = sh.verts[tri[k] * 3 + 2];
                pos[k * 3] = e[0] * x + e[4] * y + e[8] * z + e[12]; pos[k * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pos[k * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
              }
              const ed = edgesFromTriangles(pos, 25).all;
              for (let k = 0; k + 5 < ed.length; k += 6) {
                const sg = clipSeg(vp(view, ed[k], ed[k + 1]), vp(view, ed[k + 3], ed[k + 4]), view.crop);
                if (sg) w.push(...sg[0], ...sg[1]);
              }
              continue;
            }
          }
          const W = (vi: number) => {
            const x = sh.verts[vi * 3], y = sh.verts[vi * 3 + 1], z = sh.verts[vi * 3 + 2];
            return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
          };
          for (let k = 0; k + 2 < tri.length; k += 3) {
            const P = [W(tri[k]), W(tri[k + 1]), W(tri[k + 2])], hit: number[][] = [];
            for (let j = 0; j < 3; j++) {
              const p = P[j], q = P[(j + 1) % 3], dp = p[2] - z0, dq = q[2] - z0;
              if ((dp < 0) !== (dq < 0) && dp !== dq) { const t = dp / (dp - dq); hit.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
            }
            if ((stairs.get(ii) ?? Infinity) <= view.y0 && Math.min(Math.max(...P.map(q => q[0])) - Math.min(...P.map(q => q[0])), Math.max(...P.map(q => q[1])) - Math.min(...P.map(q => q[1]))) < 0.5) {   // tam giác có hình chiếu mỏng (< 0.5 ft: mặt bậc, mặt đứng của thanh cạnh/lan can — nét dày hai bên ảnh gốc; bỏ mặt đế lớn): các cạnh theo trục
              for (let j = 0; j < 3; j++) {
                const p = P[j], q = P[(j + 1) % 3];
                if (Math.abs(p[0] - q[0]) > 1e-6 && Math.abs(p[1] - q[1]) > 1e-6) continue;
                const sg = clipSeg(vp(view, p[0], p[1]), vp(view, q[0], q[1]), view.crop);
                if (sg) w.push(...sg[0], ...sg[1]);
              }
            }
            if (view.stripeZ !== undefined && P.every(q => Math.abs(q[2] - view.stripeZ!) < 0.05)) stripes(P, view, w);
            if (view.hatchZ !== undefined && P.every(q => Math.abs(q[2] - view.hatchZ!) < 0.05)) stipple(P, view, (ii * 7919 + k) | 0, w);
            if (hit.length !== 2) continue;
            const seg = clipSeg(vp(view, hit[0][0], hit[0][1]), vp(view, hit[1][0], hit[1][1]), view.crop);
            if (seg) {
              if (view.fromRecords && !glass) {
                cutSegs.push([seg[0], seg[1]]);
                for (const [dx, dy] of [[0, 0], [0.0004, 0], [-0.0004, 0], [0, 0.0004], [0, -0.0004]]) {
                  w.push(seg[0][0] + dx, seg[0][1] + dy, seg[0][2], seg[1][0] + dx, seg[1][1] + dy, seg[1][2]);
                }
              } else {
                w.push(...seg[0], ...seg[1]);
              }
            }
          }
          continue;
        }
        if (view) {   // viewport: chiếu rồi cắt từng tam giác theo khung (đa giác → quạt tam giác)
          const Ms = isPaperSized(sh) ? Mann : M, ao = hsr && !isPaperSized(sh) ? occs.get(view) : undefined;
          const bxv = view.cam && view.clipBox && !isPaperSized(sh) && !ins.paper && !ins.viewAnn ? (boxMats.get(view) ?? (boxMats.set(view, { vm: viewMatrix(view, new THREE.Matrix4()), inv: viewMatrix(view, new THREE.Matrix4()).invert() }), boxMats.get(view)!)) : undefined;   // hộp cắt 3D
          const secCut = (!!view.nearClip || !!view.cutGeo) && !ins.viewAnn && !isPaperSized(sh) && (view.secPlane || view.cutGeo);
          // ĐỊA HÌNH bị mặt phẳng cắt xuyên (rộng > 100 ft theo phương ngang view): chỉ giữ ĐƯỜNG CẮT (đường mặt đất), bỏ mặt + cạnh phía sau (đáy/hông địa hình thành chùm đường chéo/ngoằn ngoèo vì không có nắp mặt cắt)
          let ground = false;
          if (secCut) {
            let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
            for (let q = 0; q + 2 < sh.verts.length; q += 3) { v.set(sh.verts[q], sh.verts[q + 1], sh.verts[q + 2]).applyMatrix4(Ms); if (v.x < mnx) mnx = v.x; if (v.x > mxx) mxx = v.x; if (v.z < mnz) mnz = v.z; if (v.z > mxz) mxz = v.z; }
            ground = (mxx - mnx) / view.s > 100 && mnz < 0 && mxz > 0;
          }   // mặt cắt thật: view dùng chung bản sao mô hình có mặt phẳng cắt = mặt phẳng camera
          if (collect) {
            if (!glass && !isPaperSized(sh) && !ground) {
              let o = occs.get(view); if (!o) occs.set(view, o = makeOcc(view));
              for (let k = 0; k + 2 < tri.length; k += 3) {
                const P = [0, 1, 2].map(j => { const vi = tri[k + j]; v.set(sh.verts[vi * 3], sh.verts[vi * 3 + 1], sh.verts[vi * 3 + 2]).applyMatrix4(Ms); return [v.x, v.y, v.z]; });
                const cp = bxv ? clipBoxProj(secCut ? clipZ(P) : P, view.clipBox!, bxv.vm, bxv.inv) : secCut ? clipZ(P) : P;
                for (let j = 1; j + 1 < cp.length; j++) for (const q of [cp[0], cp[j], cp[j + 1]]) o.tris.push(q[0], q[1], q[2]);
              }
            }
            continue;
          }
          for (let k = 0; k + 2 < tri.length; k += 3) {
            const P0 = [0, 1, 2].map(j => { const vi = tri[k + j]; v.set(sh.verts[vi * 3], sh.verts[vi * 3 + 1], sh.verts[vi * 3 + 2]).applyMatrix4(Ms); return [v.x, v.y, v.z]; });
            let subs = [P0];
            if (bxv) { const cp = clipBoxProj(P0, view.clipBox!, bxv.vm, bxv.inv); subs = []; for (let j = 1; j + 1 < cp.length; j++) subs.push([cp[0], cp[j], cp[j + 1]]); }
            if (secCut) {
              const cp = clipZ(P0); subs = []; if (!ground) for (let j = 1; j + 1 < cp.length; j++) subs.push([cp[0], cp[j], cp[j + 1]]);
              // NÉT CẮT (chỉ shell ≤ 40 tam giác = tường/sàn/mái; địa hình + cây có hàng trăm tam giác cắt ra đường ngoằn ngoèo nhiễu — HEURISTIC kích thước, không phải dữ liệu): cạnh mới sinh trên mặt phẳng cắt (cả hai đầu z' = 0, tam giác gốc không có đỉnh ở đó) = biên mặt cắt của tường/sàn → vẽ nét đậm (nhiều nét lệch nhau 0.0008 ft giấy)
              if (!glass && cp.length >= 3 && (tri.length <= 120 || ground) && P0.every(q => q[2] !== 0)) for (let j = 0; j < cp.length; j++) {
                const p = cp[j], q = cp[(j + 1) % cp.length];
                if (p[2] !== 0 || q[2] !== 0 || Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-5) continue;
                for (const [dx, dy] of [[0, 0], [0.0008, 0], [-0.0008, 0], [0, 0.0008], [0, -0.0008]]) {
                  const sg = clipSeg([p[0] + dx, p[1] + dy, 0.001], [q[0] + dx, q[1] + dy, 0.001], view.crop);
                  if (sg) buckets.wire.push(...sg[0], ...sg[1]);
                }
              }
            }
            for (const P of subs) {
              if (ao && occHidden(ao, P)) continue;
              const poly = clipPoly(P, view.crop);
              for (let j = 1; j + 1 < poly.length; j++)
                for (const q of [poly[0], poly[j], poly[j + 1]]) {
                  out.push(q[0], q[1], q[2]);
                  if (faceColors) {
                    c3.setHex(faceColors[triFace[k / 3 | 0]] ?? color, THREE.SRGBColorSpace);
                    fcol.push(c3.r, c3.g, c3.b);
                  }
                }
            }
          }
          continue;
        }
        // IfcSite (mặt đất) thường CÙNG độ cao với mặt trên sàn nhà -> hai mặt đồng phẳng, depth test z-fight.
        // Hạ mặt đất xuống một khoảng vi mô: tối đa 2mm quy đổi theo đơn vị, nhưng KHÔNG ĐƯỢC vượt quá 0.05% chiều cao mô hình
        // để tránh file có đơn vị nhỏ (như file_10.vsfx) bị nền tụt xuống quá sâu làm nhà bay lơ lửng.
        let dz = model.sheet && !view ? (flatCut ? 0.0015 : 0.002) : 0;
        if (ins.name.endsWith('::IfcSite')) {
          const offsetUnit = 5 / unitMM;
          const maxOffset = modelHeight > 0 ? modelHeight * 0.0005 : offsetUnit;
          dz = Math.min(offsetUnit, maxOffset);
        }
        let Ms = M;
        if (ann3D && !view && ins.name === 'Grid' && sh.verts.length <= 60) {
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (let k = 0; k + 2 < sh.verts.length; k += 3) {
            const vx = sh.verts[k], vy = sh.verts[k + 1], vz = sh.verts[k + 2];
            if (vx < x0) x0 = vx; if (vx > x1) x1 = vx;
            if (vy < y0) y0 = vy; if (vy > y1) y1 = vy;
            if (vz < z0) z0 = vz; if (vz > z1) z1 = vz;
          }
          if (Math.max(x1 - x0, y1 - y0, z1 - z0) < 0.05) Ms = scaleAnn3D(M);
        }
        const me = Ms.elements;
        const tx = me[12] - ox, ty = me[13] - oy, tz = me[14] - dz - oz;
        const ev = !view && model.sheet && !model.views?.length && sh.edgeVis && sh.edgeVis.length === tri.length ? sh.edgeVis : null;
        const paperWhite = !view && !!model.sheet && !!model.views?.length && !!ins.paper && color === 0xffffff && !faceColors && !glass;
        const tz2 = paperWhite ? tz - 0.002 : tz;
        const kindKey: ChunkKind = faceColors || flatCut ? 'faceCol' : glass ? 'glass' : 'opaque';
        const outStart = out.length;
        if (indexed && !faceColors && !glass && !flatCut && !ev && !paperWhite) {
          const base = out.length / 3;
          const remap = new Int32Array(sh.verts.length / 3).fill(-1);
          let uCount = 0;
          for (let k = 0; k < tri.length; k++) {
            const vi = tri[k];
            let m = remap[vi];
            if (m < 0) {
              m = uCount++;
              remap[vi] = m;
              const x = sh.verts[vi * 3], y = sh.verts[vi * 3 + 1], z = sh.verts[vi * 3 + 2];
              out.push(me[0] * x + me[4] * y + me[8] * z + tx, me[1] * x + me[5] * y + me[9] * z + ty, me[2] * x + me[6] * y + me[10] * z + tz2);
            }
            idxOpaque.push(base + m);
          }
          spans.opaque.push(idxOpaque.length * 3);
        } else {
          tri.forEach((vi, k) => {
            const x = sh.verts[vi * 3], y = sh.verts[vi * 3 + 1], z = sh.verts[vi * 3 + 2];
            // = Vector3.applyMatrix4 (hàng cuối ma trận afin là 0 0 0 1 nên w = 1): bỏ cấp phát/lời gọi cho mỗi đỉnh
            out.push(me[0] * x + me[4] * y + me[8] * z + tx, me[1] * x + me[5] * y + me[9] * z + ty, me[2] * x + me[6] * y + me[10] * z + tz2);
            if (faceColors || flatCut) {
              const fc = faceColors ? faceColors[triFace[(k / 3) | 0]] : 0xdcdcdc;
              c3.setHex(fc !== undefined ? (flatCut ? fc : tone3D(fc)) : color, THREE.SRGBColorSpace);
              fcol.push(c3.r, c3.g, c3.b);
            }
          });
          spans[kindKey].push(out.length);
          if (paperWhite) skipEdge[kindKey].push([outStart, out.length]);
          if (ev) {
            skipEdge[kindKey].push([outStart, out.length]);
            if (!noEdges) {
              const seenE = new Set<string>(), w = evEdges[kindKey];
              for (let k = 0; k + 2 < tri.length; k += 3) {
                for (let e = 0; e < 3; e++) {
                  if (!ev[k + e]) continue;
                  const a = tri[k + e], b = tri[k + (e + 1) % 3];
                  const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
                  if (seenE.has(ek)) continue;
                  seenE.add(ek);
                  const ax = sh.verts[a * 3], ay = sh.verts[a * 3 + 1], az = sh.verts[a * 3 + 2];
                  const bx = sh.verts[b * 3], by = sh.verts[b * 3 + 1], bz = sh.verts[b * 3 + 2];
                  w.push(
                    me[0] * ax + me[4] * ay + me[8] * az + tx, me[1] * ax + me[5] * ay + me[9] * az + ty, 0,
                    me[0] * bx + me[4] * by + me[8] * bz + tx, me[1] * bx + me[5] * by + me[9] * bz + ty, 0,
                  );
                }
              }
            }
          }
        }
      }
      if (view?.plan && view.fromRecords && cutSegs.length) fillPlanCut(cutSegs, buckets.faceCol, fcol, c3);
      if (collect) return;
      for (const kind of ['opaque', 'glass', 'faceCol', 'wire'] as const) {
        const arr = buckets[kind];
        if (!arr.length) continue;
        if (kind === 'wire') {   // chỉ có đoạn thẳng, không có mặt: vCount = 0
          // file bản vẽ đọc từ bản ghi: nét nhạt (c3dcf0 của logo/khung tên: sáng, gần xám) trên giấy trắng ra xanh nhợt — ảnh gốc vẽ đen
          const lightInk = !view && model.views?.some(v => v.fromRecords) && ((color >> 16) & 255) >= 0xa0 && ((color >> 8) & 255) >= 0xa0 && (color & 255) >= 0xa0 && Math.max(color >> 16 & 255, color >> 8 & 255, color & 255) - Math.min(color >> 16 & 255, color >> 8 & 255, color & 255) < 0x40 && color !== 0xb0b0b0;
          const paperLeak = !view && !!ins.paper && model.sheet && part.byLayer && (Math.max(color >> 16 & 255, color >> 8 & 255, color & 255) - Math.min(color >> 16 & 255, color >> 8 & 255, color & 255) >= 0x40 || (!model.views?.length && color === 0xffffff));   // đường ByLayer trên giấy mang màu rò (vd ffff70 của chấm mặt trời, hoặc ffffff trên sheet không có view như S600) → đen
          const wc = (view?.fromRecords && (color === 0xff0000 || (view.cam && color === 0x0000ff)) ? color : 0) || keepFile(color, part.byLayer) || lineInk || labelInk || (lightInk || paperLeak ? 0x0a0a0a : color), seg = hideBehind && occ ? visibleSegs(occ, arr) : new Float32Array(arr);
          if (!seg.length) continue;
          const useVertexCol = !view && !model.sheet && !model.plan;
          const key = useVertexCol
            ? (cellKey ? `${cellKey}:wireV` : 'wireV')
            : (cellKey ? `${cellKey}:wire:${wc}` : `wire:${wc}`);
          let acc = accs.get(key);
          if (!acc) accs.set(key, acc = { cell: cellKey || undefined, detail, kind, color: useVertexCol ? 0xffffff : wc, opacity: -1, pos: [], nor: [], col: [], edg: [], ranges: [], vCount: 0, eCount: 0, iCount: 0 });
          acc.ranges.push(id, acc.vCount, 0, acc.eCount, seg.length / 3);
          acc.edg.push(seg);
          if (useVertexCol) acc.col.push(fillColorU16(seg.length, wc, c3));
          acc.eCount += seg.length / 3;
          continue;
        }
        const positions = new Float32Array(arr);
        // Pháp tuyến chỉ cần cho KÍNH (MeshStandardMaterial không flatShading). Mọi vật liệu đặc đều flatShading: true (pháp tuyến tính từ đạo hàm màn hình) hoặc MeshBasic nên
        // thuộc tính normal bị bỏ qua -> không dựng/lưu/chuyển giao (file_14: 277 MB và 1.3 s computeVertexNormals; điện thoại hết RAM). Hiển thị không đổi.
        let normals: Float32Array | null = null;
        if (kind === 'glass') {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
          g.computeVertexNormals();
          normals = g.getAttribute('normal').array as Float32Array;
          g.dispose();
        }
        let edges: Float32Array;
        const sp = spans[kind], sk = skipEdge[kind], evE = evEdges[kind];
        if (noEdges) {
          edges = new Float32Array(0);
        } else if (sk.length && sk.length === sp.length && sk[0][0] === 0 && sk[sk.length - 1][1] === positions.length) {
          edges = new Float32Array(evE);
        } else if (edgeMaxTris) {
          // model rất lớn: cạnh từng shell, chỉ shell ít tam giác (xem BuildOptions.edgeMaxTris)
          let edgeSrc = positions;
          if (kind === 'opaque' && idxOpaque.length) {
            edgeSrc = new Float32Array(idxOpaque.length * 3);
            for (let i = 0; i < idxOpaque.length; i++) {
              const vi = idxOpaque[i] * 3, d = i * 3;
              edgeSrc[d] = positions[vi]; edgeSrc[d + 1] = positions[vi + 1]; edgeSrc[d + 2] = positions[vi + 2];
            }
          }
          const sil = !!(view && !view.plan && view.fromRecords);
          const pieces: Float32Array[] = [];
          let a = 0, tot = 0;
          for (const b of sp) {
            // Luôn lọc T-junction: tấm sàn / dải xuất từ Navisworks có tam giác không chung đỉnh, bỏ lọc thì mọi đường chéo tam giác thành "cạnh biên" giả
            if (b > a && (b - a) / 9 <= edgeMaxTris) { const pe = edgesPruned(edgeSrc.subarray(a, b), sil); pieces.push(pe); tot += pe.length; }
            a = b;
          }
          edges = new Float32Array(tot);
          let o2 = 0;
          for (const pe of pieces) { edges.set(pe, o2); o2 += pe.length; }
        } else {
          let edgeSrc = positions;
          if (kind === 'opaque' && idxOpaque.length) {
            edgeSrc = new Float32Array(idxOpaque.length * 3);
            for (let i = 0; i < idxOpaque.length; i++) {
              const vi = idxOpaque[i] * 3, d = i * 3;
              edgeSrc[d] = positions[vi]; edgeSrc[d + 1] = positions[vi + 1]; edgeSrc[d + 2] = positions[vi + 2];
            }
          }
          if (edgeSrc.length / 9 > 30000 && sp.length > 1 && sp[sp.length - 1] === edgeSrc.length) {
            // Bucket khổng lồ (file_13: 1 part 335 shell, 330 000 tam giác): lọc cạnh trên cả bucket là phi tuyến (lưới không gian + T-junction) -> treo hàng chục giây.
            // Các shell độc lập không chia cạnh với nhau nên lọc từng shell riêng (shell lớn nhất 40 000 tam giác ≈ 0.5 s).
            const sil = !!(view && !view.plan && view.fromRecords);
            const pieces: Float32Array[] = [];
            let a = 0, tot = 0;
            for (const b of sp) {
              if (b > a) {
                const sub = edgeSrc.subarray(a, b), pe = sub.length / 9 > 20000 ? edgesFromTriangles(sub, 25, false, sil).all : edgesPruned(sub, sil);   // shell > 20 000 tam giác (mặt cong hữu cơ): bỏ lọc T-junction cho nhanh
                pieces.push(pe); tot += pe.length;
              }
              a = b;
            }
            edges = new Float32Array(tot);
            let o2 = 0;
            for (const pe of pieces) { edges.set(pe, o2); o2 += pe.length; }
          } else {
            edges = edgesPruned(edgeSrc, !!(view && !view.plan && view.fromRecords));
          }
        }
        if (hideBehind && occ && edges.length) edges = visibleSegs(occ, edges);
        // Lọc bỏ các cạnh siêu nhỏ theo tỉ lệ kích thước model (tắt hoàn toàn nếu model < 5m, tối đa 2cm với công trình lớn)
        if (!view && !model.sheet && !model.plan && minEdgeLenSq > 0 && edges.length >= 6) {
          let keep = 0;
          for (let i = 0; i + 5 < edges.length; i += 6) {
            const dx = edges[i + 3] - edges[i], dy = edges[i + 4] - edges[i + 1], dz = edges[i + 5] - edges[i + 2];
            if (dx * dx + dy * dy + dz * dz >= minEdgeLenSq) {
              if (keep !== i) {
                edges[keep] = edges[i]; edges[keep + 1] = edges[i + 1]; edges[keep + 2] = edges[i + 2];
                edges[keep + 3] = edges[i + 3]; edges[keep + 4] = edges[i + 4]; edges[keep + 5] = edges[i + 5];
              }
              keep += 6;
            }
          }
          if (keep < edges.length) edges = edges.subarray(0, keep);
        }
        const op = kind === 'glass' ? alpha : -1;
        // Gộp toàn bộ mặt đặc (opaque) trong cùng cell bằng vertex color để giảm mạnh draw call mà vẫn giữ Frustum Culling
        const mergeOpaque = kind === 'opaque' && !view && !model.sheet && !model.plan;
        const targetKind: ChunkKind = mergeOpaque ? 'faceCol' : kind;
        const isIdxOpaque = kind === 'opaque' && idxOpaque.length > 0;
        const matKey = targetKind === 'faceCol' ? (isIdxOpaque ? 'faceColIdx' : targetKind) : `${targetKind}:${color}:${op}`;
        const key = cellKey ? `${cellKey}:${matKey}` : matKey;
        let acc = accs.get(key);
        if (!acc) accs.set(key, acc = { cell: cellKey || undefined, detail, kind: targetKind, color: targetKind === 'faceCol' ? 0 : color, opacity: op, pos: [], nor: [], col: [], edg: [], ranges: [], vCount: 0, eCount: 0, iCount: 0 });
        const vN = positions.length / 3, eN = edges.length / 3;
        acc.ranges.push(id, acc.vCount, vN, acc.eCount, eN);
        if (isIdxOpaque) {
          const idxArr = new Uint32Array(idxOpaque.length);
          for (let i = 0; i < idxOpaque.length; i++) idxArr[i] = acc.vCount + idxOpaque[i];
          (acc.idx ??= []).push(idxArr);
          (acc.iRanges ??= []).push(acc.iCount, idxArr.length);
          acc.iCount += idxArr.length;
        }
        acc.pos.push(positions);
        if (normals) acc.nor.push(normals);
        if (mergeOpaque) {
          acc.col.push(fillColorU16(positions.length, color, c3));
        } else if (kind === 'faceCol') {
          const colU16 = new Uint16Array(fcol.length);
          for (let i = 0; i < fcol.length; i++) colU16[i] = Math.round(fcol[i] * 65535);
          acc.col.push(colU16);
        }
        acc.edg.push(edges);
        acc.vCount += vN;
        acc.eCount += eN;
      }
    });
  };
  // THẺ CỦA VIEW nằm NGOÀI range của view (ĐO ĐƯỢC A104): file lưu thẻ level/lưới không đều giữa các bản sao (thẻ `Level 2` của West ở instance 589/4209, ngoài range West) →
  // gom mọi thẻ cùng mặt phẳng từ các range khác, khử trùng theo (handle, M), rồi dựng như thuộc view này.
  const foreign = new Map<SheetView, number[]>();
  if (model.sheet && !slice) {
    const isTag = (ins: VsfxModel['instances'][number]) => !ins.paper && !ins.viewAnn && ins.parts.some(pp => pp.shells.some(q => (q.text && !q.text.abs) || q.circle));
    for (const V of model.views ?? []) {
      if (V.plan || !V.fromRecords || !V.nearClip || V.crop[2] <= V.crop[0]) continue;
      const ax = V.axis === 'x' ? 0 : 1, key = (ins: VsfxModel['instances'][number]) => { const q0 = ins.parts[0]?.shells[0]; const lv = q0?.line && ins.parts.every(pp => pp.shells.every(q => q.line && !q.circle && !q.text)) ? Array.from(q0.verts.slice(0, 6), x => x.toFixed(2)).join(',') : ''; const kind = ins.parts.some(pp => pp.shells.some(q => q.text)) ? 't' : ins.parts.some(pp => pp.shells.some(q => q.circle)) ? 'c' : 'o'; return q0?.line && lv ? `${ins.handle}|${lv}` : `${ins.handle}|${kind}|${ins.M.elements[12].toFixed(2)}|${ins.M.elements[13].toFixed(2)}|${ins.M.elements[14].toFixed(2)}`; };
      const have = new Set<string>(), list: number[] = [];
      for (let i = V.from; i <= V.to && i < instances.length; i++) if (isTag(instances[i]) || annLineDepth(instances[i], ax) !== undefined || gridLineDepth(instances[i], ax) !== undefined) have.add(key(instances[i]));
      instances.forEach((ins, j) => {
        if (j >= V.from && j <= V.to) return;
        const dd = annLineDepth(ins, ax) ?? gridLineDepth(ins, ax);
        if (!(isTag(ins) && Math.abs(ins.M.elements[12 + ax] - V.y0) <= 2.5) && !(dd !== undefined && Math.abs(dd - V.y0) <= 2.5)) return;
        const k = key(ins); if (have.has(k)) return;
        have.add(k); list.push(j);
      });
      if (list.length) foreign.set(V, list);
    }
  }
  const runInstances = (collect: boolean) => {
    instances.forEach((ins, li) => procIns(collect, ins, li));
    for (const [V, list] of foreign) for (const j of list) procIns(collect, instances[j], j, V);
  };
  if (hsr) { runInstances(true); for (const o of occs.values()) fillOcc(o); }
  runInstances(false);
  triCache.clear();

  // Vòng tròn quanh tiết diện cột chữ I (mặt bằng): bán kính 0.75 ft mô hình, hiệu chỉnh theo ảnh (đường kính vòng ≈ 2× cạnh chữ I)
  if (columns.length) {
    const view = model.views!.find(q => q.plan)!, SEG = 24, key = 'wire:' + 0x0a0a0a;
    for (const c of columns) {
      const seg: number[] = [];
      for (let k = 0; k < SEG; k++) {
        const a0 = (k / SEG) * 2 * Math.PI, a1 = ((k + 1) / SEG) * 2 * Math.PI;
        const sg = clipSeg([view.a + view.s * (c.x + 0.75 * Math.cos(a0)), view.b + view.s * (c.y + 0.75 * Math.sin(a0)), 0], [view.a + view.s * (c.x + 0.75 * Math.cos(a1)), view.b + view.s * (c.y + 0.75 * Math.sin(a1)), 0], view.crop);
        if (sg) seg.push(...sg[0], ...sg[1]);
      }
      if (!seg.length) continue;
      const arr = new Float32Array(seg);
      let acc = accs.get(key);
      if (!acc) accs.set(key, acc = { kind: 'wire', color: 0x0a0a0a, opacity: -1, pos: [], nor: [], col: [], edg: [], ranges: [], vCount: 0, eCount: 0, iCount: 0 });
      acc.ranges.push(idOf[c.i], acc.vCount, 0, acc.eCount, arr.length / 3);
      acc.edg.push(arr);
      acc.eCount += arr.length / 3;
    }
  }

  // Hatch gạch của mặt cắt địa hình trong từng viewport (vẽ như đường đen, thuộc đối tượng đầu tiên của view)
  if (model.sheet && model.views) {
    for (const view of model.views) {
      const cut = view.plan || view.cam ? null : terrainCut(view, instances);   // hatch gạch là hiệu chỉnh theo ảnh cho mặt cắt; view 3D (cam) không có
      if (!cut) continue;
      const raw: number[] = [];
      let hole: number[] | null = null;   // hố móng: hộp bao (ngang, cao) của các shell nhỏ bị mặt phẳng cắt xuyên qua (nhà), từ đáy thấp nhất của chúng lên
      if (view.fromRecords) {
        const ax = view.axis === 'x' ? 0 : 1, hz = view.axis === 'x' ? 1 : 0;
        for (let i = view.from; i <= view.to; i++) {
          const ins = instances[i];
          if (ins.paper) continue;
          const e = ins.M.elements;
          for (const p of ins.parts) for (const sh of p.shells) {
            if (sh.line || sh.text || sh.circle || sh.image || sh.faces.length === 0) continue;
            let d0 = Infinity, d1 = -Infinity, h0 = Infinity, h1 = -Infinity, z0 = Infinity, z1 = -Infinity;
            for (let k = 0; k + 2 < sh.verts.length; k += 3) {
              const x = sh.verts[k], y = sh.verts[k + 1], z = sh.verts[k + 2];
              const d = e[ax] * x + e[4 + ax] * y + e[8 + ax] * z + e[12 + ax], h = e[hz] * x + e[4 + hz] * y + e[8 + hz] * z + e[12 + hz], zz = e[2] * x + e[6] * y + e[10] * z + e[14];
              if (d < d0) d0 = d; if (d > d1) d1 = d; if (h < h0) h0 = h; if (h > h1) h1 = h; if (zz < z0) z0 = zz; if (zz > z1) z1 = zz;
            }
            if (d0 > view.y0 || d1 < view.y0 || h1 - h0 > 80 || h1 - h0 < 5 || z1 - z0 < 1 || z0 >= 0 || z0 < cut.zw + 0.5) continue;   // khối thấp hơn mặt đất (hố móng/tầng hầm): z0 < 0
            const vmh = viewMatrix(view, new THREE.Matrix4()), pa = new THREE.Vector3(), pb = new THREE.Vector3(), wa = [0, 0, z0], wb = [0, 0, z1];
            wa[hz] = h0; wa[ax] = view.y0; wb[hz] = h1; wb[ax] = view.y0;
            pa.set(wa[0], wa[1], wa[2]).applyMatrix4(vmh); pb.set(wb[0], wb[1], wb[2]).applyMatrix4(vmh);
            const nh = [Math.min(pa.x, pb.x), (Math.min(pa.y, pb.y) - view.b) / view.s, Math.max(pa.x, pb.x), (Math.max(pa.y, pb.y) - view.b) / view.s];
            nh[0] = (nh[0] - view.a) / view.s; nh[2] = (nh[2] - view.a) / view.s;
            if (!hole) hole = nh; else { hole[0] = Math.min(hole[0], nh[0]); hole[1] = Math.min(hole[1], nh[1]); hole[2] = Math.max(hole[2], nh[2]); hole[3] = Math.max(hole[3], nh[3]); }
          }
        }
      }
      hatchSegments(view, cut, raw, hole);
      const seg: number[] = [];
      for (let k = 0; k + 5 < raw.length; k += 6) {
        const c = clipSeg([raw[k], raw[k + 1], raw[k + 2]], [raw[k + 3], raw[k + 4], raw[k + 5]], view.crop);
        if (c) seg.push(...c[0], ...c[1]);
      }
      if (!seg.length) continue;
      const key = 'wire:' + 0x0a0a0a, arr = new Float32Array(seg);
      let acc = accs.get(key);
      if (!acc) accs.set(key, acc = { kind: 'wire', color: 0x0a0a0a, opacity: -1, pos: [], nor: [], col: [], edg: [], ranges: [], vCount: 0, eCount: 0, iCount: 0 });
      acc.ranges.push(idOf[view.from], acc.vCount, 0, acc.eCount, arr.length / 3);
      acc.edg.push(arr);
      acc.eCount += arr.length / 3;
    }
  }

  const chunks: MeshChunk[] = [...accs.values()].map(a => {
    let indices: Uint32Array | Uint16Array | undefined;
    if (a.idx && a.iCount > 0) {
      indices = a.vCount <= 65535 ? new Uint16Array(a.iCount) : new Uint32Array(a.iCount);
      let io = 0;
      for (const p of a.idx) { indices.set(p, io); io += p.length; }
    }
    return {
      cell: a.cell,
      ...(a.detail ? { detail: true } : {}),
      kind: a.kind,
      color: a.color,
      opacity: a.opacity,
      positions: concat(a.pos, a.vCount * 3),
      normals: a.kind === 'glass' ? concat(a.nor, a.vCount * 3) : new Float32Array(0),
      colors: (a.kind === 'faceCol' || a.col.length > 0) ? concatU16(a.col, (a.kind === 'wire' ? a.eCount : a.vCount) * 3) : null,
      edges: concat(a.edg, a.eCount * 3),
      ranges: new Uint32Array(a.ranges),
      ...(indices ? { indices, triRanges: new Uint32Array(a.iRanges!) } : {}),
    };
  });
  if (quantEdges) for (const c of chunks) if (c.kind !== 'wire') quantizeChunk(c);
  if (model.sheet || model.plan) fitTextRuns(texts);
  return { chunks, entities, handles, texts, images, sheet: !!model.sheet, flat2d: (model.sheet && !model.views?.length) || undefined, plan: !!model.plan, unselectable, origin: origin ? [ox, oy, oz] : undefined };
}

/** Nén chunk xuống Int16 chuẩn hoá quanh bbox đỉnh của chunk (sai số ≤ kích thước chunk / 65 534: ~mm với chunk trăm mét). Mặt và cạnh dùng chung lưới lượng tử.
 *  Đỉnh trùng nhau cho kết quả trùng nhau nên không sinh khe nứt. Kính giữ positions Float32 (cần pháp tuyến). */
function quantizeChunk(c: MeshChunk) {
  const p = c.positions, n = p.length;
  if (!n) return;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i += 3) for (let d = 0; d < 3; d++) { const x = p[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
  const ctr = [0, 0, 0], half = [0, 0, 0];
  for (let d = 0; d < 3; d++) { ctr[d] = (mn[d] + mx[d]) / 2; half[d] = Math.max((mx[d] - mn[d]) / 2, 1e-6); }
  const enc = (src: Float32Array) => {
    const q = new Int16Array(src.length);
    for (let i = 0; i < src.length; i += 3) for (let d = 0; d < 3; d++) {
      const v = Math.round(((src[i + d] - ctr[d]) / half[d]) * 32767);
      q[i + d] = v > 32767 ? 32767 : v < -32767 ? -32767 : v;
    }
    return q;
  };
  c.box = [...ctr, ...half];
  if (c.edges.length) { c.edgesQ = enc(c.edges); c.edges = new Float32Array(0); }
  if (c.kind !== 'glass') { c.positionsQ = enc(p); c.positions = new Float32Array(0); }
}

/** Danh sách ArrayBuffer cần chuyển giao (transfer) khi gửi MeshData qua postMessage. */
export function meshDataTransferables(data: MeshData): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (c: MeshChunk) => { for (const a of [c.positions, c.normals, c.colors, c.edges, c.edgesQ, c.positionsQ, c.ranges, c.indices, c.triRanges]) if (a) out.add(a.buffer as ArrayBuffer); };
  for (const c of data.chunks) add(c);
  for (const p of data.protos ?? []) {
    for (const c of p.parts) add(c);
    for (const g of p.groups) { out.add(g.matrices.buffer as ArrayBuffer); out.add(g.entityIds.buffer as ArrayBuffer); }
  }
  return [...out];
}

/** Ghép MeshData của các lát liên tiếp (theo thứ tự instance) thành một: cùng khoá (loại, màu, độ đục) thì nối mảng và dời `ranges` (vStart, eStart) — kết quả giống từng số với dựng tuần tự,
 *  vì chunk mới xuất hiện theo thứ tự lát (lát đứng trước chứa các instance đứng trước) và trong chunk các range vẫn theo thứ tự instance. */
const EMPTY_F32 = new Float32Array(0), EMPTY_U8 = new Uint8Array(0), EMPTY_U16 = new Uint16Array(0), EMPTY_U32 = new Uint32Array(0);
export function mergeMeshData(parts: MeshData[], entities: string[], handles: string[], unselectable?: number[], origin?: Vec3): MeshData {   // không dùng với cạnh nén (quantEdges chỉ đi cùng concatMeshData)
  const byKey = new Map<string, MeshChunk[]>();
  for (const d of parts) for (const c of d.chunks) {
    const k = `${c.cell ?? ''}|${c.kind}|${c.color}|${c.opacity}`;
    const l = byKey.get(k);
    if (l) l.push(c); else byKey.set(k, [c]);
  }
  const chunks: MeshChunk[] = [];
  for (const list of byKey.values()) {
    if (list.length === 1) { chunks.push(list[0]); continue; }
    let nP = 0, nN = 0, nE = 0, nR = 0, nC = 0;
    for (const c of list) { nP += c.positions.length; nN += c.normals.length; nE += c.edges.length; nR += c.ranges.length; if (c.colors) nC += c.colors.length; }
    const firstCol = list[0].colors;
    const positions = new Float32Array(nP), normals = new Float32Array(nN), edges = new Float32Array(nE), ranges = new Uint32Array(nR);
    const colors = firstCol ? (firstCol instanceof Uint8Array ? new Uint8Array(nC) : firstCol instanceof Uint16Array ? new Uint16Array(nC) : new Float32Array(nC)) : null;
    let oP = 0, oN = 0, oE = 0, oR = 0, oC = 0;
    for (const c of list) {
      const vOff = oP / 3, eOff = oE / 3;
      positions.set(c.positions, oP); normals.set(c.normals, oN); edges.set(c.edges, oE);
      if (colors && c.colors) { colors.set(c.colors, oC); oC += c.colors.length; }
      for (let r = 0; r < c.ranges.length; r += 5) {
        ranges[oR + r] = c.ranges[r];
        ranges[oR + r + 1] = c.ranges[r + 1] + vOff;
        ranges[oR + r + 2] = c.ranges[r + 2];
        ranges[oR + r + 3] = c.ranges[r + 3] + eOff;
        ranges[oR + r + 4] = c.ranges[r + 4];
      }
      oP += c.positions.length; oN += c.normals.length; oE += c.edges.length; oR += c.ranges.length;
      // đã chép xong chunk này: bỏ tham chiếu mảng nguồn để GC thu hồi ngay trong lúc ghép (đỉnh bộ nhớ ≈ tổng + một khoá, không phải 2 × tổng — quan trọng trên điện thoại)
      c.positions = EMPTY_F32; c.normals = EMPTY_F32; c.edges = EMPTY_F32; c.colors = c.colors ? (c.colors instanceof Uint8Array ? EMPTY_U8 : c.colors instanceof Uint16Array ? EMPTY_U16 : EMPTY_F32) : null; c.ranges = EMPTY_U32;
    }
    chunks.push({ cell: list[0].cell, kind: list[0].kind, color: list[0].color, opacity: list[0].opacity, positions, normals, colors, edges, ranges });
  }
  return { chunks, entities, handles, texts: parts.flatMap(d => d.texts), images: parts.flatMap(d => d.images), sheet: parts.some(p => p.sheet), flat2d: parts.some(p => p.flat2d) || undefined, plan: parts.some(p => p.plan), unselectable: unselectable ?? parts.flatMap(d => d.unselectable ?? []), origin: origin ?? parts.find(p => p.origin)?.origin };
}

/** Ghép danh sách MeshData KHÔNG nối chunk (không sao chép mảng): chỉ xếp các chunk của từng lát cạnh nhau. Nhiều draw call hơn (số chunk × số lát) nhưng không cần thêm bộ nhớ như mergeMeshData
 *  (đỉnh 2 × kích thước lưới) — dùng cho thiết bị ít RAM. Hiển thị giống hệt: mỗi chunk có bảng range riêng, entity trải trên nhiều chunk đã được hỗ trợ. */
export function concatMeshData(parts: MeshData[], entities: string[], handles: string[], unselectable?: number[], origin?: Vec3): MeshData {
  return { chunks: parts.flatMap(d => d.chunks), entities, handles, texts: parts.flatMap(d => d.texts), images: parts.flatMap(d => d.images), sheet: parts.some(p => p.sheet), flat2d: parts.some(p => p.flat2d) || undefined, plan: parts.some(p => p.plan), unselectable: unselectable ?? parts.flatMap(d => d.unselectable ?? []), origin: origin ?? parts.find(p => p.origin)?.origin };
}

/* Một dòng chữ Revit bị tách thành nhiều đoạn liền nhau (đổi font giữa dòng, vd 111_sheet_00: "あい設計" + "}" + "枠を追加" + "(A1"…): vị trí đầu mỗi đoạn
 * là bề rộng THẬT của đoạn trước theo font Revit. Font canvas (Arial/CJK) rộng hơn -> các đoạn chồng lên nhau. Giới hạn bề rộng mỗi đoạn bằng khoảng
 * tới đoạn kế tiếp trên cùng dòng (cùng entity, cùng hướng, cùng cao, cùng đường cơ sở); buildScene ép ngang khi chữ vẽ ra rộng hơn. */
function fitTextRuns(texts: TextItem[]) {
  const byEnt = new Map<number, TextItem[]>();
  for (const t of texts) { const l = byEnt.get(t.entity); if (l) l.push(t); else byEnt.set(t.entity, [t]); }
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const list of byEnt.values()) {
    if (list.length < 2) continue;
    for (const t of list) {
      let best = Infinity;
      for (const u of list) {
        if (u === t || Math.abs(u.height - t.height) > 1e-3 * t.height || dot(u.ax, t.ax) < 0.9999) continue;
        const d: Vec3 = [u.origin[0] - t.origin[0], u.origin[1] - t.origin[1], u.origin[2] - t.origin[2]];
        if (Math.abs(dot(d, t.ay)) > 0.1 * t.height) continue;
        const along = dot(d, t.ax);
        if (along > 1e-9 && along < best) best = along;
      }
      if (best < 60 * t.height) t.maxWidth = best;
    }
  }
}
