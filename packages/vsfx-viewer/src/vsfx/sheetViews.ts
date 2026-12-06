/* Viewport của file bản vẽ (sheet) ĐỌC TỪ FILE — thay cho hiệu chỉnh theo ảnh (parseTv.markViews/PLAN_VIEW) với view MẶT BẰNG.
 *
 * Bản ghi view (suy luận từ 111_sheet_05, school_sheet_1, file_1_sheet_10, sheet3; mọi số f64 little-endian, o = vị trí của `cx`):
 *   o−16 h | o−8 w | o cx | o+8 cy | o+16 P(3 f64) | o+40 D(3 f64) | o+64 0 | o+72 50
 *   h × w = cửa sổ nhìn của view (đơn vị mô hình, ft), (cx, cy) = tâm cửa sổ tính từ vị trí camera P (mặt bằng: P = (0,0,z) -> tâm cửa sổ = (cx, cy) toạ độ mô hình),
 *   D = vector đơn vị hướng camera: (0,0,±1) = nhìn thẳng xuống (mặt bằng), nằm ngang = mặt đứng, view chú giải (legend) cũng (0,0,1) nhưng P.z = −1 và tỉ lệ 1:1.
 *   Cách nhận ra: trong khoảng ~700 byte quanh bản ghi có KHUNG viewport trên giấy [x0, y0, x1, y1] (4 f64 liền nhau, feet giấy), nằm SAU bản ghi (111_sheet_05: +409…+433),
 *   rộng/cao xấp xỉ cửa sổ × tỉ lệ 1:n (n nguyên: 100 ở 111_sheet_05, 96 = 1/8" ở file_1_sheet_10). Bản ghi lặp lại vài lần trong file — bỏ trùng.
 *   Kiểm chứng: school_sheet_1 — tâm khung (1.623, 1.4105) khớp hiệu chỉnh tay (a = 1.016, b = 1.32 ⇒ tâm cửa sổ (60.434, 9.226) rơi vào (1.620, 1.412)), sai lệch 0.003 ft.
 *   Chiếu: giấy = tâm khung + s·(toạ độ mô hình − tâm cửa sổ), s = 1/n.
 *   CHƯA đọc được: khung cắt thật (crop region — khung viewport lớn hơn vùng có nội dung, vd school_sheet_1 hiệu chỉnh crop nhỏ hơn khung) và cao độ mặt phẳng cắt (P.z của 111_sheet_05 =
 *   25.25 / 38.37 ft trong khi sàn 3FL / 4FL ở 21.65 / 32.48 ft: chưa chắc là mặt phẳng cắt). */
import * as THREE from 'three';
import type { Instance, SheetView } from './types';

export interface ViewRecord {
  /** vị trí `cx` trong luồng */
  o: number;
  h: number;
  w: number;
  cx: number;
  cy: number;
  p: [number, number, number];
  d: [number, number, number];
  /** góc xoay mặt bằng (rad) lưu ở o+64 (0 ở hầu hết view) */
  rot: number;
  /** khoảng cắt của view (ft) — f64 nằm 560–760 byte sau bản ghi, ngay trước −1.0 (+24): 3.937 (= 1.2 m, mặc định Revit) ở mặt bằng tầng, 328.084 (= 100 m) ở tổng mặt bằng (Site Plan) */
  cut?: number;
  /** tỉ lệ 1/n */
  s: number;
  /** khung viewport trên giấy [x0, y0, x1, y1] */
  rect: [number, number, number, number];
  /** khung cắt thật của viewport trên giấy (hình chữ nhật khép kín 5 điểm nằm sau khung `rect`), nếu có */
  clip?: [number, number, number, number];
  box?: [number, number, number, number, number, number];
}

const ok = (x: number, m: number) => Number.isFinite(x) && Math.abs(x) < m;

/** Mọi bản ghi view có khung giấy đi kèm, theo thứ tự trong file (bỏ bản lặp). Chỉ gọi cho file bản vẽ (quét từng byte). */
export function scanViewRecords(raw: Uint8Array): ViewRecord[] {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), f64 = (o: number) => dv.getFloat64(o, true);
  const out: ViewRecord[] = [], seen = new Set<string>();
  for (let o = 640; o + 80 <= raw.length; o++) {
    const hi = raw[o - 1];
    if (hi !== 0x3f && hi !== 0x40) continue;   // w ∈ (1e-3, 1e5): byte cao của f64 là 0x3f hoặc 0x40
    const w = f64(o - 8);
    if (!(w > 1e-3 && w < 1e5)) continue;
    const h = f64(o - 16);
    if (!(h > 1e-3 && h < 1e5) || !(w / h > 0.3 && w / h < 4)) continue;
    const cx = f64(o), cy = f64(o + 8), p: [number, number, number] = [f64(o + 16), f64(o + 24), f64(o + 32)], d: [number, number, number] = [f64(o + 40), f64(o + 48), f64(o + 56)];
    if (!ok(cx, 1e6) || !ok(cy, 1e6) || !p.every(x => ok(x, 1e6)) || !d.every(x => ok(x, 2)) || Math.abs(Math.hypot(d[0], d[1], d[2]) - 1) > 1e-6) continue;
    if (f64(o + 72) !== 50) continue;   // khoảng cắt xa (50) đứng cuối bản ghi — loại các bộ 4 số trùng hợp
    let rect: [number, number, number, number] | null = null, s = 0, zeroRect: [number, number, number, number] | null = null, zeroS = 0;
    for (let k = 0; k < 1206 && !rect; k++) {
      const q = k < 653 ? o + 48 + k : o - 600 + (k - 653);   // sau bản ghi trước, rồi tới trước
      if (q < 0 || q + 32 > raw.length) continue;
      const r: [number, number, number, number] = [f64(q), f64(q + 8), f64(q + 16), f64(q + 24)];
      if (!r.every(x => ok(x, 100))) continue;
      const dw = r[2] - r[0], dh = r[3] - r[1];
      if (!(dw > 1e-3 && dh > 1e-3 && dw < 100)) continue;
      const sx = dw / w, sy = dh / h, n = Math.round(1 / sx);
      if (Math.abs(sx / sy - 1) > 0.03 || n < 1 || n > 1e4 || Math.abs(n * sx - 1) > 0.01) continue;
      if (Math.abs(r[0]) < 1e-6 && Math.abs(r[1]) < 1e-6 && !zeroRect) { zeroRect = r; zeroS = 1 / n; continue; }   // P203: [0, 0, x0, y0] đứng ngay trước [x0, y0, x1, y1] tình cờ khớp tỉ lệ (n=803) -> ưu tiên khung có gốc khác (0,0) nếu có
      rect = r; s = 1 / n;
    }
    if (!rect && zeroRect) { rect = zeroRect; s = zeroS; }
    if (!rect) continue;
    // KHUNG CẮT thật (ĐO ĐƯỢC trên 11 - 展開図(1): 12 view, mỗi view 1 cái): ngay sau khung cửa sổ có vòng chữ nhật khép kín `x1 y0 | x1 y1 | x0 y1 | x0 y0 | x1 y0` (5 cặp f64 liền nhau, trục thẳng)
    // nằm trọn trong khung cửa sổ và nhỏ hơn nó — chính là vùng viewport hiển thị trên giấy (cửa sổ là cả khung nhìn 16:9 của camera, rộng hơn nhiều).
    let clip: [number, number, number, number] | undefined;
    for (let q = o + 48; q + 80 <= Math.min(raw.length, o + 900) && !clip; q++) {
      if (raw[q + 7] !== 0x3f && raw[q + 7] !== 0x40) continue;
      const x1 = f64(q), y0 = f64(q + 8);
      if (!ok(x1, 50) || !ok(y0, 50) || f64(q + 16) !== x1 || f64(q + 72) !== y0 || f64(q + 64) !== x1) continue;
      const y1 = f64(q + 24), x0 = f64(q + 32);
      if (f64(q + 40) !== y1 || f64(q + 48) !== x0 || f64(q + 56) !== y0 || !(x1 > x0 && y1 > y0)) continue;
      // E101 (rmeadvancedsampleproject): khung cắt lệch ra ngoài cửa sổ camera 0.046 ft nhưng cửa sổ rộng gấp > 4 lần khung → nhận với dung sai 0.05 ft.
      // (dung sai không điều kiện làm đổi 04/08/09/A001, nơi cửa sổ chỉ ~2× khung — giữ nguyên các file đó)
      const tol = (rect[2] - rect[0]) * (rect[3] - rect[1]) > 4 * (x1 - x0) * (y1 - y0) ? 0.05 : 1e-6;
      if (x0 < rect[0] - tol || x1 > rect[2] + tol || y0 < rect[1] - tol || y1 > rect[3] + tol) continue;
      clip = [x0, y0, x1, y1];
    }
    // HỘP CẮT 3D (section box của view 3D; ĐO ĐƯỢC M601, khớp ảnh tool ODA: chỉ còn cụm ống): 6 mặt phẳng liền nhau, mỗi mục 48 byte
    // `điểm (3 f64) | pháp tuyến đơn vị hướng VÀO TRONG (3 f64)`; pháp tuyến song song trục → min/max của trục đó.
    let box: [number, number, number, number, number, number] | undefined;
    if (Math.abs(d[2]) < 0.999 && Math.abs(d[1]) < 0.999 && Math.abs(d[0]) < 0.999)
      for (let q = o + 300; q + 48 * 6 <= Math.min(raw.length, o + 3000) && !box; q++) {
        const bx = [NaN, NaN, NaN, NaN, NaN, NaN]; let good = true;
        for (let e = 0; e < 6 && good; e++) {
          const b = q + e * 48, n = [f64(b + 24), f64(b + 32), f64(b + 40)], pt = [f64(b), f64(b + 8), f64(b + 16)];
          const ax = n.findIndex(x => Math.abs(Math.abs(x) - 1) < 1e-9);
          if (ax < 0 || n.some((x, i) => i !== ax && Math.abs(x) > 1e-9) || !ok(pt[ax], 1e4)) { good = false; break; }
          const idx = n[ax] > 0 ? ax : ax + 3;
          if (!Number.isNaN(bx[idx])) good = false; else bx[idx] = pt[ax];
        }
        if (good && bx[0] < bx[3] && bx[1] < bx[4] && bx[2] < bx[5]) box = bx as [number, number, number, number, number, number];
      }
    let cut: number | undefined;
    for (let q = o + 560; q <= o + 760 && q + 32 <= raw.length; q++) {
      if ((raw[q + 7] !== 0x40 && raw[q + 7] !== 0xc0) || f64(q + 24) !== -1) continue;
      const c = f64(q);
      if (Math.abs(c) > 1 && Math.abs(c) < 1e4 && (c > 0 || (f64(q + 8) === 0 && f64(q + 16) === 0))) { cut = c; break; }
    }
    const key = [h, w, cx, cy, ...p, ...d, ...rect].join();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ o, h, w, cx, cy, p, d, s, rect, clip, box, cut, rot: Math.abs(d[2]) > 0.999 && Math.abs(f64(o + 64)) < 7 ? f64(o + 64) : 0 });
  }
  return out;
}

const localBox = (ins: Instance): number[] | null => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of ins.parts) for (const sh of p.shells) for (let k = 0; k + 2 < sh.verts.length; k += 3) for (let d = 0; d < 3; d++) {
    const x = sh.verts[k + d];
    if (x < b[d]) b[d] = x;
    if (x > b[d + 3]) b[d + 3] = x;
  }
  return b[0] <= b[3] ? b : null;
};

/** View chú giải (legend) trên sheet: hình học xuất ở toạ độ camera của view (tỉ lệ 1:1), có khi mang ma trận cũ của view trước (bậy) -> bỏ ma trận, dời tâm cửa sổ về tâm khung giấy.
 *  Chúng đứng thành MỘT KHỐI ở cuối danh sách (sau các bản sao mô hình, trước trang giấy): đi ngược từ cuối, bỏ qua giấy / nền giấy, nhận các instance nằm trọn trong cửa sổ legend.
 *  Mỗi legend là một nhóm instance liên tiếp; nhóm mới bắt đầu ở instance có hộp bao bằng hộp bao của instance đầu nhóm đầu tiên (khung bảng) — 111_sheet_05: 2 bảng, mỗi bảng
 *  mở đầu bằng instance khung bảng 7.150…7.379 × 5.447…5.644. Trả về chỉ số instance đầu khối (hoặc −1 nếu không nhận được). */
function placeLegends(live: Instance[], legends: ViewRecord[], frame: number[] | null, atStart = false, mid = false): number {
  const inWin = (b: number[], allow3D = false) => legends.some(L => {
    const mx = 0.05 * L.w, my = 0.05 * L.h;
    return b[0] >= L.cx - L.w / 2 - mx && b[3] <= L.cx + L.w / 2 + mx && b[1] >= L.cy - L.h / 2 - my && b[4] <= L.cy + L.h / 2 + my && (allow3D ? b[5] <= 1e-6 && b[2] >= -20 : b[5] - b[2] < 1e-6 && Math.abs(b[2]) < 1e-6);
  });
  const block: number[] = [];
  if (atStart) {
    // 111_sheet_04: khối legend đứng ĐẦU danh sách (sau 2 instance giấy), trước các bản sao mô hình
    for (let i = 0; i < live.length; i++) {
      const ins = live[i];
      if (ins.paper) { if (block.length) break; continue; }
      const b = localBox(ins);
      if (!b) continue;
      if (!inWin(b)) break;
      block.push(i);
    }
  } else if (mid) {
    // 111_sheet_06: khối legend nằm GIỮA danh sách (sau bản sao mô hình thứ nhất, trước bản sao thứ hai): lấy đoạn instance liên tiếp dài nhất nằm trọn trong cửa sổ legend
    let best: number[] = [], cur: number[] = [];
    for (let i = 0; i < live.length; i++) {
      const ins = live[i];
      const b = ins.paper ? null : localBox(ins);
      if (b && inWin(b)) cur.push(i);
      else if (!b && !ins.paper && cur.length) continue;
      else { if (cur.length > best.length) best = cur; cur = []; }
    }
    if (cur.length > best.length) best = cur;
    block.push(...best.filter(i => !live[i].paper && localBox(live[i])));
  } else for (let i = live.length - 1; i >= 0; i--) {
    const ins = live[i];
    if (ins.paper) { if (block.length) break; continue; }
    const b = localBox(ins);
    if (!b) continue;
    // nền giấy (tờ giấy tô màu, lớn bằng cả khung) hoặc ký hiệu nhỏ trên giấy (thước tỉ lệ, '?') chưa gắn cờ paper: bỏ qua khi đang ở cuối danh sách
    if (!block.length && frame && b[3] - b[0] > 0.5 * (frame[3] - frame[0])) continue;
    if (!block.length && frame && b[5] - b[2] < 1e-6 && b[3] - b[0] < 0.5) {
      const e = ins.M.elements, wx = e[12] + (b[0] + b[3]) / 2, wy = e[13] + (b[1] + b[4]) / 2;
      if (Math.hypot(e[12], e[13]) > 0.01 && wx >= frame[0] - 0.1 && wx <= frame[3] + 0.1 && wy >= frame[1] - 0.1 && wy <= frame[4] + 0.1) continue;
    }
    if (!inWin(b, block.length > 0 && legends.some(L => L.s <= 0.1))) break;
    block.unshift(i);
  }
  if (!block.length) return -1;
  // chia nhóm theo hộp bao của instance đầu
  const head = localBox(live[block[0]])!, same = (b: number[]) => b.every((x, k) => Math.abs(x - head[k]) < 1e-4);
  const groups: number[][] = [];
  for (const k of block) {
    const b = localBox(live[k])!;
    if (!groups.length || same(b)) groups.push([]);
    groups[groups.length - 1].push(k);
  }
  if (groups.length !== legends.length) return -1;
  groups.forEach((g, gi) => {
    const L = legends[gi], s = L.s, cx = (L.rect[0] + L.rect[2]) / 2, cy = (L.rect[1] + L.rect[3]) / 2;
    const T = new THREE.Matrix4().makeScale(s, s, s).setPosition(cx - s * (L.p[0] + L.cx), cy - s * (L.p[1] + L.cy), 0);
    for (const k of g) { live[k].M = T.clone(); live[k].paper = true; live[k].annotation = true; }
  });
  return atStart ? block[block.length - 1] : block[0];
}

/** Sheet chỉ gồm view LEGEND tỉ lệ nhỏ (M100 - MECHANICAL LEGEND: 7 bản ghi P = (0,0,−1), s = 0.02, tên view HVAC_SM_DUCT_CONDITION, ABBREVIATIONS, PIPING_SYMBOLS…).
 *  ĐO ĐƯỢC: nội dung các legend nằm CHUNG một hệ toạ độ drafting (cửa sổ các view chồng lên nhau) nhưng nối tiếp nhau trong file đúng thứ tự bản ghi view.
 *  Chia danh sách instance thành `legends.length` đoạn liên tiếp theo thứ tự đó (quy hoạch động): hộp bao thế giới của instance phải nằm trong cửa sổ view (phạt 30 / instance lệch),
 *  đoạn khít cửa sổ (log² tỉ lệ diện tích) càng tốt, đoạn rỗng phạt 6. Instance không nằm trọn cửa sổ nào (khối lẫn) theo đoạn đang xét. Mỗi đoạn đặt bằng ma trận legend (scale s + dời tâm cửa sổ về tâm rect). */
/** Sheet chú giải nhiều view s nhỏ (M100): cung trơn recOnly (cút cong…) là hình thật của ký hiệu, parseTv không được strip. */
export const smallLegendSheets = new WeakSet<object>();
function placeSmallLegends(live: Instance[], recs: ViewRecord[], frameM: THREE.Matrix4): boolean {
  const R = recs.length;
  const win = recs.map(r => [r.p[0] + r.cx - r.w / 2, r.p[1] + r.cy - r.h / 2, r.p[0] + r.cx + r.w / 2, r.p[1] + r.cy + r.h / 2]);
  const fits = (b: number[], j: number) => b[0] >= win[j][0] - 0.5 && b[2] <= win[j][2] + 0.5 && b[1] >= win[j][1] - 0.5 && b[3] <= win[j][3] + 0.5;
  const fr = live.reduce<number[] | null>((f, ins) => { if (!ins.paper) return f; const b = localBox(ins); return b && (!f || b[3] - b[0] > f[3] - f[0]) ? b : f; }, null);
  const boxOf = (ins: Instance): number[] | null => {
    const lb = localBox(ins); if (!lb) return null;
    const e = ins.M.elements, b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const x of [lb[0], lb[3]]) for (const y of [lb[1], lb[4]]) { const X = e[0] * x + e[4] * y + e[12], Y = e[1] * x + e[5] * y + e[13]; b[0] = Math.min(b[0], X); b[2] = Math.max(b[2], X); b[1] = Math.min(b[1], Y); b[3] = Math.max(b[3], Y); }
    return b;
  };
  // Dải instance chú giải theo thứ tự file. Instance `paper` nhầm (hộp local ngoài khổ giấy) là nội dung: bỏ ma trận rò.
  // Instance gộp nhiều view cùng handle (hộp bao không vừa cửa sổ nào) được tách từng shell để cắt ranh giới view giữa chừng.
  // ma trận rò = đúng ma trận đặt tờ (chỉ dời) của khung giấy: chữ (toạ độ local tuyệt đối) bỏ nó; ký hiệu hình học (local tương đối) giữ nó để đặt chỗ
  const isTrans = (m: THREE.Matrix4) => { const e = m.elements; return Math.abs(e[0] - 1) < 1e-6 && Math.abs(e[5] - 1) < 1e-6 && Math.abs(e[1]) < 1e-6 && Math.abs(e[4]) < 1e-6; };
  const isTransOrFlip = (m: THREE.Matrix4) => { const e = m.elements; return Math.abs(Math.abs(e[0]) - 1) < 1e-6 && Math.abs(Math.abs(e[5]) - 1) < 1e-6 && Math.abs(e[1]) < 1e-6 && Math.abs(e[4]) < 1e-6; };
  const leakedM = (m: THREE.Matrix4) => { const e = m.elements, f = frameM.elements; return Math.abs(e[0] - 1) < 1e-6 && Math.abs(e[5] - 1) < 1e-6 && Math.abs(e[1]) < 1e-6 && Math.abs(e[4]) < 1e-6 && Math.abs(e[12] - f[12]) < 1e-6 && Math.abs(e[13] - f[13]) < 1e-6; };
  const items: { ins: Instance; b: number[] }[] = [];
  const paperOut: Instance[] = [];
  const smallTs = new Map<string, { h: string; isFace: boolean }>();
  const mKey = (m: THREE.Matrix4) => { const e = m.elements; return `${e[0].toFixed(2)},${e[5].toFixed(2)},${e[12].toFixed(3)},${e[13].toFixed(3)}`; };
  const isLeakedFromPrev = (it: Instance, lb1: number[] | null) => {
    if (!lb1 || !isTransOrFlip(it.M)) return false;
    const rec = smallTs.get(mKey(it.M));
    if (!rec) return false;
    const lx = (lb1[0] + lb1[3]) / 2, ly = (lb1[1] + lb1[4]) / 2;
    const isLineOrTxt = it.parts.every(pp => pp.shells.every(sh => !!sh.line || !!sh.text));
    const thr = rec.h === it.handle ? 2.0 : 1.0;
    return Math.hypot(lx, ly) > thr && isLineOrTxt && (rec.h !== it.handle || rec.isFace);
  };
  const dropLeaked = (it: Instance, bb: number[] | null, lb1: number[] | null): number[] | null => {
    if (!bb || !lb1) return bb;
    const l2d = [lb1[0], lb1[1], lb1[3], lb1[4]];
    if (isLeakedFromPrev(it, lb1) || (!recs.some((_, j) => fits(bb, j)) && recs.some((_, j) => fits(l2d, j)))) {
      it.M = new THREE.Matrix4();
      return l2d;
    }
    return bb;
  };
  for (const ins of live) {
    const lb = localBox(ins); if (!lb) continue;
    const wb0 = boxOf(ins);
    const inFr = (b: number[] | null) => !!fr && !!b && b[0] >= fr[0] - 0.1 && b[2] <= fr[3] + 0.1 && b[1] >= fr[1] - 0.1 && b[3] <= fr[4] + 0.1;
    const hasTxt0 = ins.parts.some(pp => pp.shells.some(sh => !!sh.text));
    const inFrame = (!!fr && lb[0] >= fr[0] - 0.1 && lb[3] <= fr[3] + 0.1 && lb[1] >= fr[1] - 0.1 && lb[4] <= fr[4] + 0.1) || (hasTxt0 && inFr(wb0));
    if (ins.paper) {
      if (!fr || inFrame) continue;
      ins.M = new THREE.Matrix4();
      ins.paper = false;
    }
    const b = boxOf(ins); if (!b) continue;
    if (isTransOrFlip(ins.M)) {
      const e = ins.M.elements, tx = e[12], ty = e[13];
      const lx = (lb[0] + lb[3]) / 2, ly = (lb[1] + lb[4]) / 2;
      const tk = mKey(ins.M);
      const isFace0 = ins.parts.some(pp => pp.shells.some(sh => !sh.line && !sh.text && !sh.circle && !sh.image));
      if (Math.hypot(tx, ty) > 0.5 && Math.hypot(lx, ly) < 1.0 && ins.handle && !smallTs.has(tk)) smallTs.set(tk, { h: ins.handle, isFace: isFace0 });
    }
    if (ins.parts.reduce((n, p) => n + p.shells.length, 0) > 1) {
      // Nếu bất kỳ shell nào của instance mang T rò (đẩy ra ngoài win nhưng local vừa win), bỏ M cho cả instance trước khi tách shell.
      const l2dAll = [lb[0], lb[1], lb[3], lb[4]];
      if (isLeakedFromPrev(ins, lb) || (!recs.some((_, j) => fits(b, j)) && recs.some((_, j) => fits(l2dAll, j)))) ins.M = new THREE.Matrix4();
      for (const p of ins.parts) for (const sh of p.shells) {
        const one: Instance = { ...ins, parts: [{ ...p, shells: [sh] }] };
        if (sh.text && !inFrame && (leakedM(ins.M) || (isTrans(ins.M) && Math.hypot(sh.verts[0] ?? 0, sh.verts[1] ?? 0) > 1))) one.M = new THREE.Matrix4();   // chữ toạ độ tuyệt đối (local lớn) mà M chỉ là dời → M rò (E/N của handle 617731)
        if (sh.line && !inFrame && isTrans(ins.M) && Math.hypot(ins.M.elements[12], ins.M.elements[13]) > 0.5 && Math.hypot(sh.verts[0] ?? 0, sh.verts[1] ?? 0) > 1 && ins.parts.some(pp => pp.shells.some(q => q.text && Math.hypot(q.verts[0] ?? 0, q.verts[1] ?? 0) < 0.5))) one.M = new THREE.Matrix4();   // leader toạ độ tuyệt đối chung instance với chữ tại gốc local (S600 #112)
        if (sh.text && Math.abs(ins.M.elements[0]) < 1e-6 && Math.abs(ins.M.elements[1]) > 0.9) one.M = new THREE.Matrix4();   // chữ mang ma trận xoay 90° rò từ ô kề (toạ độ local đã là toạ độ drafting)
        if (sh.line && !inFrame && Math.abs(ins.M.elements[0]) < 1e-6 && Math.abs(ins.M.elements[1]) > 0.9 && sh.verts.length >= 6 && Math.hypot(sh.verts[0], sh.verts[1]) > 1) one.M = new THREE.Matrix4();   // nét toạ độ drafting tuyệt đối mang M xoay 90° rò (tick cạnh chữ FC/R/D)
        // nét dài (> 1 ft) có toạ độ local nằm trọn khổ giấy = đường kẻ cột/dưới tiêu đề của tờ (toạ độ giấy), không phải nội dung drafting
        if (sh.line && fr && sh.verts.length >= 6 && (leakedM(ins.M) || (isTrans(ins.M) && Math.hypot(ins.M.elements[12], ins.M.elements[13]) < 0.5))) {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (let k = 0; k + 1 < sh.verts.length; k += 3) { x0 = Math.min(x0, sh.verts[k]); x1 = Math.max(x1, sh.verts[k]); y0 = Math.min(y0, sh.verts[k + 1]); y1 = Math.max(y1, sh.verts[k + 1]); }
          if (Math.max(x1 - x0, y1 - y0) > 1 && x0 >= fr[0] - 0.1 && x1 <= fr[3] + 0.1 && y0 >= fr[1] - 0.1 && y1 <= fr[4] + 0.1) { one.M = frameM.clone(); one.paper = true; one.annotation = true; paperOut.push(one); continue; }
        }
        const bb = dropLeaked(one, boxOf(one), localBox(one)); if (bb) items.push({ ins: one, b: bb });
      }
    } else {
      if (!inFrame && !ins.paper && leakedM(ins.M) && ins.parts.every(pp => pp.shells.every(sh => !!sh.text))) ins.M = new THREE.Matrix4();
      // nét toạ độ drafting tuyệt đối (local > 1 ft) mang ma trận xoay 90° rò từ ô kề (tick cạnh chữ FC/R/D): bỏ ma trận (y khớp chữ cùng hàng, ĐO ĐƯỢC ±0.005)
      else if (!inFrame && !ins.paper && Math.abs(ins.M.elements[0]) < 1e-6 && Math.abs(ins.M.elements[1]) > 0.9 && ins.parts.every(pp => pp.shells.every(sh => !!sh.line && sh.verts.every(v => Math.abs(v) < 1e3) && Math.hypot(sh.verts[0], sh.verts[1]) > 1))) ins.M = new THREE.Matrix4();
      const b2 = dropLeaked(ins, boxOf(ins), lb); if (b2) items.push({ ins, b: b2 });
    }
  }
  const N = items.length;
  if (!N) return false;
  const wild = items.map(it => !recs.some((_, j) => fits(it.b, j)));
  // Khi có đúng R cụm detail box giống nhau (vd 12 nét của S600), mỗi view phải chứa 1 cụm và không để view trước ăn cụm hình học đứng ngay trước box của view sau.
  const byShape = new Map<string, number[][]>();
  for (let n = 0; n < N;) {
    const ins = items[n].ins;
    if (!ins.parts.every(pp => pp.shells.every(sh => !!sh.line))) { n++; continue; }
    let m = n + 1;
    while (m < N && items[m].ins.handle === ins.handle && items[m].ins.parts.every(pp => pp.shells.every(sh => !!sh.line))) m++;
    if (m - n >= 8) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let t = n; t < m; t++) { x0 = Math.min(x0, items[t].b[0]); y0 = Math.min(y0, items[t].b[1]); x1 = Math.max(x1, items[t].b[2]); y1 = Math.max(y1, items[t].b[3]); }
      const sk = `${(x1 - x0).toFixed(3)},${(y1 - y0).toFixed(3)}`;
      const arr = byShape.get(sk) ?? []; arr.push([n, m]); byShape.set(sk, arr);
    }
    n = m;
  }
  let viewBoxes: number[][] | null = null;
  for (const arr of byShape.values()) if (arr.length === R) { viewBoxes = arr; break; }
  const hasTxt = (n: number) => items[n].ins.parts.some(pp => pp.shells.some(sh => !!sh.text));
  const maxEnd = viewBoxes ? viewBoxes.map(([bs], j) => {
    if (j === 0) return N;
    let s = bs;
    while (s > viewBoxes![j - 1][1] && !hasTxt(s - 1)) s--;
    return s;
  }) : null;
  const dp: number[][] = Array.from({ length: R + 1 }, () => new Array(N + 1).fill(Infinity));
  const pv: number[][] = Array.from({ length: R + 1 }, () => new Array(N + 1).fill(-1));
  dp[0][0] = 0;
  for (let j = 0; j < R; j++) {
    const wa = (win[j][2] - win[j][0]) * (win[j][3] - win[j][1]);
    for (let a = 0; a <= N; a++) {
      if (!isFinite(dp[j][a])) continue;
      if (viewBoxes && a > viewBoxes[j][0]) continue;
      if (viewBoxes && j > 0 && a < maxEnd![j]) continue;
      const isTxt = (n: number) => items[n].ins.parts.every(pp => pp.shells.every(sh => !!sh.text));
      const cut = a > 0 && a < N && items[a - 1].ins.handle && items[a - 1].ins.handle === items[a].ins.handle && isTxt(a - 1) && isTxt(a) ? 20 : 0;   // không cắt giữa chuỗi nhãn chữ cùng handle (cùng phần tử gốc)
      let b = [Infinity, Infinity, -Infinity, -Infinity], pen = 0;
      const eMin = viewBoxes ? Math.max(a, viewBoxes[j][1]) : a;
      const eMax = maxEnd && j + 1 < R ? maxEnd[j + 1] : N;
      for (let e = a; e <= eMax; e++) {
        if (e > a && e < eMin) { if (!wild[e - 1]) { const x = items[e - 1].b; b = [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])]; if (!fits(x, j)) pen += 8; } continue; }
        if (e > a && !wild[e - 1]) { const x = items[e - 1].b; b = [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])]; if (!fits(x, j)) pen += 8; }
        const c = dp[j][a] + cut + (!isFinite(b[0]) ? (j < R - 1 ? 40 : 6) : pen + Math.log(wa / Math.max(1e-6, (b[2] - b[0]) * (b[3] - b[1]))) ** 2);
        if (c < dp[j + 1][e]) { dp[j + 1][e] = c; pv[j + 1][e] = a; }
      }
    }
  }
  if (!isFinite(dp[R][N])) return false;
  const out: Instance[] = [];
  const Tof = (r: typeof recs[number]) => {
    const cx = (r.rect[0] + r.rect[2]) / 2, cy = (r.rect[1] + r.rect[3]) / 2;
    return frameM.clone().multiply(new THREE.Matrix4().makeScale(r.s, r.s, 1).setPosition(cx - r.s * (r.p[0] + r.cx), cy - r.s * (r.p[1] + r.cy), 0));
  };
  const asg = new Array<number>(N).fill(0);
  let e = N;
  for (let j = R; j >= 1; j--) { const a = pv[j][e]; for (let n = a; n < e; n++) asg[n] = j - 1; e = a; }
  // nét/chữ lẻ nằm ngoài cửa sổ của view được gán nhưng vừa trọn một view khác (DP theo thứ tự file bị lệch ở biên): chuyển sang view đó
  for (let n = 0; n < N; n++) {
    if (wild[n] || fits(items[n].b, asg[n])) continue;
    const alt = recs.map((_, j) => j).filter(j => fits(items[n].b, j));
    if (alt.length === 1) asg[n] = alt[0];
  }
  // nét lẻ vừa nhiều cửa sổ (cửa sổ drafting chồng nhau): chọn view có phần tử CÙNG handle gần nó nhất (mẫu nét 'MAKE-UP WATER' của PIPING nằm lẻ loi sau bảng viết tắt)
  const ctr = (b: number[]) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  for (let n = 0; n < N; n++) {
    const it = items[n]; if (wild[n] || !it.ins.handle || !it.ins.parts.every(pp => pp.shells.every(sh => !!sh.line))) continue;
    const cand = recs.map((_, j) => j).filter(j => fits(it.b, j)); if (cand.length < 2) continue;
    const c0 = ctr(it.b); let best = asg[n], bd = Infinity;
    for (const j of cand) for (let m = 0; m < N; m++) {
      if (m === n || asg[m] !== j || items[m].ins.handle !== it.ins.handle || wild[m]) continue;
      const c1 = ctr(items[m].b), d = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]); if (d < bd) { bd = d; best = j; }
    }
    asg[n] = best;
  }
  const Ts = recs.map(Tof);
  const paperBoxHandles = new Set<string>();
  const paperSymHandles = new Set<string>();
  if (viewBoxes) {
    for (const [bs, be] of viewBoxes) {
      // Khung detail box có M=identity và kích thước khổ giấy (gần kích thước rect) đặt ở tỉ lệ 1:1 tại (tx, ty) của view, không nhân scale s.
      const ins0 = items[bs].ins;
      if (isTrans(ins0.M) && Math.hypot(ins0.M.elements[12], ins0.M.elements[13]) < 1e-4 && ins0.handle) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let t = bs; t < be; t++) { x0 = Math.min(x0, items[t].b[0]); y0 = Math.min(y0, items[t].b[1]); x1 = Math.max(x1, items[t].b[2]); y1 = Math.max(y1, items[t].b[3]); }
        if (x1 - x0 > 0.5 && y1 - y0 > 0.5) paperBoxHandles.add(ins0.handle);
      }
    }
    // Ký hiệu annotation cỡ giấy (vd ký hiệu hàn 5/16" 3-Sides): có nét nhỏ quanh gốc (|local| < 0.15) và chữ sh.h <= 0.01 → chỉ dời tâm qua Ts[j], giữ scale 1:1.
    const symCand = new Map<string, { hasSmallLine: boolean; hasSmallTxt: boolean; big: boolean }>();
    for (const it of items) {
      const h = it.ins.handle; if (!h || paperBoxHandles.has(h)) continue;
      const lb = localBox(it.ins); if (!lb) continue;
      const rec = symCand.get(h) ?? { hasSmallLine: false, hasSmallTxt: false, big: false };
      if (Math.max(Math.abs(lb[0]), Math.abs(lb[1]), Math.abs(lb[3]), Math.abs(lb[4])) > 0.2) rec.big = true;
      for (const p of it.ins.parts) for (const sh of p.shells) {
        if (sh.line) rec.hasSmallLine = true;
        if (sh.text && sh.text.h <= 0.01) rec.hasSmallTxt = true;
      }
      symCand.set(h, rec);
    }
    for (const [h, r] of symCand) if (r.hasSmallLine && r.hasSmallTxt && !r.big) paperSymHandles.add(h);
  }
  for (let n = 0; n < N; n++) {
    const ins = items[n].ins, r = recs[asg[n]];
    if (ins.handle && paperBoxHandles.has(ins.handle) && isTrans(ins.M) && Math.hypot(ins.M.elements[12], ins.M.elements[13]) < 1e-4) {
      const cx = (r.rect[0] + r.rect[2]) / 2, cy = (r.rect[1] + r.rect[3]) / 2;
      ins.M = frameM.clone().multiply(new THREE.Matrix4().makeTranslation(cx - r.s * (r.p[0] + r.cx), cy - r.s * (r.p[1] + r.cy), 0));
    } else if (ins.handle && paperSymHandles.has(ins.handle)) {
      const p = new THREE.Vector3(ins.M.elements[12], ins.M.elements[13], ins.M.elements[14]).applyMatrix4(Ts[asg[n]]);
      ins.M = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
    } else {
      ins.M = Ts[asg[n]].clone().multiply(ins.M);
    }
    ins.paper = true; ins.annotation = true;
    if (!live.includes(ins)) out.push(ins);
  }
  // instance đã tách: thay bản gốc (chỉ còn nằm ở dải gộp) bằng các shell tách, giữ đúng vị trí trong danh sách
  const split = new Set(items.map(it => it.ins).filter(i => !live.includes(i)));
  if (split.size || paperOut.length) {
    const orig = new Set<Instance>(); for (const ins of live) if (!items.some(it => it.ins === ins) && !ins.paper && localBox(ins) && ins.parts.some(p => p.shells.length)) orig.add(ins);
    for (const ins of orig) { const k = live.indexOf(ins); if (k >= 0) live.splice(k, 1); }
    for (const ins of out) live.push(ins);
    for (const ins of paperOut) live.push(ins);
  }
  return true;
}

/** Vùng vẽ view trên tờ = trong khung giấy, bên trái khung tên (đường dọc cao gần hết khung, x lớn nhất còn trong khung). Dùng làm khung cắt cho view không có khung cắt trong bản ghi (view 3D). */
function paperInner(live: Instance[]): [number, number, number, number] | null {
  let fr: number[] | null = null;
  for (const ins of live) { if (!ins.paper) continue; const b = localBox(ins); if (b && b[3] - b[0] > 1.5 && b[3] - b[0] < 8 && (!fr || b[3] - b[0] > fr[3] - fr[0])) fr = b; }
  if (!fr) return null;
  let tx = fr[3];
  for (const ins of live) {
    if (!ins.paper || ins.annotation) continue;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (!sh.line || sh.verts.length < 6) continue;
      const x0 = sh.verts[0], x1 = sh.verts[sh.verts.length - 3], y0 = sh.verts[1], y1 = sh.verts[sh.verts.length - 2];
      if (Math.abs(x0 - x1) < 1e-4 && Math.abs(y1 - y0) > 0.8 * (fr[4] - fr[1]) && x0 < fr[3] - 0.05 && x0 > fr[0] + 0.5 * (fr[3] - fr[0]) && x0 < tx) tx = x0;
    }
  }
  // đường ngang dài (> 60 % bề rộng vùng vẽ) nằm giữa khung = đường chia tờ thành các vùng view; view 3D chiếm vùng dưới đường thấp nhất
  let top = fr[4];
  for (const ins of live) {
    if (!ins.paper || ins.annotation) continue;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (!sh.line || sh.verts.length < 6) continue;
      const x0 = sh.verts[0], x1 = sh.verts[sh.verts.length - 3], y0 = sh.verts[1], y1 = sh.verts[sh.verts.length - 2];
      if (Math.abs(y0 - y1) < 1e-4 && Math.abs(x1 - x0) > 0.6 * (tx - fr[0]) && y0 > fr[1] + 0.3 * (fr[4] - fr[1]) && y0 < fr[4] - 0.2 * (fr[4] - fr[1]) && y0 < top) top = y0;
    }
  }
  return [fr[0], fr[1], tx, top];
}

/** Dựng các view MẶT BẰNG của sheet từ bản ghi view; null nếu file không có (hoặc không ghép được bản sao mô hình với bản ghi) -> dùng đường hiệu chỉnh cũ.
 *  Mỗi view mặt bằng là một BẢN SAO cả mô hình (instance liên tiếp, thứ tự bằng thứ tự bản ghi); bản sao mới bắt đầu ở instance đầu tiên có cùng handle với instance mô hình đầu tiên. */
export function planViewsFromRecords(raw: Uint8Array, live: Instance[], allowElevation = false): SheetView[] | null {
  const recs = scanViewRecords(raw);
  const isSmallScaleLegend = (r: ViewRecord) => Math.abs(r.d[2]) > 0.999 && r.p[0] === 0 && r.p[1] === 0 && r.p[2] === -1 && r.s <= 0.1;
  const hasOtherPlans = recs.some(r => !isSmallScaleLegend(r) && r.s <= 0.1 && (Math.abs(r.d[2]) > 0.999 || allowElevation));
  const isLegend = (r: ViewRecord) => Math.abs(r.d[2]) > 0.999 && r.p[2] === -1 && r.s <= 1.1 && (r.s > 0.1 || (hasOtherPlans && isSmallScaleLegend(r)));
  // view mặt bằng (D = (0,0,±1)), mặt đứng và view 3D tổng quát (khi allowElevation = true, không dùng VIEW_PRESETS cũ)
  const plans = recs.filter(r => !isLegend(r) && r.s <= 0.1 && (Math.abs(r.d[2]) > 0.999 || allowElevation));   // allowElevation: chỉ khi markViews không có view mặt đứng hiệu chỉnh (sheet3 giữ cách cũ)
  const legends = recs.filter(isLegend);
  let frame: number[] | null = null, frameM = new THREE.Matrix4();   // khung giấy = instance giấy rộng nhất
  for (const ins of live) if (ins.paper) { const b = localBox(ins); if (b && (!frame || b[3] - b[0] > frame[3] - frame[0])) { frame = b; frameM = ins.M.clone(); } }
  if (recs.length > 1 && recs.every(r => r.p[0] === 0 && r.p[1] === 0 && r.p[2] === -1 && Math.abs(r.d[2]) > 0.999) && recs.every(r => r.s < 0.9)) {
    const uRecs: ViewRecord[] = [], seenR = new Set<string>();
    for (const r of recs) { const k = r.rect.map(x => x.toFixed(3)).join(','); if (!seenR.has(k)) { seenR.add(k); uRecs.push(r); } }
    if (placeSmallLegends(live, uRecs, frameM)) smallLegendSheets.add(live);
    return null;
  }
  if (!plans.length) {
    if (!legends.length) return null;
    // Sheet chỉ có bảng Legend (vd 18/20 - 建具表, A001 - Title Sheet): các shell giấy và shell legend có thể bị gộp chung 1 handle -> tách cụm giấy ra, rồi đặt cụm legend vào rect của nó.
    const L = legends[0], mx = 0.05 * L.w, my = 0.05 * L.h;
    const inL = (x: number, y: number) => x >= L.cx - L.w / 2 - mx && x <= L.cx + L.w / 2 + mx && y >= L.cy - L.h / 2 - my && y <= L.cy + L.h / 2 + my;
    const inPaper = (x: number, y: number) => !frame || (x >= frame[0] - 0.1 && x <= frame[3] + 0.1 && y >= frame[1] - 0.1 && y <= frame[4] + 0.1);
    const legendMat = (r: ViewRecord) => {
      const cx = (r.rect[0] + r.rect[2]) / 2, cy = (r.rect[1] + r.rect[3]) / 2;
      return frameM.clone().multiply(
        new THREE.Matrix4().makeScale(r.s, r.s, 1).setPosition(cx - r.s * (r.p[0] + r.cx), cy - r.s * (r.p[1] + r.cy), 0),
      );
    };
    const T = legendMat(L);
    const extra: Instance[] = [];
    let legIdx = 0;
    for (const ins of live) {
      if (ins.paper) continue;
      const e = ins.M.elements;
      const legParts: typeof ins.parts = [], papParts: typeof ins.parts = [];
      for (const p of ins.parts) {
        const ls: typeof p.shells = [], ps: typeof p.shells = [];
        for (const sh of p.shells) {
          const x = sh.verts[0], y = sh.verts[1];
          if (x === undefined) continue;
          const wx = e[0] * x + e[4] * y + e[12], wy = e[1] * x + e[5] * y + e[13];
          if (inL(wx, wy)) ls.push(sh);
          else if (inPaper(wx, wy)) ps.push(sh);
        }
        if (ls.length) legParts.push({ ...p, shells: ls });
        if (ps.length) papParts.push({ ...p, shells: ps });
      }
      if (papParts.length && legParts.length) {
        extra.push({ ...ins, parts: papParts, M: frameM.clone().multiply(ins.M), paper: true });
        ins.parts = legParts;
      } else if (papParts.length && !legParts.length) {
        ins.M = frameM.clone().multiply(ins.M); ins.paper = true; continue;
      }
      if (legParts.length) {
        const origM = ins.M.clone();
        const imgShs = legParts.flatMap(p => p.shells.map(sh => ({ p, sh }))).filter(x => x.sh.image);
        if (legends.length > 1 && imgShs.length === legends.length && legParts.every(p => p.shells.every(sh => sh.image))) {
          ins.parts = [{ ...imgShs[0].p, shells: [imgShs[0].sh] }];
          ins.M = T.clone().multiply(origM); ins.paper = true; ins.annotation = true;
          for (let k = 1; k < imgShs.length; k++) {
            extra.push({
              ...ins,
              parts: [{ ...imgShs[k].p, shells: [imgShs[k].sh] }],
              M: legendMat(legends[k]).multiply(origM),
              paper: true,
              annotation: true,
            });
          }
        } else {
          const r = legends[Math.min(legIdx++, legends.length - 1)];
          ins.M = legendMat(r).multiply(origM); ins.paper = true; ins.annotation = true;
        }
      }
    }
    if (extra.length) live.push(...extra);
    return null;
  }
  // legend đứng cuối danh sách (111_sheet_05) hoặc đầu danh sách (111_sheet_04)
  let legendFrom = legends.length ? placeLegends(live, legends, frame) : -1;
  const atStartFrom = legends.length && legendFrom < 0 ? placeLegends(live, legends, frame, true) : -1;
  if (legends.length && legendFrom < 0 && atStartFrom < 0) placeLegends(live, legends, frame, false, true);   // khối legend ở giữa danh sách (06): không cắt danh sách mô hình, chỉ đặt lại ma trận + đánh dấu giấy
  const model = live.map((ins, i) => (ins.paper ? -1 : i)).filter(i => i >= 0 && (legendFrom < 0 || i < legendFrom));
  if (!model.length) return null;
  const first = model[0], h0 = live[first].handle;
  const starts = h0 ? model.filter(i => live[i].handle === h0) : [first];
  if (plans.length === 2 && starts.length !== 2) {
    // Bản sao thứ hai không lặp handle đầu (111_sheet_04): HIỆU CHỈNH — điểm bắt đầu = chỗ handle tụt mạnh (> 5e5) về dải mô hình
    // (< 6e7, không phải cụm chú thích) gần giữa danh sách nhất; ma trận đơn vị.
    let best = -1, bd = Infinity;
    const mid = (first + model[model.length - 1]) / 2;
    for (let k = 1; k < model.length; k++) {
      const i = model[k], pi = model[k - 1], hh = Number(live[i].handle), ph = Number(live[pi].handle);
      if (!(ph - hh > 5e5) || !(hh < 6e7) || i - first < 50 || model[model.length - 1] - i < 50) continue;
      if (Math.abs(i - mid) < bd) { bd = Math.abs(i - mid); best = i; }
    }
    if (best >= 0) starts.splice(0, starts.length, first, best);
  }
  if (plans.length >= 2 && starts.length !== plans.length && plans.every(r => Math.abs(r.d[2]) > 0.999)) {
    // Bản sao sau không lặp lại đúng handle đầu (12 - 天井伏図(1), P406): tìm handle đầu tiên xuất hiện đúng `plans.length` lần cách nhau >= 50 instance.
    const pos = new Map<string, number[]>();
    for (const i of model) { const h = live[i].handle; if (h) { const a = pos.get(h) ?? []; a.push(i); pos.set(h, a); } }
    for (const i of model) {
      const h = live[i].handle, a = h ? pos.get(h) : undefined;
      if (a && a.length === plans.length && a.every((x, k) => k === 0 || x - a[k - 1] >= 50)) {
        starts.splice(0, starts.length, first, ...a.slice(1));
        break;
      }
    }
  }
  if (plans.length === 2 && starts.length !== 2) return null;
  // Nhiều view mặt đứng DÙNG CHUNG một bản sao mô hình (11 - 展開図(1): 12 view nội thất, file chỉ lưu 1 bản sao): nhân bản các instance mô hình (dùng chung hình học) cho từng view
  // để mỗi view có dải instance riêng; mỗi view còn bị cắt ở mặt phẳng camera (`nearClip`: bỏ hình học nằm sau camera — nếu không, tường của phòng bên cạnh che hết view).
  let shared = false, perViewAnn = false, annPlanes: number[] = [], sharedLen: number[] = [];
  if (plans.length > 1 && starts.length !== plans.length && plans.every(r => Math.abs(r.d[2]) <= 0.999)) {
    const lo = model[0], hi = model[model.length - 1];
    if (model.length === hi - lo + 1 && live.slice(lo, hi + 1).every(i => !i.paper)) {
      const copy = live.slice(lo, hi + 1);
      // CHÚ THÍCH RIÊNG TỪNG VIEW (ĐO ĐƯỢC): mỗi view có một dải instance LIỀN NHAU chỉ gồm nét/chữ/vòng (không có mặt): "1FL", dây kích thước, thẻ ①③, ghi chú vật liệu.
      // Khi số dải (≥ 4 instance) đúng bằng số view, dải thứ k thuộc view thứ k (thứ tự 1FL khớp thứ tự bản ghi view: A,B,C,D của từng phòng); phần còn lại (mặt, nét hình học của họ cửa…) dùng chung.
      const noFace = (ins: Instance) => ins.parts.every(pp => pp.shells.every(q => q.line || q.text || q.circle || q.image));
      const runs: [number, number][] = [];
      for (let i = 0; i < copy.length;) {
        if (!noFace(copy[i])) { i++; continue; }
        let j = i; while (j + 1 < copy.length && noFace(copy[j + 1])) j++;
        if (j - i + 1 >= 4 && copy.slice(i, j + 1).some(ins => ins.parts.some(pp => pp.shells.some(q => q.text)))) runs.push([i, j]);   // dải chú thích có chữ (dải chỉ toàn nét = thanh mullion của mô hình)
        i = j + 1;
      }
      const perView = runs.length === plans.length;
      const inRun = (i: number) => runs.findIndex(([a, b]) => i >= a && i <= b);
      perViewAnn = perView;
      if (perView) annPlanes = runs.map(([a, b], k) => {   // mặt phẳng chú thích của dải k = độ sâu phổ biến nhất của các nét toạ độ tuyệt đối trong dải
        const ax = Math.abs(plans[k].d[0]) > 0.999 ? 0 : 1, cnt = new Map<number, number>();
        for (const ins of copy.slice(a, b + 1)) for (const pp of ins.parts) for (const q of pp.shells) {
          if (!q.line || !q.verts.some(x => Math.abs(x) > 0.5)) continue;
          for (let t = ax; t < q.verts.length; t += 3) { const v = Math.round(q.verts[t] * 20) / 20; cnt.set(v, (cnt.get(v) ?? 0) + 1); }
        }
        let best = NaN, bc = 0; for (const [v, c] of cnt) if (c > bc) { bc = c; best = v; }
        return best;
      });
      starts.splice(0, starts.length);
      sharedLen = [];
      for (let k = 0; k < plans.length; k++) {
        starts.push(live.length);
        let n = 0;
        copy.forEach((ins, i) => { const r = perView ? inRun(i) : -1; if (r < 0 || r === k) { live.push(r === k ? { ...ins, viewAnn: true } : { ...ins }); n++; } });
        sharedLen.push(n);
      }
      shared = true;
    }
  }
  if (plans.length > 1 && starts.length !== plans.length && !shared && plans.some(r => Math.abs(r.d[2]) > 0.999) && plans.some(r => Math.abs(r.d[2]) <= 0.999)) {
    // Sheet có CẢ mặt bằng lẫn mặt cắt (E301: 1 mặt bằng + 2 mặt cắt D = ±X): mỗi view một bản sao mô hình, handle đầu KHÔNG lặp đúng (573295 / 573329 / 573302) nhưng mỗi bản sao
    // bắt đầu bằng dải handle tăng dần quanh h0 (|h − h0| ≤ 1000) đứng sau handle ngoài dải đó (đuôi chú thích bản sao trước) → mốc bắt đầu = chỗ dải này khởi động lại.
    const base0 = Number(h0), st = [first];
    if (Number.isFinite(base0)) {
      let prev = base0;
      for (const i of model) {
        if (i <= first) continue;
        const h = Number(live[i].handle);
        if (!Number.isFinite(h)) continue;
        if (Math.abs(h - base0) <= 1000 && prev > base0 + 1000 && i - st[st.length - 1] >= 50) st.push(i);
        prev = h;
      }
      if (st.length === plans.length) starts.splice(0, starts.length, ...st);
    }
  }
  if (plans.length > 1 && starts.length !== plans.length) return null;
  if (plans.length === 1) starts.splice(0, starts.length, first);
  const end = legendFrom >= 0 ? legendFrom - 1 : live.length - 1;
  // ẢNH (logo khung tên…) nằm CHUNG instance với hình học của view (A101: logo Autodesk cùng handle với chấm mặt trời) → tách ra instance giấy riêng, nếu ảnh nằm trong khung giấy
  if (frame) {
    const added: Instance[] = [];
    for (let i = starts[0] ?? 0; i <= end && i < live.length; i++) {
      const ins = live[i]; if (ins.paper) continue;
      const e = ins.M.elements;
      for (const p of ins.parts) {
        const keep: typeof p.shells = [], img: typeof p.shells = [];
        for (const sh of p.shells) {
          const x = sh.verts[0], y = sh.verts[1];
          const wx = x === undefined ? NaN : e[0] * x + e[4] * y + e[12], wy = x === undefined ? NaN : e[1] * x + e[5] * y + e[13];
          (sh.image && wx >= frame[0] - 0.1 && wx <= frame[3] + 0.1 && wy >= frame[1] - 0.1 && wy <= frame[4] + 0.1 ? img : keep).push(sh);
        }
        if (img.length) { p.shells = keep; added.push({ ...ins, parts: [{ color: p.color, shells: img }], paper: true, annotation: true }); }
      }
    }
    live.push(...added);
  }
  const outViews = plans.map((r, k): SheetView => {
    const cxp = (r.rect[0] + r.rect[2]) / 2, cyp = (r.rect[1] + r.rect[3]) / 2;
    const base = { from: starts[k], to: shared ? starts[k] + sharedLen[k] - 1 : k + 1 < starts.length ? starts[k + 1] - 1 : end, s: r.s, depth: 0, crop: [...(r.clip ?? r.rect)] as [number, number, number, number], fromRecords: true as const };
    if (Math.abs(r.d[2]) <= 0.999) {
      if (Math.abs(r.d[0]) <= 0.999 && Math.abs(r.d[1]) <= 0.999) {
        // view 3D tổng quát (axonometric/isometric): dựng hệ trục trực chuẩn (U, V, D) từ up = (0,0,1)
        const d: [number, number, number] = [r.d[0], r.d[1], r.d[2]];
        const lh = Math.hypot(d[0], d[1]) || 1;
        const u: [number, number, number] = [-d[1] / lh, d[0] / lh, 0];
        const v: [number, number, number] = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
        const p: [number, number, number] = [r.p[0] + r.cx * u[0] + r.cy * v[0], r.p[1] + r.cx * u[1] + r.cy * v[1], r.p[2] + r.cx * u[2] + r.cy * v[2]];
        const pin = r.clip ? null : paperInner(live);   // view 3D không có khung cắt: giới hạn trong vùng giấy bên trái khung tên (không cho nội dung tràn ra ngoài tờ)
        const crop3 = pin ? [Math.max(base.crop[0], pin[0]), Math.max(base.crop[1], pin[1]), Math.min(base.crop[2], pin[2]), Math.min(base.crop[3], pin[3])] as [number, number, number, number] : base.crop;
        return { ...base, crop: crop3, y0: 0, plan: false, a: cxp, b: cyp, slab: 'all', cam: { u, v, d, p }, clipBox: r.box && Math.max(r.box[3] - r.box[0], r.box[4] - r.box[1], r.box[5] - r.box[2]) < 50 ? r.box : undefined,   /* HEURISTIC: hộp lớn (A101 158×205 ft) không cắt — tool ODA vẫn hiện vòng la bàn/đường mặt trời; chưa tìm cờ bật/tắt hộp */ annCrop: r.clip ? r.rect : undefined };
      }
      // mặt đứng: nhìn dọc Y; dir = +1 nhìn theo +Y (X sang phải), −1 nhìn theo −Y (X sang trái). Giấy x = cxp + dir·s·(X − Xc), y = cyp + s·(Z − Zc), Xc = Px + dir·cx, Zc = Pz + cy. Không cắt lát độ sâu (slab 'all').
      const axX = Math.abs(r.d[0]) > 0.999, dir = axX ? (r.d[0] > 0 ? 1 : -1) : (r.d[1] > 0 ? -1 : 1), ph = axX ? r.p[1] : r.p[0];   // camera dọc X: giấy-x = ±Y
      const a = cxp - dir * r.s * (ph + dir * r.cx), b = cyp - r.s * (r.p[2] + r.cy);
      // KHUNG CẮT mặt đứng (GIỮ theo yêu cầu người dùng 2026-12-05; HIỆU CHỈNH THEO ẢNH): mặt đất cắt cách toà nhà ≈ 29 ft mỗi bên, sâu 12 ft dưới Z = 0 (file không lưu khung cắt thật).
      // Toà nhà = bbox ngang các shell ≤ 80 ft rộng và cao quá Z = 20 ft thuộc view.
      let x0 = Infinity, x1 = -Infinity;
      for (let i = base.from; i <= base.to && i < live.length; i++) {
        const ins = live[i]; if (ins.paper) continue;
        for (const pp of ins.parts) for (const sh of pp.shells) {
          if (sh.line || sh.text || sh.circle || sh.image) continue;
          let lo = Infinity, hi = -Infinity, zh = -Infinity; const e = ins.M.elements, hi_ = axX ? 1 : 0;
          for (let k = 0; k + 2 < sh.verts.length; k += 3) { const X = e[hi_] * sh.verts[k] + e[4 + hi_] * sh.verts[k + 1] + e[8 + hi_] * sh.verts[k + 2] + e[12 + hi_], Z = e[2] * sh.verts[k] + e[6] * sh.verts[k + 1] + e[10] * sh.verts[k + 2] + e[14]; if (X < lo) lo = X; if (X > hi) hi = X; if (Z > zh) zh = Z; }
          if (hi - lo <= 80 && zh > 20) { if (lo < x0) x0 = lo; if (hi > x1) x1 = hi; }
        }
      }
      let crop = base.crop;
      // View KHÔNG có khung cắt trong khi các view cùng sheet đều có = bản ghi thừa (A104: bản sao 142×252 ft lặp, không có trong ảnh gốc) → thu khung về rỗng.
      if (!r.clip && shared && plans.some(q => q.clip)) crop = [0, 0, 0, 0];
      else if (x1 > x0) {
        const px = [a + dir * r.s * (x0 - 29), a + dir * r.s * (x1 + 29)].sort((m, n) => m - n);
        crop = [Math.max(base.crop[0], px[0]), Math.max(base.crop[1], b - r.s * 12), Math.min(base.crop[2], px[1]), base.crop[3]];
      }
      // MẶT CẮT (không dùng chung bản sao): nhãn view nằm ngay dưới khung cắt có "Section"/"Detail"/断面/詳細 → mặt phẳng camera cắt xuyên mô hình (ĐO ĐƯỢC A105: bậc thang dưới bị tường phía trước che vì không cắt)
      let cutGeo = false;
      if (!shared) for (const ins of live) {
        if (!ins.paper) continue;
        const mx = ins.M.elements[12], my = ins.M.elements[13];
        for (const pp of ins.parts) for (const sh of pp.shells) if (sh.text && /section|detail|断面|詳細/i.test(sh.text.s)) {
          const lx = mx + sh.verts[0], ly = my + sh.verts[1];
          if (lx >= base.crop[0] - 0.2 && lx <= base.crop[2] && ly >= base.crop[1] - 0.3 && ly <= base.crop[1] + 0.02) cutGeo = true;
        }
      }
      return { ...base, crop, y0: axX ? r.p[0] : r.p[1], dir, axis: axX ? 'x' as const : 'y' as const, plan: false, a, b, slab: 'all', cutGeo: cutGeo || undefined, nearClip: shared || undefined, secPlane: shared || undefined, annCrop: r.clip ? (r.rect[2] - r.rect[0] > 4 ? [r.clip[0] - 0.15, r.clip[1] - 0.1, r.clip[2] + 0.35, r.clip[3] + 0.25] as [number, number, number, number] : r.rect) : undefined, annPlane: shared && perViewAnn && Number.isFinite(annPlanes[k]) ? annPlanes[k] : undefined };
    }
    const th = r.rot * (r.d[2] < 0 ? -1 : 1), rc = Math.cos(th), rs = Math.sin(th), qx = r.p[0] + r.cx, qy = r.p[1] + r.cy;
    let y0 = r.p[2] !== -1 ? r.p[2] : r.cut !== undefined && r.cut > 50 ? r.p[2] + r.cut : 3.9;
    // SUY LUẬN (A102): P.z của bản ghi = sàn − 0.67 ft (đáy dải nhìn), KHÔNG phải cao độ cắt; thẻ phòng/ghi chú nằm ở mặt phẳng cắt chuẩn (sàn + 3.94 ft: 3.94 / 13.78). Nếu ≥ 3 instance có chữ cùng cao độ z > y0 + 2 ft thì đó là cao độ cắt
    // ĐO ĐƯỢC (E201, A102): f64 `cut` của bản ghi mặt bằng sàn là cao độ TUYỆT ĐỐI của mặt phẳng cắt (E201: 16.40 = sàn 12.47 + 3.937; A102 tầng 2: 13.78 = cao độ suy từ thẻ), P.z chỉ là đáy dải nhìn
    if (r.d[2] > 0 && r.cut !== undefined && r.cut < 150) y0 = r.cut;
    else if (r.d[2] > 0 && (r.cut === undefined || r.cut < 50)) {
      const hz = new Map<string, number>();
      for (let i = base.from; i <= base.to && i < live.length; i++) {
        const ins = live[i]; if (ins.paper || !ins.parts.some(p => p.shells.some(sh => sh.text && !sh.text.abs))) continue;
        const z = ins.M.elements[14]; if (z > y0 + 2) hz.set(z.toFixed(2), (hz.get(z.toFixed(2)) ?? 0) + 1);
      }
      let bz = NaN, bn = 2; for (const [z, n] of hz) if (n > bn) { bn = n; bz = +z; }
      if (Number.isFinite(bz)) y0 = bz;
    }
    return { ...base, y0, plan: true, rcp: r.d[2] < 0 || undefined, a: cxp - r.s * (rc * qx - rs * qy), b: cyp - r.s * (rs * qx + rc * qy), rot: th ? { a: th, c: rc, s: rs } : undefined, slab: 'cut', annCrop: r.clip ? r.rect : undefined };
  });
  // Sheet có view 3D: nét chú thích của các view không được tràn ra ngoài tờ giấy (M601: level/lưới của mặt cắt lưu xa ngoài khung)
  if (outViews.some(v => v.cam)) {
    let fr: number[] | null = null;
    for (const ins of live) { if (!ins.paper) continue; const b = localBox(ins); if (b && b[3] - b[0] > 1.5 && b[3] - b[0] < 8 && (!fr || b[3] - b[0] > fr[3] - fr[0])) fr = b; }
    if (fr) for (const v of outViews) { let c = v.annCrop ?? v.crop; if (!v.cam && v.crop[2] > v.crop[0]) { const E = 0.25; c = [Math.max(c[0], v.crop[0] - E), Math.max(c[1], v.crop[1] - E), Math.min(c[2], v.crop[2] + E), Math.min(c[3], v.crop[3] + E)]; } v.annCrop = [Math.max(c[0], fr[0]), Math.max(c[1], fr[1]), Math.min(c[2], fr[3]), Math.min(c[3], fr[4])]; }
  }
  return outViews;
}

/** File có view mặt bằng đọc được từ bản ghi viewport (quét từng byte — chỉ gọi cho file bản vẽ). */
export function hasPlanRecords(raw: Uint8Array): boolean {
  return scanViewRecords(raw).some(r => Math.abs(r.d[2]) > 0.999 && r.s <= 0.1);   // (mặt đứng không tính: giữ nguyên quy tắc mảng cũ)
}
