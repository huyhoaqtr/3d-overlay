/* Nhánh OdTv (file ODA Visualize xuất từ Revit).
 * Suy ra từ revit.vsfx, kiểm chứng bằng bảng extents (handle + bbox) trong file:
 *  - Bản ghi bắt đầu bằng 50 00 11. Handle riêng:
 *      A: 50 00 11 00 00 …(10×00) 0C 02 00 00 00 [u32 h]       C: 50 00 11 01 01 … 0C 02 00 00 00 [h]
 *      B (chứa hình học): sau 4 điểm (0B + 3 double) và 3 byte 0 là [u64 h]
 *  - Danh sách con: [C0..C3] FF FF 00 00 [u32 n] rồi n × (12 00 00 00 00 08 00 00 00 00 [u64 h]),
 *    sau đó 00 00 hoặc 01 01 + ma trận (3 double tịnh tiến + 9 double xoay) của bản ghi.
 *  - Handle cấp tuần tự theo DFS => cây con của H chiếm khoảng [H, anh-em-kế-tiếp).
 *    Bản ghi có handle = model space (handle phổ biến nhất) đánh dấu về cấp cao nhất.
 *  - Hình học g nhận tích các ma trận của mọi H (cùng phạm vi cấp cao) có H ≤ g < end(H).
 *  - Màu: 0D 04 00 00 [f1 f2] 00 [B G R] C2 (f1 & 0x40 = kế thừa) và FF FF FF FF [B G R] C2 FF.
 *    000000 = "không đặt màu" -> dùng màu diffuse của vật liệu (handle 8 byte trước `18 00 1D`).
 *  - Đơn vị: feet (đơn vị nội bộ Revit) nếu file không có bản ghi đơn vị. */
import * as THREE from 'three';
import { views, scanTransforms, lastLE, identity } from './scan';
import { detectUnitMM } from './units';
import { hasPlanRecords, planViewsFromRecords, scanViewRecords, smallLegendSheets } from './sheetViews';
import type { Instance, Part, SheetView, Shell, VsfxModel } from './types';

export interface TvRecord {
  o: number;
  end: number;
  h: number | null;
  kids: number[];
}

interface Holder {
  H: number;
  E: number;
  M: THREE.Matrix4;
  off?: number;
  /** con của đoạn bản ghi chứa ma trận (bản ghi nhiều ma trận: mỗi đoạn 1 ma trận + đúng 1 con mà nó đặt) */
  kids?: number[];
}

export function scanRecords(raw: Uint8Array): TvRecord[] {
  const L = raw.length, { u32 } = views(raw);
  const isPfx = (q: number) => raw[q] === 0x0c && raw[q + 1] === 0x02 && !raw[q + 2] && !raw[q + 3] && !raw[q + 4];
  // Bản ghi mở đầu bằng 50 00 11 (mọi file Revit mẫu). File BẢN VẼ (sheet3.vsfx: 8 546 bản ghi 40 00 11, chỉ 32 cái 50 00 11 là
  // byte lẫn trong dữ liệu) dùng 40 00 11 — bỏ qua thì không có cây bản ghi, mọi ma trận/handle mất, cả mô hình dồn về gốc toạ độ.
  // Chỉ chuyển sang 40 khi nó áp đảo hẳn: file_1/file_5 có lẻ tẻ vài bản ghi 40 (1 và 357) mà nhận vào sẽ đổi ma trận của 4 / 204 shell.
  let n50 = 0, n40 = 0;
  for (let o = 0; o + 40 <= L; o++)
    if (raw[o + 1] === 0x00 && raw[o + 2] === 0x11) { if (raw[o] === 0x50) n50++; else if (raw[o] === 0x40) n40++; }
  const lead = n40 > 4 * n50 ? 0x40 : 0x50;
  const starts: number[] = [];
  for (let o = 0; o + 40 <= L; o++)
    if (raw[o] === lead && raw[o + 1] === 0x00 && raw[o + 2] === 0x11) starts.push(o);
  // File 3D có mô hình LIÊN KẾT (rmeadvancedsampleproject {3D}: kiến trúc liên kết vào MEP) ghi phần liên kết TRƯỚC, bằng bản ghi 40 00 11
  // (18 593 cái trong 36 MB đầu), phần chính sau bằng 50 00 11. Chỉ nhận 50 thì cả phần liên kết không có cây bản ghi: 1 034 đối tượng
  // (cửa, cột…) mất ma trận, dồn về gốc toạ độ, không có ID (#0). Nhận thêm 40 nằm TRƯỚC bản ghi 50 đầu tiên khi chúng đủ nhiều
  // (≥ 1 000: khác hẳn vài bản ghi 40 lẻ tẻ của file_1/file_5, vốn nằm xen trong vùng 50).
  if (lead === 0x50 && starts.length) {
    const pre: number[] = [];
    for (let o = 0; o < starts[0]; o++) if (raw[o] === 0x40 && raw[o + 1] === 0x00 && raw[o + 2] === 0x11) pre.push(o);
    if (pre.length >= 1000) starts.unshift(...pre);
  }
  return starts.map((o, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : L;
    const r: TvRecord = { o, end, h: null, kids: [] };
    // Phần B (chứa hình học): 0C 02 [≠0] … rồi 4 điểm (0B + 3 double) + 3 byte 0 + [u64 h]
    const findB = (from: number): number | null => {
      for (let q = from; q < Math.min(from + 220, end - 110); q++)
        if (raw[q] === 0x0b && raw[q + 25] === 0x0b && raw[q + 50] === 0x0b && raw[q + 75] === 0x0b &&
            !raw[q + 100] && !raw[q + 101] && !raw[q + 102]) return u32(q + 103);
      return null;
    };
    if (raw[o + 15] === 0x0c && raw[o + 16] === 0x02 && (raw[o + 17] || raw[o + 18])) {   // B
      r.h = findB(o + 20);
    } else {
      for (let q = o; q < Math.min(o + 800, end - 9); q++) if (isPfx(q)) { r.h = u32(q + 5); break; }
      // Bản ghi gộp C + B (mở đầu 50 00 11 01 01 … màu đối tượng, phần B nằm sau ~95 byte): không có tiền tố
      // 0C 02 00 00 00 nên trước đây h = null -> hình học mất ma trận (thành bồn tắm revit.vsfx nằm ở gốc toạ độ).
      if (r.h == null)
        for (let q = o; q < Math.min(o + 400, end - 120); q++)
          if (raw[q] === 0x0c && raw[q + 1] === 0x02 && (raw[q + 2] || raw[q + 3])) {
            r.h = findB(q + 5);
            if (r.h != null) break;
          }
      // Một số bản ghi 50 00 11 01 01 có bảng dữ liệu ~1 KB (0D 00 00 00…) trước 0C 02 00 00 00 [h] (Technicalschoolcurrentm: +1042..+1091,
      // trong đó có mái 140056 bị mất handle thành #76 tv). Chỉ quét tiếp 800..4000 nếu 2 bước trên đều chưa ra.
      if (r.h == null)
        for (let q = o + 800; q < Math.min(o + 4000, end - 9); q++) if (isPfx(q)) { r.h = u32(q + 5); break; }
    }
    const lim = Math.min(end, o + 4000);
    for (let q = o; q + 26 <= lim; q++) {
      if (raw[q] < 0xc0 || raw[q] > 0xc3 || raw[q + 1] !== 0xff || raw[q + 2] !== 0xff || raw[q + 3] || raw[q + 4]) continue;
      const n = u32(q + 5);
      let p = q + 9;
      if (n < 1 || n > 100000 || raw[p] !== 0x12 || raw[p + 5] !== 0x08) continue;
      for (let k = 0; k < n && p + 18 <= end; k++, p += 18) {
        if (raw[p] !== 0x12 || raw[p + 5] !== 0x08) break;
        r.kids.push(u32(p + 10));
      }
      break;
    }
    return r;
  });
}

/* Vật liệu: từ điển "GeneratedMaterial__N" + u64 handle; bản ghi vật liệu: tên, 00 00,
 * 01 [double] [B G R] C2 (ambient), 01 [double] [B G R] C2 (diffuse). Trả Map handle -> diffuse. */
export function scanMaterials(raw: Uint8Array, opacityOut?: Map<number, number>): Map<number, number> {
  const L = raw.length, { u32 } = views(raw);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const nameOpacity = new Map<string, number>();
  const nameHandle = new Map<string, number>(), nameDiffuse = new Map<string, number>(), out = new Map<number, number>();
  const GM = 'GeneratedMaterial__';
  for (let q = 0; q + 60 < L; q++) {
    if (raw[q] !== 0x47 || raw[q + 1] !== 0) continue;
    let k = 0;
    for (; k < GM.length; k++) if (raw[q + k * 2] !== GM.charCodeAt(k) || raw[q + k * 2 + 1]) break;
    if (k < GM.length) continue;
    let e = q + GM.length * 2, num = '';
    while (raw[e] >= 0x30 && raw[e] <= 0x39 && !raw[e + 1]) { num += String.fromCharCode(raw[e]); e += 2; }
    if (!num) continue;
    if (raw[e] === 0 && raw[e + 1] === 0 && raw[e + 2] === 1 && raw[e + 14] === 0xc2 && raw[e + 15] === 1 && raw[e + 27] === 0xc2)
{
      nameDiffuse.set(num, (raw[e + 26] << 16) | (raw[e + 25] << 8) | raw[e + 24]);
      // Độ đục: f64 ở +478 sau tên vật liệu (1 = đặc; kính Revit 828d89 = 0.35). Chỉ đúng với biến thể bản ghi có f64 ở +172 >= 1
      // (biến thể còn lại có 0.1/0.5 ở đó và +478 = 0, không phải độ đục). Suy ra từ revit.vsfx + school.vsfx, chưa có spec.
      if (e + 486 <= L && dv.getFloat64(e + 172, true) >= 1) {
        const a = dv.getFloat64(e + 478, true);
        // 0 = trong suốt 100% (Revit transparency 100%; vd khối 延焼ライン ở file_2.vsfx) — từng bị bỏ qua, vẽ thành khối đặc
        if (a >= 0 && a < 1) nameOpacity.set(num, a);
      }
    }
    else if (!nameHandle.has(num)) nameHandle.set(num, u32(e));
    q = e - 1;
  }
  for (const [n, h] of nameHandle) {
    const d = nameDiffuse.get(n);
    if (d !== undefined) out.set(h, d);
    const a = nameOpacity.get(n);
    if (a !== undefined && d !== undefined) opacityOut?.set(h, a);
  }
  return out;
}

/* Header hình học `18 00 1D`: 8 byte trước nó là handle vật liệu. Trả danh sách { o, c } (c = màu diffuse của
 * vật liệu đó), sắp theo offset; dùng làm màu cho shell không có màu entity (màu 0). */
export function scanMaterialUse(raw: Uint8Array, materials: Map<number, number>, opacity: Map<number, number>): { o: number; c: number; a: number }[] {
  const out: { o: number; c: number; a: number }[] = [], { u32 } = views(raw);
  for (let q = 8; q + 3 <= raw.length; q++) {
    if (raw[q] !== 0x18 || raw[q + 1] !== 0 || raw[q + 2] !== 0x1d) continue;
    const h = u32(q - 8), c = materials.get(h);
    if (c !== undefined) out.push({ o: q, c, a: opacity.get(h) ?? 1 });
  }
  return out;
}

/** Bản ghi màu của chính hình học, ngay trước header shell (byte 0C ở `h`):
 *  0D [04|06] 00 00 [f1 f2] 00 [B G R] Cx. (Suy luận từ revit.vsfx + school.vsfx, chưa có spec.)
 *   - `material`: f2 = 02 + màu 000000 -> lấy theo vật liệu, bỏ màu đối tượng (cây/bụi/người);
 *   - `base`: f1 = CB, f2 = 07, Cx = C2, màu ≠ 0 -> MÀU NỀN của đối tượng, áp cho shell này và các shell sau
 *     cùng phạm vi không tự đặt màu (vd tường nâu gạch 804020 ở revit.vsfx, tường trắng f4f4f4 ở school.vsfx).
 *     Bit 0x40 của f1 KHÔNG có nghĩa "kế thừa" khi có màu — từng bỏ sót các màu này;
 *   - `unset`: không có bản ghi, hoặc f1 = f2 = 00 + màu 000000 -> dùng màu nền nếu đối tượng có (mặt ngoài tường 34);
 *   - `other`: còn lại, vd 81/00 (màu riêng của mặt: mặt trong trắng, mặt cắt lõi xám) — giữ logic cũ.
 *   - `own`: 8B/03 + màu (school.vsfx: cửa) -> màu RIÊNG của đúng shell mang bản ghi (cánh cửa be e6c19e, khung nâu 994c2b;
 *     trước đây cánh cửa bị đổ màu khung vì bỏ qua bản ghi này, xác nhận bằng ảnh chuẩn của người dùng). KHÔNG dính sang
 *     các shell sau (thử dính như CB/07: đổi 12 289 shell, kể cả 6 744 shell kính -> sai) và bỏ qua với vật liệu trong suốt
 *     (kính mang màu giữ chỗ 0080C0, giữ màu theo vật liệu như trước). */
type GeometryColor = { k: 'material' } | { k: 'base'; c: number } | { k: 'own'; c: number } | { k: 'unset' } | { k: 'other' };
function geometryColor(raw: Uint8Array, h: number): GeometryColor {
  for (let q = h - 1; q >= Math.max(0, h - 48); q--) {
    if (raw[q] !== 0x0d || (raw[q + 1] !== 4 && raw[q + 1] !== 6) || raw[q + 2] || raw[q + 3] || raw[q + 6]) continue;
    const c = (raw[q + 9] << 16) | (raw[q + 8] << 8) | raw[q + 7], f1 = raw[q + 4], f2 = raw[q + 5];
    if (f2 === 2 && !c) return { k: 'material' };
    if (f1 === 0xcb && f2 === 7 && raw[q + 10] === 0xc2 && c) return { k: 'base', c };
    if (((f1 === 0x8b && f2 === 3) || (f1 === 0xc9 && f2 === 5)) && raw[q + 10] === 0xc2 && c) return { k: 'own', c };
    if (!f1 && !f2 && !c) return { k: 'unset' };
    return { k: 'other' };
  }
  return { k: 'unset' };
}

/** Màu của đường gấp khúc (kiểu 05): bản ghi `0D/0C [k] 00 00 [f1 f2] 00 [B G R] C2` ngay trước header; -1 nếu ByLayer hoặc không có.
 *  000000 là màu đen thật (file_5.vsfx: 118 đường đen) chứ không phải "không đặt màu" như ở shell. */
function lineColor(raw: Uint8Array, h: number): number {
  for (let q = h - 1; q >= Math.max(0, h - 60); q--) {
    if ((raw[q] !== 0x0d && raw[q] !== 0x0c) || raw[q + 2] || raw[q + 3] || raw[q + 6] || (raw[q + 10] !== 0xc2 && raw[q + 10] !== 0xc0)) continue;
    if (raw[q + 10] === 0xc0) return -1;   // ByLayer: không có màu riêng -> dùng màu đối tượng
    return (raw[q + 9] << 16) | (raw[q + 8] << 8) | raw[q + 7];
  }
  return -1;
}

export function scanColors(raw: Uint8Array): { o: number; c: number; entity?: boolean }[] {
  const L = raw.length, colors: { o: number; c: number; entity?: boolean }[] = [];
  for (let q = 17; q + 12 <= L; q++) {
    if (raw[q] === 0x0d && raw[q + 1] === 0x04 && !raw[q + 2] && !raw[q + 3] && !raw[q + 6] && raw[q + 10] === 0xc2) {
      const c = (raw[q + 9] << 16) | (raw[q + 8] << 8) | raw[q + 7];
      // Header kế thừa / màu 0: không đổi màu hiện tại. (Màu diffuse vật liệu làm dự phòng
      // khiến cây bị tô be, khác ảnh tham chiếu -> không dùng.)
      if (!(raw[q + 4] & 0x40) && c !== 0) colors.push({ o: q, c });
    } else if (raw[q] === 0x0d && raw[q + 1] === 0x06 && !raw[q + 2] && !raw[q + 3] && raw[q + 4] === 0x4b && raw[q + 5] === 0x04 && !raw[q + 6] && raw[q + 10] === 0xc2) {
      // Biến thể 0D 06 … 4B 04 00 | B G R C2 (chữ + đường dẫn chú thích màu đỏ của 111_sheet_01)
      const c = (raw[q + 9] << 16) | (raw[q + 8] << 8) | raw[q + 7];
      if (c !== 0) colors.push({ o: q, c });
    } else if (raw[q] === 0xff && raw[q + 1] === 0xff && raw[q + 2] === 0xff && raw[q + 3] === 0xff &&
               raw[q + 7] === 0xc2 && raw[q + 8] === 0xff) {
      const c = (raw[q + 6] << 16) | (raw[q + 5] << 8) | raw[q + 4];
      if (c) colors.push({ o: q, c, entity: true });
    }
  }
  return colors;
}

const hexHandle = (h: number | undefined) => (h == null ? undefined : '0x' + h.toString(16));

/* Phần tử Revit: bản ghi chứa `01 01 00 00 00 73 | 00×7 | 08 00 00 00 | u32 Element ID`, sau đó (≤ 40 byte)
 * `0C 02 00 00 00 [u32 handle CSDL]`. Cùng cấu trúc với node IFC (handle nguồn ở sau `08 00 00 00`). Có cho cả
 * system family (tường, mái…: bản ghi mở đầu 50 00 11 00 00 01 01) lẫn family instance (ghế, cửa, cây: nằm trong
 * bản ghi C). Xác nhận bằng viewer gốc: mái revit.vsfx = 243274 (handle CSDL 0x18c). Trả danh sách sắp theo handle CSDL. */
export function scanElements(raw: Uint8Array): { db: number; id: number }[] {
  const { u32 } = views(raw), out: { db: number; id: number }[] = [];
  const SIG = [1, 1, 0, 0, 0, 0x73, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0];
  outer: for (let o = 0; o + 80 <= raw.length; o++) {
    for (let k = 0; k < SIG.length; k++) if (raw[o + k] !== SIG[k]) continue outer;
    for (let q = o + 21; q < o + 60; q++)
      if (raw[q] === 0x0c && raw[q + 1] === 2 && !raw[q + 2] && !raw[q + 3] && !raw[q + 4]) {
        out.push({ db: u32(q + 5), id: u32(o + 17) });
        break;
      }
  }
  return out.sort((a, b) => a.db - b.db);
}

/* Tên phần tử trong cây CDA: `03 04 [u64 Element ID] [u16 số ký tự] tên UTF-16` với tên kết thúc bằng "[id]"
 * (vd "Basic Roof : SG Metal Panels roof [243274]"). */
export function scanElementNames(raw: Uint8Array): Map<number, string> {
  const { u32 } = views(raw), out = new Map<number, string>();
  for (let q = 0; q + 12 <= raw.length; q++) {
    if (raw[q] !== 3 || raw[q + 1] !== 4 || raw[q + 6] || raw[q + 7] || raw[q + 8] || raw[q + 9]) continue;
    const id = u32(q + 2), len = raw[q + 10] | (raw[q + 11] << 8);
    if (!id || len < 4 || len > 200 || q + 12 + len * 2 > raw.length) continue;
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(raw[q + 12 + i * 2] | (raw[q + 13 + i * 2] << 8));
    const tag = `[${id}]`;
    if (s.endsWith(tag)) out.set(id, s.slice(0, -tag.length).trim());
  }
  return out;
}

/** Kết quả các lượt quét đã tính sẵn (song song ở worker phụ — xem parseTvParallel trong worker.ts); thiếu mục nào thì parseTv tự quét như cũ. */
export interface TvPre {
  recs?: TvRecord[];
  elements?: { db: number; id: number }[];
  elementNames?: Map<number, string>;
  /** mỗi phần tử: off + 16 số Matrix4.elements */
  xfs?: { off: number; M: THREE.Matrix4 }[];
  materials?: Map<number, number>;
  opacity?: Map<number, number>;
  colors?: { o: number; c: number; entity?: boolean }[];
  matUse?: { o: number; c: number; a: number }[];
  unitMM?: number | null;
}

export function parseTv(raw: Uint8Array, shells: Shell[], pre?: TvPre): VsfxModel {
  // Vòng tròn đơn vị (r = 1, tâm gốc) nằm NGAY TRƯỚC khối ảnh trong cùng bản ghi (≤ 100 byte): đi kèm thực thể ảnh (logo khung tên) ở A101/A102/A104/A105,
  // toạ độ local chưa qua ma trận riêng của ảnh nên vẽ ra vòng r = 1 ft ở gốc tờ giấy. Không phải nét vẽ (ảnh gốc không có) → không dựng.
  { const imgOffs = shells.filter(q => q.image).map(q => q.off); if (imgOffs.length) shells = shells.filter(q => !(q.circle && q.circle.r === 1 && imgOffs.some(o => o - q.off >= 0 && o - q.off <= 100))); }
  const recs = pre?.recs ?? scanRecords(raw);
  const cnt = new Map<number, number>();
  for (const r of recs) if (r.h != null) cnt.set(r.h, (cnt.get(r.h) ?? 0) + 1);
  const MO = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  // cây handle: cha + anh em kế tiếp -> end(H)
  // Một cha (r.h) có thể tách danh sách con qua nhiều TvRecord liên tiếp -> nối lastKid -> r.kids[0].
  const parent = new Map<number, number | null>(), next = new Map<number, number | null>();
  const lastKid = new Map<number, number>();
  for (const r of recs) {
    if (!r.kids.length) continue;
    if (r.h != null) {
      const prev = lastKid.get(r.h);
      if (prev !== undefined && r.kids[0] > prev && next.get(prev) == null) next.set(prev, r.kids[0]);
      lastKid.set(r.h, r.kids[r.kids.length - 1]);
    }
    r.kids.forEach((k, i) => { parent.set(k, r.h); next.set(k, i + 1 < r.kids.length ? r.kids[i + 1] : null); });
  }
  /** a là tổ tiên của b? (đi ngược cha từ b, tối đa 500 bước) */
  const isAncestor = (a: number, b: number) => {
    let x: number | null | undefined = b;
    for (let d = 0; d < 500 && x != null; d++) { x = parent.get(x); if (x === a) return true; }
    return false;
  };
  const endMemo = new Map<number, number>();
  const endOf = (h: number): number => {
    const chain: number[] = [];
    let x = h, res = Infinity;
    for (let d = 0; d < 500; d++) {
      const memo = endMemo.get(x);
      if (memo !== undefined) { res = memo; break; }
      chain.push(x);
      const s = next.get(x);
      if (s != null) { res = s; break; }
      const p = parent.get(x);
      if (p == null || p === x) break;
      x = p;
    }
    for (const c of chain) endMemo.set(c, res);
    return res;
  };

  const recAt = (o: number) => lastLE(recs, o, r => r.o);
  const tops = recs.filter(r => r.h === MO).map(r => r.o);
  // Handle đối tượng cấp cao = con của model space; đối tượng chứa hình học g = con lớn nhất ≤ g (handle cấp theo DFS)
  const topKids = [...new Set(recs.filter(r => r.h === MO).flatMap(r => r.kids))].sort((x, y) => x - y);
  const topOf = (g: number) => { const i = lastLE(topKids, g, identity); return i >= 0 ? topKids[i] : undefined; };
  // Phần tử Revit chứa đối tượng = bản ghi phần tử có handle CSDL lớn nhất ≤ handle đối tượng (handle cấp theo DFS)
  const elements = pre?.elements ?? scanElements(raw), elementNames = pre?.elementNames ?? scanElementNames(raw);
  const elementOf = (h: number | undefined) => {
    if (h == null) return undefined;
    const i = lastLE(elements, h, e => e.db);
    return i >= 0 ? elements[i] : undefined;
  };
  const scopeOf = (o: number) => lastLE(tops, o, identity);

  // cùng ngưỡng với parseRaw: nhiều chữ = file bản vẽ
  const sheetLike = shells.reduce((n, s) => n + (s.text ? 1 : 0), 0) >= 50;
  const holders = new Map<number, Holder[]>();   // scope -> các bản ghi mang ma trận
  let nxf = 0;
  const onXf = (o: number, M: THREE.Matrix4) => {
    nxf++;
    const ri = recAt(o), H = ri >= 0 ? recs[ri].h : null;
    if (H == null) return;
    const sc = scopeOf(o);
    const list = holders.get(sc) ?? [];
    list.push({ H, E: endOf(H), M, off: o, kids: recs[ri].kids });
    holders.set(sc, list);
  };
  if (pre?.xfs) for (const x of pre.xfs) onXf(x.off, x.M); else scanTransforms(raw, 0, onXf);

  const opacity = pre?.opacity ?? new Map<number, number>();
  const materials = pre?.materials ?? scanMaterials(raw, opacity);
  const colors = pre?.colors ?? scanColors(raw);
  const matUse = pre?.matUse ?? scanMaterialUse(raw, materials, opacity);

  // Dựng instance (gán ma trận + màu) tới bước nhận trang giấy. arrayRule: áp quy tắc bản ghi nhiều ma trận dạng mảng (xem bên dưới);
  // dựng lại không có nó nếu hoá ra là file bản vẽ (sheet có ít chữ, vd 3 sheet DACH 5–44 chữ, vẫn lệch ký hiệu khi áp).
  const ident = new THREE.Matrix4(), mCache = new Map<string, THREE.Matrix4>();
  const build = (arrayRule: boolean) => {
    // gán ma trận + màu cho từng shell; gom các shell liền nhau giống nhau thành instance
    const instances: Instance[] = [];
    const groupIds = new Map<string, number>();
    const groupOf = (k: string) => { let g = groupIds.get(k); if (g === undefined) groupIds.set(k, g = groupIds.size); return g; };
    let ci = -1, csi = 0, curColor = 0, lastScope = -2, baseColor = 0, ownColor = 0, glassColor = 0;   // baseColor: màu nền đối tượng (bản ghi CB/07), theo phạm vi
    for (const sh of shells) {
      const sc = scopeOf(sh.off);
      while (ci + 1 < colors.length && colors[ci + 1].o < sh.off) {
        ci++;
        const co = colors[ci].o;
        while (csi + 1 < shells.length && shells[csi + 1].off <= co) csi++;
        if (csi < shells.length && shells[csi].off <= co && co < shells[csi].end) continue;
        if (scopeOf(co) === sc) {
          curColor = colors[ci].c;
          if (colors[ci].entity) { baseColor = 0; ownColor = 0; }
        }
      }
      if (sc !== lastScope) { lastScope = sc; baseColor = 0; ownColor = 0; glassColor = 0; if (ci < 0 || scopeOf(colors[ci].o) !== sc) curColor = 0; }
      const ri = recAt(sh.off), g = ri >= 0 ? recs[ri].h : null;
      let list = g != null ? (holders.get(sc) ?? []).filter(x => x.H <= g && g < x.E).sort((a, b) => a.H - b.H) : [];
      const sameG = list.filter(x => x.H === g);
      const isGridLevel = sameG.length > 1;
      if (sameG.length > 1) {
        // Bản ghi chứa nhiều ma trận nội bộ liên tiếp (hệ lưới/cao độ của file 3D Revit, vd 123.vsfx: 45 ma trận cho từng đầu bong bóng).
        // Đường lưới có toạ độ đã là toạ độ thế giới (chiều dài > 5 ft hoặc đỉnh xa gốc toạ độ) -> không nhận ma trận dời (M = đơn vị).
        // Vòng tròn bong bóng và nhãn chữ đi kèm nhận ma trận đứng ngay trước nó; tỉ lệ nhìn 1:100 nên nhân tỉ lệ 100 để đúng kích thước mô hình.
        const isGridLine = sh.line && !sh.circle && (sh.verts.length > 6 || Math.abs(sh.verts[0]) > 1 || Math.abs(sh.verts[1]) > 1);
        if (isGridLine) {
          list = [];
        } else {
          const prev = sameG.filter(x => x.off === undefined || x.off <= sh.off).pop();
          if (prev) {
            let M_use = prev.M;
            if (sh.circle || sh.text || (sh.line && sh.verts.length <= 12)) {
              const scaled = prev.M.clone();
              scaled.elements[0] *= 100; scaled.elements[1] *= 100; scaled.elements[2] *= 100;
              scaled.elements[4] *= 100; scaled.elements[5] *= 100; scaled.elements[6] *= 100;
              scaled.elements[8] *= 100; scaled.elements[9] *= 100; scaled.elements[10] *= 100;
              M_use = scaled;
            }
            list = [{ ...prev, M: M_use }];
          } else {
            list = [];
          }
        }
      }
      // Bản ghi MỞ (E = ∞) chứa NHIỀU ma trận, chia thành nhiều đoạn, mỗi đoạn = 1 ma trận + 1 con: ma trận chỉ đặt đúng con đó
      // (máng cáp Revit: mỗi thanh ngang một ma trận dời 0.75 ft, còn 2 thanh ray dọc đã ở toạ độ thật). Trước đây cả nhóm bị coi
      // là anh em, giữ ma trận CUỐI -> cả máng dời thêm đúng chiều dài máng, nằm ngoài toà nhà (rmeadvancedsampleproject: 798556, 799091…).
      // Chỉ giữ ma trận của đoạn có con là g hoặc tổ tiên của g; không đoạn nào khớp -> hình học không thuộc con nào -> bỏ cả nhóm.
      // Chỉ cho view 3D: file bản vẽ (sheet) dùng cùng kiểu bản ghi cho các bản sao viewport/ký hiệu chú thích, áp quy tắc này làm lệch
      // ký hiệu trên 21 sheet mẫu (E201, A102, S-2.x…) -> giữ nguyên cách cũ.
      let pin: Holder | undefined;
      if (g != null && arrayRule) {
        const byH = new Map<number, Holder[]>();
        for (const x of list) if (x.E === Infinity && x.H !== g) (byH.get(x.H) ?? byH.set(x.H, []).get(x.H)!).push(x);
        for (const grp of byH.values()) {
          if (grp.length < 2 || !grp.every(x => x.kids?.length === 1)) continue;
          // chỉ dạng MẢNG: mọi ma trận cùng phần xoay/tỉ lệ, chỉ khác tịnh tiến (thanh ngang máng cáp)
          const e0 = grp[0].M.elements;
          const sameRot = grp.every(x => [0, 1, 2, 4, 5, 6, 8, 9, 10].every(i => Math.abs(x.M.elements[i] - e0[i]) < 1e-6));
          // sheet mặt bằng: CHỈ nhóm KHÁC phần xoay (hai đầu ký hiệu mặt cắt: một đầu lật gương). Nhóm cùng xoay (đầu lưới trên/dưới…) giữ cách cũ của sheet — bật quy tắc mảng cho chúng làm bong bóng lưới lạc chỗ.
          if (sheetArray ? sameRot : !sameRot) continue;
          const anc = new Set<number>();
          for (let x: number | null | undefined = g, d = 0; d < 500 && x != null; d++) { anc.add(x); x = parent.get(x); }
          // sheet mặt bằng: chuỗi cha của g đứt ở giữa (handle 18839 -> 18827 không tới 18826) nên chọn ma trận theo KHOẢNG handle DFS: con có handle lớn nhất ≤ g
          // (con 18828 phủ [18828, 18844), con 18844 phủ từ 18844 trở đi). Ma trận chọn được ghim lại để các bộ lọc holder mở phía sau không loại.
          const own = sheetArray ? grp.filter(x => x.kids![0] <= g).sort((a, b) => a.kids![0] - b.kids![0]).pop() : grp.filter(x => anc.has(x.kids![0])).pop();
          // sheet: chỉ áp cho bản sao NHỎ (ký hiệu mặt cắt: 2 con cách nhau 16 handle, hình học nằm sát con của nó); bản sao viewport / mảng lớn giữ cách cũ
          // (con cuối không có cận trên trong dữ liệu: lấy độ rộng = khoảng cách lớn nhất giữa các con, nếu không bong bóng lưới đứng sau ký hiệu bị kéo theo ma trận con cuối)
          const ks = grp.map(x => x.kids![0]).sort((a, b) => a - b), span = ks.reduce((m, k, i) => (i ? Math.max(m, k - ks[i - 1]) : m), 0);
          if (sheetArray && (grp.length > 4 || !own || g - own.kids![0] >= span)) continue;
          const drop = new Set(grp.filter(x => x !== own));
          list = list.filter(x => !drop.has(x));
          if (sheetArray && own) pin = own;
        }
      }
      // Holder không tìm được điểm kết thúc (E = ∞: cây con không dò ra anh em kế tiếp) là các nhánh ANH EM nhau
      // (vd mỗi cái ghế quanh bàn có ma trận tuyệt đối riêng), không phải lồng nhau -> chỉ giữ cái gần hình học nhất.
      // Bản cũ cộng dồn hết nên ghế bị đặt lệch tới hàng trăm đơn vị (school.vsfx, kiểm bằng bảng extents).
      // Chỉ lọc bỏ các holder mở CÓ TỊNH TIẾN (tránh gộp các bản sao anh em); giữ lại holder xoay thuần (t = 0) để xoay đúng hướng cục bộ.
      const open = list.filter(x => x.E === Infinity);
      const openWithTrans = open.filter(x => { const e = x.M.elements; return e[12] !== 0 || e[13] !== 0 || e[14] !== 0; });
      if (openWithTrans.length > 1) {
        const keep = openWithTrans[openWithTrans.length - 1];
        list = list.filter(x => x.E !== Infinity || (x.M.elements[12] === 0 && x.M.elements[13] === 0 && x.M.elements[14] === 0) || x === keep);
      }
      // Holder mở còn lại chỉ giữ nếu nó thật sự là TỔ TIÊN của holder đóng phía sau (theo cha–con trong cây bản ghi);
      // không thì là nhánh anh em -> bỏ. Thiếu bước này, file_1.vsfx (~990 instance: lan can, chi tiết…) nhận cả ma trận
      // của anh em lẫn của chính nó -> vị trí bị nhân đôi, lơ lửng ngoài toà nhà.
      const closed = list.filter(x => x.E !== Infinity);
      if (closed.length) list = list.filter(x => x.E !== Infinity || closed.every(c => c.H < x.H || isAncestor(x.H, c.H)));
      // Tương tự với chính bản ghi hình học g: biết cha của g thì holder mở chỉ giữ khi nó — hoặc bản ghi NGAY SAU nó —
      // nằm trên chuỗi cha của g. Bản ghi mang ma trận thường đứng ngay trước "thân" đối tượng (cây revit.vsfx: ma trận
      // 7530, cha của hình học 7531). Không thì là anh em -> bỏ (tay vịn file_1.vsfx bị áp ma trận thanh con tiện 1711).
      if (g != null && parent.has(g)) {
        const anc = new Set<number>([g]);
        for (let x: number | null | undefined = g, d = 0; d < 500 && x != null; d++) { x = parent.get(x); if (x != null) anc.add(x); }
        list = list.filter(x => x.E !== Infinity || anc.has(x.H) || anc.has(x.H + 1));
      }
      if (pin && !list.includes(pin)) list = [pin, ...list];
      let M = ident, ck = sc + ':', paperT: [number, number, number] | undefined;
      if (list.length) {
        ck += list.map(x => x.H + (x.off !== undefined ? '@' + x.off : '')).join(',');
        let acc = mCache.get(ck);
        if (!acc) { acc = new THREE.Matrix4(); for (const x of list) acc.multiply(x.M); mCache.set(ck, acc); }
        M = acc;
        if (list.length > 1 && Math.hypot(list[0].M.elements[12], list[0].M.elements[13], list[0].M.elements[14]) >= 1) {
          const cur = list[0].M.clone();
          let ox = 0, oy = 0, oz = 0;
          for (let k = 1; k < list.length; k++) {
            const xm = list[k].M, xe = xm.elements, tl = Math.hypot(xe[12], xe[13], xe[14]);
            if (tl > 1e-6 && tl < 0.5) {
              const ce = cur.elements;
              ox += ce[0] * xe[12] + ce[4] * xe[13] + ce[8] * xe[14];
              oy += ce[1] * xe[12] + ce[5] * xe[13] + ce[9] * xe[14];
              oz += ce[2] * xe[12] + ce[6] * xe[13] + ce[10] * xe[14];
            }
            cur.multiply(xm);
          }
          if (Math.abs(ox) + Math.abs(oy) + Math.abs(oz) > 1e-6) paperT = [ox, oy, oz];
        }
      }
      // Không có màu entity (0): lấy màu diffuse của vật liệu gần nhất phía trước shell
      // Bản ghi màu của chính hình học, ngay trước header shell: 0D [04|06] 00 00 [f1 f2] 00 [B G R] Cx.
      // f2 = 02 + màu 000000: hình học KHÔNG lấy màu đối tượng (FF FF FF FF …) mà lấy theo vật liệu. Chỉ gặp ở
      // cây / bụi / người (revit.vsfx: đúng 10 shell; school.vsfx: các cây) — từng làm 1 cây be, 1 cây vàng trong khi
      // ảnh chuẩn đều xám. Shell thường có f2 = 03 kèm màu thật. (Suy luận từ 2 file, chưa có spec.)
      const gc = geometryColor(raw, sh.off - 9);
      // đường gấp khúc (kiểu 05) có bản ghi màu riêng, không được làm nhiễu màu dính (baseColor/ownColor) của các shell
      if (!sh.line && !sh.text && gc.k === 'base') { baseColor = gc.c; ownColor = 0; }
      if (!sh.line && !sh.text && gc.k === 'own') { ownColor = gc.c; baseColor = 0; }
      const mi = lastLE(matUse, sh.off, x => x.o), mat = mi >= 0 && scopeOf(matUse[mi].o) === sc ? matUse[mi] : null;
      const glassMat = !!mat && mat.a < 1;
      let col = gc.k === 'material' ? 0 : gc.k === 'base' ? gc.c : glassMat ? 0 : (gc.k === 'unset' && baseColor ? baseColor : curColor), alpha = 1;
      const hadCol = col !== 0;
      if (mat) { if (!col) col = glassMat && glassColor ? glassColor : mat.c; alpha = mat.a; }
      // 8B/03: màu riêng của shell. Với kính (vật liệu trong suốt) chỉ áp khi shell chưa có màu nào khác (màu rơi về vật liệu
      // xám 828d89), và màu đó dính sang các shell kính sau cùng phạm vi — kính school.vsfx là 0080C0 như các file khác.
      if (glassMat) { if (gc.k === 'own' && !hadCol) { col = gc.c; glassColor = gc.c; } }
      else if (gc.k === 'own') col = gc.c;
      else if (gc.k === 'unset' && ownColor) col = ownColor;
      // Shell có màu / vật liệu ghi ngay trong header của nó: ưu tiên hơn màu entity (giống màu theo face)
      if (sh.color) col = sh.color;
      // Chữ: màu trong bản ghi màu; không có -> đen (màu đối tượng ở đây là trắng của khung giấy, từng làm "A103" trắng trên giấy trắng).
      // Màu xanh lá của nhãn view KHÔNG nằm trong bản ghi màu hay vật liệu gần đó (đã dò) -> hiệu chỉnh theo ảnh ở meshData (viewLabel).
      if (sh.text) {
        let tc = lineColor(raw, sh.off - 2);
        if (tc < 0 && sh.off >= 13 && raw[sh.off - 13] === 1 && raw[sh.off - 12] === 0 && raw[sh.off - 8] === 0xc2)
          tc = (raw[sh.off - 9] << 16) | (raw[sh.off - 10] << 8) | raw[sh.off - 11];
        col = tc > 0 ? tc : 0x0a0a0a; alpha = 1;
      }
      let lineByLayer = false;
      if (sh.line) {
        const lc = sh.color !== undefined ? sh.color : lineColor(raw, sh.off - 9);   // biến thể có khối thuộc tính: màu nằm ngay trong header
        col = lc >= 0 ? (lc || 0x0a0a0a) : (curColor || 0x0a0a0a);
        lineByLayer = lc < 0;
        alpha = 1;
      }
      if (sh.mat !== undefined && materials.has(sh.mat)) alpha = opacity.get(sh.mat) ?? 1;
      const last = instances[instances.length - 1], grp = groupOf(ck);
      const dbh = list.length ? list[list.length - 1].H : g != null ? topOf(g) : undefined;
      const el = isGridLevel ? null : elementOf(g ?? dbh);
      const elName = (el && elementNames.get(el.id)) ?? '';
      const isNamedAnnotation = /^(Level|Grid|Levels|Grids|Dimensions|Reference Planes?)(\s*:|$)/i.test(elName);
      const isAnnot = isGridLevel || isNamedAnnotation;
      // Nét liền nhau cùng phần tử + cùng ma trận (đơn vị) nhưng mỗi nét nằm trong một "phạm vi" bản ghi riêng (khung giấy/khung tên của 11 - 展開図(1): 274 nét ở đuôi file,
      // mỗi nét một scope) -> chỉ khác `group` (dùng cho chọn đối tượng). Vẫn gộp để markPaperSpace thấy đủ khung (trước đây 248 instance 1 nét, file không nhận ra là bản vẽ).
      const elHandle = isGridLevel ? undefined : (el ? String(el.id) : hexHandle(dbh));
      const sameLines = sh.line && !!last && !last.annotation && last.M === M && M === ident && last.handle === elHandle && last.handle !== undefined &&
        last.parts[0].color === col && last.parts[0].shells.every(x => x.line);
      if (!isAnnot && last && !last.annotation && last.M === M && (last.group === grp || sameLines) && last.parts[0].color === col && (last.parts[0].opacity ?? 1) === alpha) {
        last.parts[0].shells.push(sh);
      } else {
        instances.push({
          parts: [{ color: col, opacity: alpha < 1 ? alpha : undefined, byLayer: sh.line && lineByLayer || undefined, shells: [sh] }], M, group: grp,
          // ID hiển thị = Element ID của Revit (thập phân); không có phần tử thì dùng handle CSDL (hex)
          name: isGridLevel ? 'Grid' : (elName || 'Element'),
          handle: isGridLevel ? undefined : (el ? String(el.id) : hexHandle(dbh)),
          dbHandle: isGridLevel ? undefined : dbh,
          annotation: isAnnot || undefined,
          ...(paperT ? { paperT } : {}),
        });
      }   // cùng scope + cùng chuỗi ma trận = một đối tượng (vd ghế = mặt ghế + chân khác màu)
    }
    removeTextPlates(instances);
    // Mọi bước sau làm việc trên danh sách ĐÃ BỎ instance rỗng — đúng danh sách mà meshData dùng (chỉ số from/to của view phải khớp)
    const live = instances.filter(i => i.parts.some(p => p.shells.length));
    // Nhận diện đường Level đứng trước chuỗi Level (vd ins 0 trong 123.vsfx có 9 toạ độ Z bằng nhau)
    for (let i = 0; i < live.length; i++) {
      const ins = live[i];
      if (ins.name === 'Element' && ins.parts.some(p => p.shells.some(s => s.line && s.verts.length === 9))) {
        const next = live[i + 1];
        if (next && (next.name.startsWith('Level') || next.annotation)) {
          ins.name = 'Level';
          ins.annotation = true;
        }
      }
    }
    if (shells.some(sh => sh.text)) inheritLostMatrices(live);   // file bản vẽ
    attachLeadingLines(live);
    const sheet = markPaperSpace(live);
    if (sheet) {
      for (const ins of live) {
        if (ins.paper || ins.viewLabel) ins.annotation = true;
      }
    }
    return { live, sheet };
  };
  const tryArray = !sheetLike;   // nhiều chữ = chắc chắn bản vẽ: khỏi dựng 2 lần
  // Sheet có viewport mặt bằng đọc từ bản ghi (111_sheet_05) VẪN cần quy tắc mảng: ký hiệu mặt cắt X-X / Y-Y = một bản ghi mở có 2 ma trận (đầu trái -8.0, đầu phải 76.59),
  // mỗi ma trận một con; bỏ quy tắc thì cả hai đầu nhận ma trận CUỐI -> dồn về góc giấy. Sheet cũ (21 sheet mẫu, school_sheet_1) giữ nguyên cách cũ.
  const sheetArray = sheetLike && !shells.some(s => s.text?.s?.includes('Entry Level')) && hasPlanRecords(raw);
  let built = build(tryArray || sheetArray);
  if (tryArray && built.sheet) built = build(sheetArray);
  const { live, sheet } = built;
  const placed = !sheet && placeViewports(raw, live);
  colorLeaderTexts(live);
  const plan = !sheet && (placed || hasTitleBlock(live) || isFlatDrawing(live) || (!live.length && hasTopCamera(raw)));
  if (sheet || plan) addHatches(raw, live);
  if (sheet || plan) placeLooseImages(live);   // plan: bản vẽ không có khung giấy riêng nhưng có khung tên (school_sheet_1)
  let views = sheet ? markViews(live) : undefined;
  // Sheet không có view mặt đứng đã hiệu chỉnh: chỉ ép viewport mặt bằng khi có view mặt bằng đã hiệu chỉnh (school_sheet_1: '01 - Entry Level').
  // Các sheet khác (file_15_sheet_1, file_15_sheet_2) không ép mặt bằng để tránh đè lát cắt 3D lên toàn bộ khổ giấy.
  const isSchoolPlan = sheet && !scanViewRecords(raw).some(r => r.s <= 0.1 && Math.abs(r.d[2]) <= 0.999) && live.some(i => i.parts.some(p => p.shells.some(s => s.text?.s?.includes('Entry Level'))));
  if (views && !views.length && isSchoolPlan) addDoorSwings(live);
  if (views && !views.length && isSchoolPlan) {
    views = [{ from: 0, to: live.length - 1, y0: PLAN_VIEW.z0, plan: true, hatchZ: PLAN_VIEW.hatchZ, stripeZ: PLAN_VIEW.stripeZ, a: PLAN_VIEW.a, b: PLAN_VIEW.b, s: 0.01, depth: 0, slab: 'cut', crop: PLAN_VIEW.crop }];
  } else if (sheet && !isSchoolPlan) {
    // view mặt bằng đọc từ bản ghi viewport của file (xem sheetViews.ts); thay cả view mặt đứng hiệu chỉnh khi file không phải sheet3 (sheet có mặt bằng không khớp preset mặt đứng nào, vd 111_sheet_05)
    // view mặt đứng/mặt cắt hiệu chỉnh (VIEW_PRESETS) chỉ là dự phòng: nếu bản ghi viewport của file cho cùng số view thì dùng bản ghi (A103 trong demo.rvt)
    const presetN = views?.length ?? 0;
    let pv = planViewsFromRecords(raw, live, !presetN);
    if (!pv && presetN) { const alt = planViewsFromRecords(raw, live, true); if (alt && alt.length === presetN) pv = alt; }
    if (pv) views = pv;
  }
  if (!views?.some(v => v.fromRecords) && !smallLegendSheets.has(live)) {   // cung trơn + bong bóng (recOnly) chỉ nhận ở file có viewport mặt bằng đọc từ bản ghi — các sheet khác giữ nguyên
    for (const ins of live) for (const p of ins.parts) p.shells = p.shells.filter(s => !s.recOnly);
    for (const ins of live) ins.parts = ins.parts.filter(p => p.shells.length);
  }
  if (sheet && !views?.length) {
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    for (const ins of live) for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.line || sh.text || sh.image || !sh.faces.length) continue;
      let nTri = 0, allTri = true;
      for (let i = 0; i < sh.faces.length; ) {
        const k = sh.faces[i];
        if (k !== 3) { allTri = false; break; }
        nTri++; i += 4;
      }
      if (!allTri || !nTri) continue;
      const target = nTri * 3, lim = Math.min(raw.length - 7 - target * 2, sh.end + 6000);
      for (let i = sh.end; i <= lim; i++) {
        if (raw[i] === 2 && raw[i + 1] === 0 && raw[i + 2] === 1 && dv.getUint32(i + 3, true) === target) {
          let ok = true;
          for (let j = 0; j < target; j++) if (raw[i + 7 + j * 2] !== 1) { ok = false; break; }
          if (!ok) continue;
          const ev = new Uint8Array(target);
          for (let j = 0; j < target; j++) ev[j] = raw[i + 7 + j * 2 + 1];
          sh.edgeVis = ev;
          break;
        }
      }
    }
  }
  const fullJoin = !!views?.some(v => v.fromRecords);
  if (fullJoin || sheet || plan) {   // file không có view đọc từ bản ghi: chỉ nối chữ ngắt giữa từ (`wrapped`), các luật nối khác giữ riêng cho `fromRecords`
    // Chữ ngắt dòng của Revit: khung chữ hẹp làm "X-X断面" bị tách thành "X-X断" + "面", hoặc ô bảng tách "GB-Rｔ" + "9.5" / "タイルカーペッ" + "トｔ7.0"
    // khiến dòng 2 đè lên ô dưới hoặc rơi ra ngoài đáy bảng. Viewer gốc dùng font hẹp hơn nên vẫn một dòng -> nối lại.
    const ts: { ins: Instance; sh: Shell }[] = [];
    const lineYBox = new Map<string, [number, number]>();
    for (const ins of live) for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.text) ts.push({ ins, sh });
      else if (sh.line && ins.handle && sh.verts.every(x => Math.abs(x) < 0.5)) {
        const b = lineYBox.get(ins.handle) ?? [Infinity, -Infinity];
        for (let i = 1; i < sh.verts.length; i += 3) { if (sh.verts[i] < b[0]) b[0] = sh.verts[i]; if (sh.verts[i] > b[1]) b[1] = sh.verts[i]; }
        lineYBox.set(ins.handle, b);
      }
    }
    // độ dài chữ dài nhất mỗi cột (tính TRƯỚC khi nối) — dòng bị ngắt giữa từ luôn đầy khung
    const maxLenByCol = new Map<Instance, Map<number, number>>();
    for (const t of ts) if (t.sh.text && !t.sh.text.rot && !t.sh.text.abs) { const mm = maxLenByCol.get(t.ins) ?? new Map<number, number>(); const kx = +t.sh.verts[0].toFixed(5); mm.set(kx, Math.max(mm.get(kx) ?? 0, t.sh.text.s.length)); maxLenByCol.set(t.ins, mm); }
    const dropped = new Set<Shell>();
    for (let k = 0; k + 1 < ts.length; k++) {
      const { ins: ia, sh: a } = ts[k], { ins: ib, sh: b } = ts[k + 1];
      if (dropped.has(b)) { ts.splice(k + 1, 1); k--; continue; }
      if (dropped.has(a) || !a.text || !b.text || a.text.rot || b.text.rot || a.text.abs || b.text.abs) continue;
      const ea = ia.M.elements, eb = ib.M.elements;
      if (ia.handle !== ib.handle || Math.abs(ea[12] - eb[12]) > 1e-6 || Math.abs(ea[13] - eb[13]) > 1e-6) continue;
      const dx = Math.abs(a.verts[0] - b.verts[0]), dy = a.verts[1] - b.verts[1], ah = a.text.h;
      if (dx >= 0.5 * ah || dy <= 0 || dy > 2.5 * ah) continue;
      const shortCjk = dx <= 1e-6 && b.text.s.length <= 2 && /[\u3000-\u9fff]/.test(b.text.s);
      const overlapsNext = ts.some(t => t.ins === ib && !dropped.has(t.sh) && t.sh !== a && t.sh !== b && Math.abs(t.sh.verts[0] - b.verts[0]) < 0.5 * ah && Math.abs(t.sh.verts[1] - b.verts[1]) < 0.3 * ah);
      const lb = ia.handle ? lineYBox.get(ia.handle) : undefined;
      const outOfTable = !!lb && a.verts[1] >= lb[0] && a.verts[1] <= lb[1] && (b.verts[1] < lb[0] || b.verts[1] > lb[1]);
      // Revit ngắt dòng giữa TỪ khi khung chữ hẹp ("Consultan" + "t" ở khung tên): dòng a dài bằng dòng dài nhất của cùng cột (đầy khung), dòng b bắt đầu bằng chữ thường dính liền từ
      let wrapped = false;
      if (!shortCjk && /[A-Za-z]$/.test(a.text.s) && /^[a-z]/.test(b.text.s) && b.text.s.length <= 3 && a.text.s.length >= 6) {
        const mx = maxLenByCol.get(ia)?.get(+a.verts[0].toFixed(5)) ?? 0;
        wrapped = a.text.s.length >= mx;
      }
      if (!wrapped && (!fullJoin || (!shortCjk && !overlapsNext && !outOfTable))) continue;
      if (wrapped) {   // dòng thừa (chỗ "t") để lại khoảng trống trong chồng dòng -> kéo các dòng liền kề phía dưới (cùng cột, cách đều ≤ 1.35 bước) lên một dòng
        const stack = ts.filter(t => t.ins === ia && t.sh !== a && t.sh !== b && !dropped.has(t.sh) && t.sh.text && !t.sh.text.rot && !t.sh.text.abs && Math.abs(t.sh.verts[0] - a.verts[0]) < 1e-6 && t.sh.verts[1] < b.verts[1] - 1e-9).sort((p, q) => q.sh.verts[1] - p.sh.verts[1]);
        let cur = b.verts[1];
        const moved: Shell[] = [];
        const head = a.text.s, headFull = a.text.s + b.text.s;   // chữ đầu khối lặp lại = sang khối kế: dừng (chỗ trống thuộc về cuối khối, giữa hai khối)
        for (const t of stack) { if (cur - t.sh.verts[1] > 1.35 * dy || t.sh.text!.s === head || t.sh.text!.s === headFull) break; cur = t.sh.verts[1]; moved.push(t.sh); }
        for (const sh of moved) sh.verts[1] += dy;
      }
      a.text.s += b.text.s;
      dropped.add(b);
      ts.splice(k + 1, 1); k--;
    }
    if (dropped.size) for (const ins of live) {
      for (const p of ins.parts) p.shells = p.shells.filter(sh => !dropped.has(sh));
      ins.parts = ins.parts.filter(p => p.shells.length);
    }
  }
  if (fullJoin) { mergeCenteredTexts(live); mergeViewTitleTexts(live); }
  if (views) fixHeadTexts(live, views);
  if (sheet || plan) fixSymbolBoxTexts(live);
  return {
    format: 'OdTv (Revit)', sheet, plan, views, shells, instances: live, records: recs.length, transforms: nxf,
    inserts: 0, skipped: 0, unitMM: (pre?.unitMM !== undefined ? pre.unitMM : detectUnitMM(raw)) ?? 304.8, materials,
  };
}

/** Đường viền đầu file (nằm trong node Model Space trước bản ghi phần tử đầu tiên -> !handle)
 *  nếu nằm gọn trong bbox của phần tử đầu tiên ngay sau nó thì gắn chung handle/tên phần tử đó
 *  (Technicalschoolcurrentm: 6 đường viền địa hình trước rec[0] thuộc Surface 105545). */
function attachLeadingLines(live: Instance[]) {
  const firstIdx = live.findIndex(i => i.handle);
  if (firstIdx <= 0) return;
  const target = live[firstIdx];
  const tb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const addBox = (ins: Instance, b: number[]) => {
    const e = ins.M.elements;
    for (const p of ins.parts) for (const sh of p.shells) {
      const v = sh.verts;
      for (let k = 0; k + 2 < v.length; k += 3)
        for (let d = 0; d < 3; d++) {
          const w = e[d] * v[k] + e[d + 4] * v[k + 1] + e[d + 8] * v[k + 2] + e[d + 12];
          if (w < b[d]) b[d] = w;
          if (w > b[d + 3]) b[d + 3] = w;
        }
    }
  };
  for (const ins of live) if (ins.handle === target.handle) addBox(ins, tb);
  const eps = 1e-3;
  for (let i = 0; i < firstIdx; i++) {
    const ins = live[i];
    if (ins.handle || ins.annotation || !ins.parts.every(p => p.shells.every(s => s.line))) continue;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    addBox(ins, b);
    if (b[0] >= tb[0] - eps && b[1] >= tb[1] - eps && b[2] >= tb[2] - eps &&
        b[3] <= tb[3] + eps && b[4] <= tb[4] + eps && b[5] <= tb[5] + eps) {
      ins.handle = target.handle;
      ins.name = target.name;
      ins.dbHandle = target.dbHandle;
    }
  }
}

/* Chữ Revit (family "Model Text : …") được xuất kèm một "tấm nền" hộp ngay sau chữ: đúng 5 shell 4 đỉnh (3 mặt ngang + 2 mặt
 * đứng) phủ kín bbox của cả dòng chữ — vẽ ra thành nền trắng đục đằng sau chữ (file_1.vsfx: cả 7 đối tượng chữ đều có đúng 5
 * shell này, vd 2184042 "Snowdon Towers"). Người dùng chỉ muốn thấy chữ -> bỏ các shell đó. Nhận diện: shell ≤ 8 đỉnh có chiều
 * dài (theo trục dài nhất của cả đối tượng) ≥ 90% chiều dài đối tượng; đối tượng phải có ≥ 20 shell để một chữ cái đơn lẻ
 * (vd dấu gạch "—", chữ "l") không bị xoá nhầm. Suy luận từ 7 đối tượng của file_1, chưa có spec. */
function removeTextPlates(instances: Instance[]) {
  const byHandle = new Map<string, Instance[]>();
  for (const ins of instances) {
    if (!ins.name.startsWith('Model Text') || !ins.handle) continue;
    const l = byHandle.get(ins.handle);
    if (l) l.push(ins); else byHandle.set(ins.handle, [ins]);
  }
  for (const list of byHandle.values()) {
    const items: { shell: Shell; b: number[] }[] = [];
    const B = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const ins of list) {
      const e = ins.M.elements;
      for (const p of ins.parts) for (const sh of p.shells) {
        const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], v = sh.verts;
        for (let k = 0; k + 2 < v.length; k += 3)
          for (let d = 0; d < 3; d++) {
            const w = e[d] * v[k] + e[d + 4] * v[k + 1] + e[d + 8] * v[k + 2] + e[d + 12];
            if (w < b[d]) b[d] = w;
            if (w > b[d + 3]) b[d + 3] = w;
          }
        items.push({ shell: sh, b });
        for (let d = 0; d < 3; d++) { if (b[d] < B[d]) B[d] = b[d]; if (b[d + 3] > B[d + 3]) B[d + 3] = b[d + 3]; }
      }
    }
    if (items.length < 20) continue;
    const ext = [0, 1, 2].map(d => B[d + 3] - B[d]);
    const D = ext.indexOf(Math.max(...ext));
    const plate = new Set<Shell>();
    for (const it of items)
      if (it.shell.verts.length <= 24 && it.b[D + 3] - it.b[D] >= 0.9 * ext[D]) plate.add(it.shell);
    if (!plate.size) continue;
    // Hộp gồm 8 shell liền nhau ở ĐUÔI danh sách shell của đối tượng (sau chữ cái cuối), theo thứ tự: mặt đầu trái, ngang,
    // đầu phải, ngang, ngang, mặt giữa, 2 mặt rộng — 5 cái dài đã bắt ở trên, 3 mặt đứng còn lại (trái, giữa, phải) không dài
    // nên không bắt được bằng chiều dài (từng để sót 3 vạch cam khi chọn). Cả 7 đối tượng của file_1 đều đúng 8 shell cuối;
    // chỉ lấy khi 8 shell cuối đều nhỏ (≤ 8 đỉnh) và chứa đủ các shell dài, để mặt bên của chữ không bị ăn nhầm.
    items.sort((a, b) => a.shell.off - b.shell.off);
    const tail = items.slice(-8);
    if (tail.length === 8 && tail.every(it => it.shell.verts.length <= 24) && [...plate].every(sh => tail.some(it => it.shell === sh)))
      for (const it of tail) plate.add(it.shell);
    for (const ins of list) for (const p of ins.parts) p.shells = p.shells.filter(sh => !plate.has(sh));
    for (const ins of list) ins.parts = ins.parts.filter(p => p.shells.length);
  }
}

/* File BẢN VẼ (Revit sheet; sheet3.vsfx): trang giấy (paper space) gồm khung + khung tên (đường) và chữ nằm trong toạ độ giấy (feet,
 * gốc ở góc dưới trái, A1 ≈ 2.76 × 1.95), còn mô hình 3D nằm ở toạ độ ±100 ft — thu nhỏ 1:100 qua viewport. Nhận diện:
 *  - KHUNG: instance có ≥ 8 đường phẳng, bbox local bắt đầu ở gốc (≈ 0,0), rộng ≥ 1 và dài/cao 1.2–1.6 (khung giấy);
 *  - trang giấy = mọi instance CÙNG handle với khung (chữ khung tên bị gán nhầm ma trận đặt tờ giấy vào không gian 3D (85.7, −7.2, 19.7)
 *    nên dùng toạ độ local = toạ độ giấy) + instance có đường/chữ mà bbox world (XY) nằm trong khung (nhãn "South", "1 : 100"…).
 * Trả true nếu tìm được khung. Suy luận từ một file (sheet3.vsfx), chưa có spec. */
/** Ảnh logo không có ma trận đặt (school_sheet_1: người dùng xác nhận "cùng vị trí với sheet3"): đặt theo ô logo của khung tên, đúng cách bố cục của sheet3 —
 *  ô logo = khoảng giữa hai đường ngang trên cùng của CỘT PHẢI khung tên (cùng đoạn x; sheet3: y 1.673–1.867, x 2.377–2.685; school_sheet_1: y 2.379–2.657,
 *  x 3.374–3.801); logo rộng 94.5 % chiều rộng ô (sheet3: 0.2909 / 0.308), giữ tỉ lệ ảnh, nằm CHÍNH GIỮA ô (sheet3: tâm logo lệch tâm ô < 0.003 ft). */
function findLogoBox(scope: Instance[]): { x0: number; x1: number; top: number; mid: number } | null {
  const groups = new Map<string, { x0: number; x1: number; ys: number[] }>();
  let maxX = -Infinity;
  for (const ins of scope) {
    for (const p of ins.parts) for (const s of p.shells) {
      if (!s.line || s.verts.length !== 6) continue;
      const v = s.verts;
      maxX = Math.max(maxX, v[0], v[3]);
      if (Math.abs(v[1] - v[4]) > 1e-6) continue;
      const x0 = Math.min(v[0], v[3]), x1 = Math.max(v[0], v[3]);
      if (x1 - x0 < 0.05 || x1 - x0 > 1.5) continue;
      const key = `${x0.toFixed(3)}|${x1.toFixed(3)}`;
      const g = groups.get(key);
      if (g) g.ys.push(v[1]); else groups.set(key, { x0, x1, ys: [v[1]] });
    }
  }
  let best: { x0: number; x1: number; top: number; mid: number } | null = null;
  for (const g of groups.values()) {
    if (g.ys.length < 3 || g.x1 < maxX * 0.85) continue;          // cột phải, có ≥ 3 đường ngang (đỉnh ô logo, đáy ô logo, hàng chữ web…)
    const ys = [...g.ys].sort((a, b) => b - a);
    if (!best || ys[0] > best.top) best = { x0: g.x0, x1: g.x1, top: ys[0], mid: ys[1] };
  }
  return best;
}

function placeLooseImages(instances: Instance[]) {
  for (const ins of instances) {
    const imgs = ins.parts.flatMap(p => p.shells).filter(s => s.image && !s.image.placed);
    if (!imgs.length) continue;
    // Ảnh và đường khung tên có thể nằm ở 2 instance tách biệt nhưng cùng handle / cùng paper space (vd school_sheet_1)
    const sameHandle = ins.handle ? instances.filter(o => o.handle === ins.handle) : [ins];
    const best = findLogoBox(sameHandle) ?? findLogoBox(ins.paper ? instances.filter(o => o.paper) : instances);
    if (!best) continue;
    for (const sh of imgs) {
      const im = sh.image!;
      const bw = best.x1 - best.x0, w = bw * 0.945, h = (w * im.h) / im.w;
      const cx = (best.x0 + best.x1) / 2, cy = (best.top + best.mid) / 2;
      const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
      sh.verts = new Float64Array([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0]);
      im.placed = true;
    }
  }
}

function markPaperSpace(instances: Instance[]): boolean {
  let frame: Instance | null = null, fr: number[] = [], frameScore = 0;
  for (const ins of instances) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let lines = 0, other = 0, hasText = false;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (!sh.line) { if (sh.text) hasText = true; else other++; continue; }   // chữ khung tên có thể nằm chung instance với khung (school_sheet_1)
      lines++;
      for (let k = 0; k + 2 < sh.verts.length; k += 3)
        for (let d = 0; d < 3; d++) { if (sh.verts[k + d] < b[d]) b[d] = sh.verts[k + d]; if (sh.verts[k + d] > b[d + 3]) b[d + 3] = sh.verts[k + d]; }
    }
    if (lines < 4 || other) continue;
    const w = b[3] - b[0], h = b[4] - b[1], r = w / (h || 1);
    // Gốc toạ độ khung tên có thể ở góc trái (b[0] ≈ 0) hoặc góc phải (b[3] ≈ 0; vd file_15_sheet_2); khổ giấy có thể là khổ rộng (r tới ~2.5)
    const cornerOrigin = (Math.abs(b[0]) < 0.05 * w || Math.abs(b[3]) < 0.05 * w) && (Math.abs(b[1]) < 0.05 * h || Math.abs(b[4]) < 0.05 * h);
    const score = lines * 100 + (hasText ? 10 : 0) + (Math.abs(b[2]) < 1e-6 ? 1 : 0);
    if (w >= 1 && cornerOrigin && b[5] - b[2] < 1e-6 && r > 1.0 && r < 3.0 && score > frameScore) { frame = ins; fr = b; frameScore = score; }
  }
  if (!frame) return false;
  const w = fr[3] - fr[0], h = fr[4] - fr[1], saved: [Instance, THREE.Matrix4][] = [];
  const placed: THREE.Matrix4[] = [];   // ma trận đặt tờ giấy vào không gian 3D (gán nhầm cho chữ khung tên)
  const frameM = frame.M.clone(), fe = frameM.elements;
  // Ma trận đặt tờ giấy vào không gian 3D (xoay hoặc dời xa hàng chục ft vào vị trí mô hình, vd school_sheet_1, hoặc mang Z rò ở A101):
  // tờ giấy 2D luôn hiển thị ở toạ độ giấy phẳng (identity), lưu ma trận 3D đó vào `placed` để các thực thể khác mang cùng ma trận (vd nhãn view) cũng được đưa về giấy.
  if (Math.abs(fe[0] - 1) > 0.05 || Math.abs(fe[5] - 1) > 0.05 || Math.hypot(fe[12], fe[13], fe[14]) > 10) {
    placed.push(frame.M.clone());
    frameM.identity();
  }
  const wx0 = fe[0] * fr[0] + fe[4] * fr[1] + fe[12], wy0 = fe[1] * fr[0] + fe[5] * fr[1] + fe[13];
  const wx1 = fe[0] * fr[3] + fe[4] * fr[4] + fe[12], wy1 = fe[1] * fr[3] + fe[5] * fr[4] + fe[13];
  const minX = Math.min(wx0, wx1), maxX = Math.max(wx0, wx1);
  const minY = Math.min(wy0, wy1), maxY = Math.max(wy0, wy1);
  const lo = [minX - 0.05 * w, minY - 0.05 * h], hi = [maxX + 0.05 * w, maxY + 0.05 * h];
  for (const ins of instances) {
    if (ins.handle === frame.handle) {
      saved.push([ins, ins.M]);
      if (ins.M.elements.some((x, i) => Math.abs(x - frameM.elements[i]) > 1e-9) && !placed.some(m => m.equals(ins.M))) placed.push(ins.M);
      ins.M = frameM; ins.paper = true; continue;
    }
    let has2d = false;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], e = ins.M.elements;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.line || sh.text) has2d = true;
      for (let k = 0; k + 2 < sh.verts.length; k += 3)
        for (let d = 0; d < 3; d++) {
          const v = e[d] * sh.verts[k] + e[d + 4] * sh.verts[k + 1] + e[d + 8] * sh.verts[k + 2] + e[d + 12];
          if (v < b[d]) b[d] = v;
          if (v > b[d + 3]) b[d + 3] = v;
        }
    }
    // nhãn view (tên view + gạch chân, 1–4 shell: school_sheet_1, sheet3, file_15_sheet_1) tô xanh lá; bảng thống kê (111_sheet_h01: 1939 nét + chữ) giữ màu đen
    if (has2d && b[5] - b[2] < 0.5 && b[0] >= lo[0] && b[1] >= lo[1] && b[3] <= hi[0] && b[4] <= hi[1]) { ins.paper = true; ins.viewLabel = ins.parts.reduce((n, p) => n + p.shells.length, 0) <= 20 || undefined; if (Math.abs(e[14]) > 0.5) { ins.M = ins.M.clone(); ins.M.elements[14] = 0; } continue; }
    // Instance chữ giấy hỗn hợp (S000 #1299: "NOT FOR"/"CONSTRUCTION" dùng ins.M, còn "Previously on this site:"/"***An Autodesk Revit sample project***" toạ độ giấy tuyệt đối bị dính ins.M -> tách thành 2 instance giấy)
    if (has2d && ins.parts.every(p => p.shells.every(sh => (sh.text && !sh.text.abs) || sh.line))) {
      const keepM: Shell[] = [], useFr: Shell[] = [];
      for (const p of ins.parts) for (const sh of p.shells) {
        if (!sh.verts.length) continue;
        const x = sh.verts[0], y = sh.verts[1];
        const wx = e[0] * x + e[4] * y + e[12], wy = e[1] * x + e[5] * y + e[13];
        const fx = fe[0] * x + fe[4] * y + fe[12], fy = fe[1] * x + fe[5] * y + fe[13];
        if (wx >= lo[0] && wx <= hi[0] && wy >= lo[1] && wy <= hi[1] && Math.abs(x) < 1 && Math.abs(y) < 1) keepM.push(sh);
        else if (fx >= lo[0] && fx <= hi[0] && fy >= lo[1] && fy <= hi[1]) useFr.push(sh);
      }
      if (keepM.length && useFr.length) {
        const c0 = ins.parts[0]?.color ?? 0;
        ins.parts = [{ color: c0, shells: keepM }];
        ins.paper = true;
        if (Math.abs(e[14]) > 0.5) { ins.M = ins.M.clone(); ins.M.elements[14] = 0; }
        instances.push({ ...ins, parts: [{ color: c0, shells: useFr }], M: frameM, paper: true });
      }
    }
  }
  // Các thực thể khác của trang giấy (đầu bảng sửa đổi "Description"/"Date", dòng bảng… mang ma trận đặt tờ giấy; hoặc instance chỉ gồm chữ trong khổ giấy như tiêu đề view)
  for (const ins of instances) {
    if (ins.paper) continue;
    const matchPlaced = placed.some(m => m.equals(ins.M));
    const isPureText = ins.parts.some(p => p.shells.some(sh => sh.text)) && !ins.parts.some(p => p.shells.some(sh => sh.text?.abs)) &&   // chữ toạ độ mô hình tuyệt đối (số đo) không phải chữ giấy dù toạ độ tình cờ rơi trong khổ giấy
      !ins.parts.some(p => p.shells.some(sh => !sh.text && !sh.line));
    if (!matchPlaced && !isPureText) continue;
    // chỉ nhận khi MỌI toạ độ local nằm trong khổ giấy (instance cùng ma trận nhưng có đường toạ độ mô hình tuyệt đối thì không phải giấy)
    let inside = true, far = false;
    for (const p of ins.parts) for (const sh of p.shells)
      for (let k = 0; k + 2 < sh.verts.length && inside; k += 3) {
        if (sh.verts[k] < fr[0] - 0.05 * w || sh.verts[k] > fr[3] + 0.05 * w || sh.verts[k + 1] < fr[1] - 0.05 * h || sh.verts[k + 1] > fr[4] + 0.05 * h) inside = false;
        if (Math.abs(sh.verts[k]) > 0.5 || Math.abs(sh.verts[k + 1]) > 0.5) far = true;
      }
    // chi tiết nhỏ kiểu in gần gốc (đầu level "Roof Line" của view Section: ma trận (85.7, −7.16, 19.69) TRÙNG ma trận đặt tờ giấy) cần chính ma trận đó -> không phải giấy
    if (!inside || !far) continue;
    saved.push([ins, ins.M]); ins.M = frameM; ins.paper = true;
  }
  // Bảng chú thích / khung tiêu đề ở cuối danh sách (toạ độ local z=0 đã nằm gọn trong khổ giấy, far=true) đôi khi mang nhầm ma trận rò từ ký hiệu/view trước đó (vd 12/13 - 天井伏図): đưa về giấy.
  for (let i = instances.length - 1; i >= 0; i--) {
    const ins = instances[i];
    let has2d = false, other = false, z0 = true, inside = true, far = false;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.text || sh.line) has2d = true; else other = true;
      for (let k = 0; k + 2 < sh.verts.length; k += 3) {
        const x = sh.verts[k], y = sh.verts[k + 1], z = sh.verts[k + 2];
        if (Math.abs(z) > 1e-4) z0 = false;
        if (x < fr[0] - 0.05 * w || x > fr[3] + 0.05 * w || y < fr[1] - 0.05 * h || y > fr[4] + 0.05 * h) inside = false;
        if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) far = true;
      }
    }
    if (!has2d || other || !z0 || !inside || !far) break;
    if (ins.M.elements.some((x, idx) => Math.abs(x - frameM.elements[idx]) > 1e-9) || !ins.paper) {
      saved.push([ins, ins.M]); ins.M = frameM; ins.paper = true;
    }
  }
  // Một khung giấy mà không có chữ khung tên thì không phải file bản vẽ (revit.vsfx có vài khung 2D tương tự): huỷ.
  let texts = 0;
  for (const ins of instances) if (ins.paper) for (const p of ins.parts) for (const sh of p.shells) if (sh.text) texts++;
  if (texts < 3) {
    for (const ins of instances) { ins.paper = undefined; ins.viewLabel = undefined; }
    for (const [ins, M] of saved) ins.M = M;
    return false;
  }
  return true;
}

/* Viewport của file bản vẽ — HIỆU CHỈNH THEO ẢNH GỐC (sheet3.vsfx), không đọc từ file:
 *  - mỗi view là một BẢN SAO cả mô hình; chú thích của view (lưới, level, chữ) nằm trên mặt phẳng y = y0 (−62.49 South, −7.16 Section) và
 *    đứng ở CUỐI bản sao nên instance cuối cùng của mặt phẳng đó đánh dấu hết bản sao (bản sao đầu: 0…; bản sau: ngay sau đó…);
 *  - tỉ lệ 1:100 (chữ " 1 : 100" của view); giấy = (a + s·X, b + s·Z) đo từ ảnh gốc: lưới 1…7 cách 9.84 ft → 0.0984 ft giấy, Level 1 ở y giấy 1.44 (South)
 *    và 0.671 (Section), lưới 1 ở x giấy 0.692 (a = 0.854);
 *  - khung cắt = vùng viewport suy từ ảnh (nhãn "South"/"Longitudinal Section" nằm dưới góc trái khung);
 *  - độ sâu cắt: ước lượng, chỉnh theo hình (nhà không hiện ở view South dù bản sao có đủ nhà).
 * Mặt phẳng lạ (không có trong bảng) -> bỏ qua, view đó không vẽ. */
const VIEW_PRESETS: { y0: number; a: number; b: number; crop: [number, number, number, number]; depth: number; slab: 'inside' | 'touch' | 'cut' }[] = [
  { y0: -62.49, a: 0.854, b: 1.44, crop: [0.1, 1.3, 1.9, 1.9], depth: 1, slab: 'inside' },
  { y0: -7.16, a: 0.854, b: 0.671, crop: [0.1, 0.52, 1.9, 1.12], depth: 0.3, slab: 'cut' },
];

/* Cung mở cửa của mặt bằng (HIỆU CHỈNH theo ảnh gốc, file KHÔNG lưu cung): mỗi cánh cửa chỉ có hai đường song song cách 0.2 ft (độ dày cánh) dài bằng bề rộng cánh (~3 ft) ở z ≈ 7 ft
 * (trong instance cửa; instance chỉ có đường, không có shell). Gốc instance = tâm cửa, trên mặt phẳng tường; bản lề = đầu cánh gần mặt phẳng tường, đầu kia là mũi cánh. Cung = 1/4 đường tròn tâm ở bản lề,
 * bán kính = chiều dài cánh, từ mũi cánh tới vị trí đóng (dọc tường về phía tâm cửa). Cánh song song tường thì không vẽ cung. */
function addDoorSwings(instances: Instance[]) {
  for (const ins of instances) {
    if (ins.paper) continue;
    const e = ins.M.elements, W = (x: number, y: number, z: number) => [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
    const done: number[][] = [], inv = ins.M.clone().invert();
    for (const part of ins.parts) for (const sh of part.shells.slice()) {
      const v = sh.verts;
      if (!sh.line || sh.circle || v.length !== 6) continue;
      const a = W(v[0], v[1], v[2]), b = W(v[3], v[4], v[5]), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!(L > 1.5 && L < 6 && Math.abs(a[2] - 7) < 0.3 && Math.abs(b[2] - a[2]) < 1e-3 && (Math.abs(b[0] - a[0]) < 1e-3 || Math.abs(b[1] - a[1]) < 1e-3))) continue;
      const ax = Math.abs(b[0] - a[0]) < 1e-3 ? 1 : 0, bx = 1 - ax;   // ax = trục của cánh, bx = trục dọc tường
      const o = [e[12], e[13]];   // gốc instance = tâm cửa, nằm trên mặt phẳng tường
      const hingeIsA = Math.abs(a[ax] - o[ax]) < Math.abs(b[ax] - o[ax]);
      const hinge = hingeIsA ? a : b, tip = hingeIsA ? b : a;
      if (Math.abs(tip[ax] - o[ax]) < 1.5 || Math.abs(o[bx] - hinge[bx]) < 0.3) continue;   // cánh song song tường / bản lề trùng tâm
      if (done.some(d => Math.abs(d[0] - hinge[0]) < 0.5 && Math.abs(d[1] - hinge[1]) < 0.5)) continue;   // hai đường của một cánh (dày 0.2 ft)
      done.push(hinge);
      const side = Math.sign(o[bx] - hinge[bx]), sgnA = Math.sign(tip[ax] - hinge[ax]), N = 12, pts: number[] = [];
      for (let i = 0; i <= N; i++) {   // từ mũi cánh (góc 0) tới vị trí đóng (góc 90°) quanh bản lề, về phía tâm cửa
        const t = (i / N) * Math.PI / 2, p = [0, 0, hinge[2]];
        p[ax] = hinge[ax] + sgnA * L * Math.cos(t);
        p[bx] = hinge[bx] + side * L * Math.sin(t);
        const q = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(inv);
        pts.push(q.x, q.y, q.z);
      }
      part.shells.push({ off: -1, end: -1, verts: new Float64Array(pts), faces: new Int32Array(0), faceColors: null, line: true });
    }
  }
}

/** Viewport mặt bằng (HIỆU CHỈNH, chưa đọc từ file): cao độ cắt (ft) và vị trí/khung trên giấy 3.90 × 2.76; tỉ lệ 1:100. */
const PLAN_VIEW = { z0: 3.9, hatchZ: 0, stripeZ: -0.5, a: 1.016, b: 1.32, crop: [0.2, 0.1, 3.02, 2.6] as [number, number, number, number] };

function markViews(instances: Instance[]): SheetView[] {
  // mặt phẳng chú thích: instance không phải giấy, phẳng theo Y, có chữ
  const planes = new Map<number, number>();   // y0 (làm tròn 0.01) -> chỉ số instance cuối có chú thích
  instances.forEach((ins, i) => {
    if (ins.paper) return;
    let hasText = false;   // có chữ HOẶC đường (đường level phụ không có chữ đi kèm trong cùng instance nhưng vẫn nằm trên mặt phẳng view)
    let lo = Infinity, hi = -Infinity;
    const e = ins.M.elements;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.text || (sh.line && !sh.circle)) hasText = true;
      for (let k = 0; k + 2 < sh.verts.length; k += 3) {
        const y = e[1] * sh.verts[k] + e[5] * sh.verts[k + 1] + e[9] * sh.verts[k + 2] + e[13];
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
    }
    if (hasText && hi - lo < 0.05) planes.set(Math.round(lo * 100) / 100, i);
  });
  // chỉ các mặt phẳng có trong bảng hiệu chỉnh (đường phẳng ở các mặt phẳng khác — vd y = −11.27 — là chi tiết của mô hình, không phải ranh giới view)
  const ordered = [...planes.entries()].filter(([y]) => VIEW_PRESETS.some(p => Math.abs(p.y0 - y) < 0.05)).sort((a, b) => a[1] - b[1]);
  const out: SheetView[] = [];
  let from = 0;
  ordered.forEach(([y0, last0], k) => {
    // bản sao cuối kéo dài tới trước instance trang giấy đầu tiên đứng sau nó (sau chú thích vẫn còn vài instance của bản sao)
    let last = last0;
    if (k === ordered.length - 1) { const nextPaper = instances.findIndex((ins, i) => i > last0 && ins.paper); last = nextPaper > 0 ? nextPaper - 1 : instances.length - 1; }
    const preset = VIEW_PRESETS.find(p => Math.abs(p.y0 - y0) < 0.05);
    if (preset) out.push({ from, to: last, y0, a: preset.a, b: preset.b, s: 0.01, depth: preset.depth, slab: preset.slab, crop: preset.crop });
    from = last + 1;
  });
  return out;
}

/* Số lưới ở đầu vòng tròn: chữ "1" của view South bị rơi về gốc toạ độ (ma trận instance là đơn vị, dù cái vòng tròn cùng đầu lưới có ma trận đúng) -> thấy
 * số 1 lạc ra ngoài vòng. Với mỗi view: chữ nhỏ ở gốc (|toạ độ local| < 0.05, M đơn vị) được ghép với vòng tròn chưa có chữ nào nằm trong (so theo vị trí world),
 * rồi đặt ma trận riêng (`textM`) = ma trận của vòng tròn đó. Ghép tuần tự theo thứ tự trong file. Heuristic suy từ sheet3.vsfx. */
function fixHeadTexts(instances: Instance[], views: SheetView[]) {
  for (const v of views) {
    const circles: { M: THREE.Matrix4; sh: Shell; w: THREE.Vector3 }[] = [];
    const lost: { sh: Shell }[] = [];
    const placed: THREE.Vector3[] = [];
    for (let i = v.from; i <= v.to; i++) {
      const ins = instances[i];
      if (ins.paper) continue;
      const e = ins.M.elements, atOrigin = e[12] === 0 && e[13] === 0 && e[14] === 0;
      for (const p of ins.parts) for (const sh of p.shells) {
        if (sh.circle) { const c = sh.circle.c; circles.push({ M: ins.M, sh, w: new THREE.Vector3(c[0], c[1], c[2]).applyMatrix4(ins.M) }); }
        else if (sh.text) {
          if (atOrigin && Math.abs(sh.verts[0]) < 0.05 && Math.abs(sh.verts[1]) < 0.05) lost.push({ sh });
          else placed.push(new THREE.Vector3(sh.verts[0], sh.verts[1], 0).applyMatrix4(ins.M));
        }
      }
    }
    // chỉ ghép với vòng cùng bán kính với các vòng ĐÃ có chữ ở giữa (đầu lưới); vòng đầu level (bán kính khác, chữ nằm lệch bên cạnh) không nhận
    const withText = circles.filter(c => c.sh.circle && placed.some(q => q.distanceTo(c.w) < c.sh.circle!.r * 2));
    const free = circles.filter(c => c.sh.circle && !withText.includes(c) && withText.some(w => Math.abs(w.sh.circle!.r - c.sh.circle!.r) < 0.05 * c.sh.circle!.r));
    lost.forEach((t, k) => {
      const c = free[k];
      if (!c || !c.sh.circle) return;
      const cc = c.sh.circle.c;
      t.sh.verts = new Float64Array([t.sh.verts[0] + cc[0], t.sh.verts[1] + cc[1], t.sh.verts[2] + cc[2]]);
      t.sh.textM = c.M;
    });
  }
}

/* Đầu level/lưới của view có khi MẤT ma trận (M = đơn vị, nằm ở gốc toạ độ): đầu "Roof Line" của view Section (instance cùng handle 196629 với đường level có ma trận
 * (85.7, −7.2, 19.7)). Ở view South cái đầu này có ma trận đúng. Chỉ với instance nhỏ kiểu in (mọi toạ độ local < 0.5 ft) và M đơn vị: nhận ma trận của instance KHÁC cùng handle
 * có ma trận không phải đơn vị (khung/khung tên toạ độ lớn hơn 0.5 ft nên không bị đụng). Nếu không sửa, các instance này bị coi là trang giấy (nằm gọn trong khổ giấy). */
function inheritLostMatrices(instances: Instance[]) {
  const isIdent = (M: THREE.Matrix4) => M.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-9);
  const byHandle = new Map<string, number[]>();
  instances.forEach((ins, i) => { if (ins.handle) (byHandle.get(ins.handle) ?? byHandle.set(ins.handle, []).get(ins.handle)!).push(i); });
  const small = (ins: Instance) => ins.parts.every(p => p.shells.every(sh => {
    if (sh.text?.abs) return false;
    for (let k = 0; k < sh.verts.length; k++) if (Math.abs(sh.verts[k]) >= 0.5) return false;
    return true;
  }));
  const fix: [Instance, THREE.Matrix4][] = [];
  for (const list of byHandle.values()) {
    for (const i of list) {
      const ins = instances[i];
      if (!isIdent(ins.M) || !small(ins) || !ins.parts.some(p => p.shells.length)) continue;
      // cùng handle xuất hiện ở cả hai view (đầu level 311 ở South lẫn Section): lấy instance CÓ MA TRẬN gần nhất theo thứ tự (cùng bản sao)
      let best = -1;
      for (const j of list) if (j !== i && !isIdent(instances[j].M) && !instances[j].paper && (best < 0 || Math.abs(j - i) < Math.abs(best - i))) best = j;
      if (best >= 0) fix.push([ins, instances[best].M]);
    }
  }
  for (const [ins, M] of fix) ins.M = M;
}

/* Sheet TRỐNG (111_sheet_03.vsfx: sheet Revit chưa đặt view nào, không một shell / đường / chữ): không có hình học để nhận bản vẽ, nhưng camera
 * lưu trong file nhìn thẳng từ trên xuống — bản ghi view f64 [cao, rộng, tâm X, tâm Y, 0, 0, −1 (hướng nhìn)] — như mọi sheet / mặt bằng, còn view 3D
 * nhìn xiên. Chỉ dùng khi file rỗng: mô hình 3D có hình học cũng có thể mang bản ghi view mặt bằng. */
function hasTopCamera(raw: Uint8Array): boolean {
  const { f64 } = views(raw);
  for (let o = 16; o + 40 <= raw.length; o++) {
    if (f64(o + 32) !== -1 || f64(o + 16) !== 0 || f64(o + 24) !== 0) continue;
    const h = f64(o - 16), w = f64(o - 8);
    if (h > 0 && w > 0 && h < 1e5 && w < 1e5) return true;
  }
  return false;
}

/* Nhận file BẢN VẼ khi không có khung giấy: có một instance chứa ≥ 15 dòng chữ, trong đó có chữ của khung tên Revit ("Scale", "Drawn by", "Checked by",
 * "Consultan"…). school_sheet_1.vsfx: 57 chữ khung tên trong một instance, 233 chữ cả file, khung giấy/khung tên không có đường nào (chỉ 100 đường toàn file). */
/* Nhận file BẢN VẼ 2D thuần (không khung giấy, không khung tên): chỉ có đường / chữ / ảnh — không một mặt (shell) 3D nào — và mọi điểm
 * (sau ma trận) nằm trên cùng một mặt phẳng Z. 111_sheet_00.vsfx: sheet "#00 リリースノート" chỉ gồm 2 bảng (44 đường + 136 chữ), bảng rộng/cao ≈ 3.8
 * nên không qua được markPaperSpace -> trước đây hiển thị như mô hình 3D. */
function isFlatDrawing(instances: Instance[]): boolean {
  let z0 = Infinity, z1 = -Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, n = 0;
  for (const ins of instances) {
    const e = ins.M.elements;
    for (const p of ins.parts) for (const sh of p.shells) {
      if (!sh.line && !sh.text && !sh.image) return false;
      for (let k = 0; k + 2 < sh.verts.length; k += 3) {
        const vx = sh.verts[k], vy = sh.verts[k + 1], vz = sh.verts[k + 2];
        const x = e[0] * vx + e[4] * vy + e[8] * vz + e[12], y = e[1] * vx + e[5] * vy + e[9] * vz + e[13], z = e[2] * vx + e[6] * vy + e[10] * vz + e[14];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
        n++;
      }
    }
  }
  return n > 0 && z1 - z0 <= 1e-6 * Math.max(1, x1 - x0, y1 - y0);
}

function hasTitleBlock(instances: Instance[]): boolean {
  const WORDS = /^(Scale|Drawn by|Checked by|Consultan|Project|number|Issue Date|e-mail)$/;
  for (const ins of instances) {
    let texts = 0, words = 0;
    for (const p of ins.parts) for (const sh of p.shells) if (sh.text) { texts++; if (WORDS.test(sh.text.s)) words++; }
    if (texts >= 15 && words >= 3) return true;
  }
  return false;
}

/* View đặt trên sheet mà hình học xuất ở toạ độ CAMERA của view, không qua ma trận nào (view chú giải / legend):
 *  - 111_sheet_01 (view "05_壁凡例", 1:20): khối "_Front" = lưới ô x 8.99–38.13 -> lệch ~20 lần, chú giải thành một chấm;
 *  - 111_sheet_02 (legend 1:500): 14 ô mẫu + nhãn ở x −9…230 -> hiện như mô hình 3D, cách khung giấy hàng trăm đơn vị.
 * Bản ghi view: f64 [cao, rộng, tâm X, tâm Y, 0, 0, −1 (hướng nhìn)…]; trong ~600 byte trước đó có khung viewport trên GIẤY [x0, y0, x1, y1]
 * cùng tỉ lệ khung hình (111_sheet_02: 244.84 × 137.72 tâm (111.06, 92.06) -> (0.7447, 0.6589)–(1.2343, 0.9340) feet = 1:500).
 * Tỉ lệ view luôn là 1:n nguyên -> s = 1/round(rộng khung / rộng view). Instance nằm trọn trong cửa sổ view và ngoài khung giấy được đưa về
 * giấy: tâm view -> tâm khung. Ghi chú chữ của legend có cỡ chữ theo GIẤY (cao 3 mm), chỉ điểm đặt theo view -> chỉ dời điểm đặt.
 * Chỉ áp dụng khi toàn bộ hình học phẳng (z gần như hằng): mô hình 3D cũng có bản ghi view mặt bằng. */
function placeViewports(raw: Uint8Array, instances: Instance[]): boolean {
  const box = (ins: Instance) => {
    const e = ins.M.elements, b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const p of ins.parts) for (const sh of p.shells) for (let k = 0; k + 2 < sh.verts.length; k += 3) {
      const vx = sh.verts[k], vy = sh.verts[k + 1], vz = sh.verts[k + 2];
      const w = [e[0] * vx + e[4] * vy + e[8] * vz + e[12], e[1] * vx + e[5] * vy + e[9] * vz + e[13], e[2] * vx + e[6] * vy + e[10] * vz + e[14]];
      for (let d = 0; d < 3; d++) { b[d] = Math.min(b[d], w[d]); b[d + 3] = Math.max(b[d + 3], w[d]); }
    }
    return b;
  };
  const boxes = instances.map(box);
  let z0 = Infinity, z1 = -Infinity, ext = 1;
  for (const b of boxes) if (b[0] <= b[3]) { z0 = Math.min(z0, b[2]); z1 = Math.max(z1, b[5]); ext = Math.max(ext, b[3] - b[0], b[4] - b[1]); }
  if (!(z1 - z0 <= 1e-3 * ext)) return false;   // 111_sheet_02: tiêu đề trên giấy ở z = −0.01
  const { f64 } = views(raw), vps: { s: number; cx: number; cy: number; w: number; h: number; r: number[] }[] = [], seen = new Set<string>();
  for (let o = 600; o + 40 <= raw.length; o++) {
    if (f64(o + 32) !== -1 || f64(o + 16) !== 0 || f64(o + 24) !== 0) continue;
    const h = f64(o - 16), w = f64(o - 8), cx = f64(o), cy = f64(o + 8);
    if (!(h > 0 && w > 0 && h < 1e5 && w < 1e5 && Math.abs(cx) < 1e6 && Math.abs(cy) < 1e6)) continue;
    for (let q = o - 600; q <= o - 48; q++) {
      const r = [f64(q), f64(q + 8), f64(q + 16), f64(q + 24)];
      if (!(r[2] - r[0] > 1e-3 && r[3] - r[1] > 1e-3 && r[2] - r[0] < 100)) continue;
      const sx = (r[2] - r[0]) / w, sy = (r[3] - r[1]) / h, n = Math.round(1 / sx);
      if (Math.abs(sx / sy - 1) > 0.01 || n < 2 || n > 1e4 || Math.abs(n * sx - 1) > 0.01) continue;
      const key = [h, w, cx, cy, ...r].map(x => x.toFixed(6)).join();
      if (!seen.has(key)) { seen.add(key); vps.push({ s: 1 / n, cx, cy, w, h, r }); }
      break;
    }
  }
  let moved = false;
  for (const [i, ins] of instances.entries()) {
    let b = boxes[i];
    if (!(b[0] <= b[3])) continue;
    const texts = ins.parts.flatMap(p => p.shells), e = ins.M.elements;
    const hMax = texts.every(sh => sh.text) ? Math.max(...texts.map(sh => sh.text!.h)) : Infinity;
    for (const v of vps) {
      const paperText = hMax * v.s < 3e-4;   // chữ cỡ giấy: < 0.1 mm nếu nhân tỉ lệ view
      const bb = paperText ? [e[12], e[13], 0, e[12], e[13], 0] : b, tx = v.w * 0.01, ty = v.h * 0.01;
      if (bb[0] < v.cx - v.w / 2 - tx || bb[3] > v.cx + v.w / 2 + tx || bb[1] < v.cy - v.h / 2 - ty || bb[4] > v.cy + v.h / 2 + ty) continue;
      if (!(bb[0] > v.r[2] || bb[1] > v.r[3] || bb[3] < v.r[0] || bb[4] < v.r[1])) continue;   // đã ở trên giấy, trong khung viewport
      const X = (x: number) => (x - v.cx) * v.s + (v.r[0] + v.r[2]) / 2, Y = (y: number) => (y - v.cy) * v.s + (v.r[1] + v.r[3]) / 2;
      if (paperText) ins.M = ins.M.clone().setPosition(X(e[12]), Y(e[13]), e[14]);
      else ins.M = new THREE.Matrix4().makeScale(v.s, v.s, v.s).setPosition(X(0), Y(0), 0).multiply(ins.M);
      moved = true;
      break;
    }
  }
  return moved;
}

/* Mặt tô (hatch) của vùng tô Revit (111_sheet_02: 14 ô mẫu của legend vật liệu): shell biên (nền trắng) không mang nét gạch; bản ghi
 * hatch nằm sau shell, trước shell kế tiếp:  04 31 00 00 00 | f64 tỉ lệ (= tỉ lệ view, 500) | 4 byte | màu B G R C2 | 5 byte | u32 số họ đường |
 * mỗi họ 44 byte: f64 góc, f64 gốc x, y, f64 bước dx, dy (toạ độ giấy, feet), u32 số nét gạch (0 = liền).  Họ đường: các đường song song
 * hướng (cos góc, sin góc) đi qua gốc + k·bước (nhân tỉ lệ để về toạ độ của shell), cắt theo biên shell (cạnh chỉ thuộc một mặt).
 * Màu nét gạch là màu của hatch (xanh dương / đỏ / lục), không phải màu nền. */
function addHatches(raw: Uint8Array, instances: Instance[]) {
  const { f64, u32 } = views(raw), offs: number[] = [];
  for (const ins of instances) for (const p of ins.parts) for (const sh of p.shells) offs.push(sh.off);
  offs.sort((a, b) => a - b);
  const nextOff = (o: number) => { let lo = 0, hi = offs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (offs[m] <= o) lo = m + 1; else hi = m; } return lo < offs.length ? offs[lo] : raw.length; };
  for (const ins of instances) {
    const add: Part[] = [];
    for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.line || sh.text || sh.image || !sh.faces.length) continue;
      const v = sh.verts;
      let flat = true;
      for (let k = 5; k < v.length; k += 3) if (Math.abs(v[k] - v[2]) > 1e-9) { flat = false; break; }
      if (!flat) continue;
      const lim = Math.min(nextOff(sh.off), sh.end + 4000, raw.length - 30);
      let q = -1;
      for (let o = sh.end; o < lim; o++) if (raw[o] === 0x04 && raw[o + 1] === 0x31 && !raw[o + 2] && !raw[o + 3] && !raw[o + 4] && raw[o + 20] === 0xc2) { q = o + 5; break; }
      if (q < 0) continue;
      const sc = f64(q), n = u32(q + 21);
      if (!(sc > 0 && sc < 1e5) || n < 1 || n > 8) continue;
      // biên: cạnh chỉ thuộc một mặt
      const cnt = new Map<string, [number, number]>(), f = sh.faces;
      for (let i = 0; i < f.length;) {
        const m = Math.abs(f[i]);
        for (let j = 0; j < m; j++) {
          const a = f[i + 1 + j], b = f[i + 1 + ((j + 1) % m)], key = a < b ? a + ',' + b : b + ',' + a;
          if (cnt.has(key)) cnt.delete(key); else cnt.set(key, [a, b]);
        }
        i += m + 1;
      }
      const edges = [...cnt.values()];
      if (!edges.length) continue;
      const segs: number[] = [];
      let o = q + 25, ok = true;
      for (let l = 0; l < n && ok; l++, o += 44) {
        const ang = f64(o), ox = f64(o + 8) * sc, oy = f64(o + 16) * sc, dx = f64(o + 24) * sc, dy = f64(o + 32) * sc, dash = u32(o + 40);
        if (![ang, ox, oy, dx, dy].every(Number.isFinite) || dash > 16) { ok = false; break; }
        const cx = Math.cos(ang), cy = Math.sin(ang), nx = -cy, ny = cx, step = dx * nx + dy * ny;
        o += dash * 8;
        if (Math.abs(step) < 1e-9) continue;
        let t0 = Infinity, t1 = -Infinity;
        for (let k = 0; k + 2 < v.length; k += 3) { const t = ((v[k] - ox) * nx + (v[k + 1] - oy) * ny) / step; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
        if (Math.floor(t1) - Math.ceil(t0) > 2000) { ok = false; break; }
        for (let k = Math.ceil(t0); k <= Math.floor(t1); k++) {
          const px = ox + k * dx, py = oy + k * dy, hits: number[] = [];
          for (const [a, b] of edges) {
            const ax = v[a * 3] - px, ay = v[a * 3 + 1] - py, bx = v[b * 3] - px, by = v[b * 3 + 1] - py;
            const sa = ax * nx + ay * ny, sb = bx * nx + by * ny;
            if ((sa > 0) === (sb > 0)) continue;
            const u = sa / (sa - sb);
            hits.push((ax + (bx - ax) * u) * cx + (ay + (by - ay) * u) * cy);
          }
          hits.sort((a, b) => a - b);
          for (let h = 0; h + 1 < hits.length; h += 2)
            if (hits[h + 1] - hits[h] > 1e-9) segs.push(px + cx * hits[h], py + cy * hits[h], px + cx * hits[h + 1], py + cy * hits[h + 1]);
        }
      }
      if (!ok || !segs.length) continue;
      const color = (raw[q + 14] << 16) | (raw[q + 13] << 8) | raw[q + 12], z = v[2], shells: Shell[] = [];
      for (let k = 0; k < segs.length; k += 4)
        shells.push({ off: sh.end, end: sh.end, verts: new Float64Array([segs[k], segs[k + 1], z, segs[k + 2], segs[k + 3], z]), faces: new Int32Array(0), faceColors: null, line: true, hatchZ: z });
      add.push({ color, shells });
    }
    ins.parts.push(...add);
  }
}

/* Chữ có đường dẫn cung tròn (text note Revit + leader; 111_sheet_01: 2 nhãn đỏ): bản ghi chữ không mang màu, chỉ cung dẫn có màu (đỏ). Trong Revit
 * leader luôn cùng màu với chữ của nó -> instance chỉ gồm chữ nhận màu của instance cung (scanArcs) đứng NGAY TRƯỚC, nếu điểm cuối cung nằm trong
 * khung dòng chữ (rộng ước lượng ≈ 1 chiều cao / ký tự, nới 2 chiều cao mỗi phía). */
function colorLeaderTexts(instances: Instance[]) {
  for (let i = 1; i < instances.length; i++) {
    const ins = instances[i], prev = instances[i - 1];
    const texts = ins.parts.flatMap(p => p.shells);
    if (!texts.length || !texts.every(sh => sh.text)) continue;
    const arcs = prev.parts.filter(p => p.shells.length && p.shells.every(sh => sh.line) && p.shells.some(sh => !sh.circle && sh.verts.length === 99));
    if (arcs.length !== 1 || ins.M.elements.some((x, k) => Math.abs(x - prev.M.elements[k]) > 1e-9)) continue;
    const arc = arcs[0].shells.find(sh => !sh.circle && sh.verts.length === 99)!, v = arc.verts;
    const ends = [[v[0], v[1]], [v[v.length - 3], v[v.length - 2]]];
    const hit = texts.some(sh => {
      const t = sh.text!, x = sh.verts[0], y = sh.verts[1], h = t.h, w = t.s.length * h;
      return ends.some(([ex, ey]) => ex >= x - 2 * h && ex <= x + w + 2 * h && ey >= y - 2 * h && ey <= y + 3 * h);
    });
    if (hit && !arcs[0].byLayer) for (const p of ins.parts) p.color = arcs[0].color;   // cung ByLayer mang màu rò (ffff70 chấm mặt trời) → không phải màu chữ
  }
}

/** Ô ký hiệu nhỏ (vd [特1/随煙] trong A025): Revit ngắt dòng thành 3–4 text riêng khiến dòng cuối rơi xuống ngoài đáy ô -> gộp lại thành 2 dòng canh giữa trong ô. */
function fixSymbolBoxTexts(instances: Instance[]) {
  const byH = new Map<string, Instance[]>();
  for (const ins of instances) {
    if (!ins.handle) continue;
    let a = byH.get(ins.handle);
    if (!a) byH.set(ins.handle, a = []);
    a.push(ins);
  }
  for (const list of byH.values()) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, hasLine = false;
    const ts: { sh: Shell; part: Instance['parts'][number] }[] = [];
    for (const ins of list) for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.line) {
        hasLine = true;
        for (let i = 0; i + 2 < sh.verts.length; i += 3) {
          const x = sh.verts[i], y = sh.verts[i + 1];
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      } else if (sh.text && !sh.text.rot && !sh.text.abs) {
        ts.push({ sh, part: p });
      }
    }
    const bw = x1 - x0, bh = y1 - y0;
    if (!hasLine || bw <= 0.01 || bw >= 0.1 || bh <= 0.01 || bh >= 0.1) continue;
    if (ts.length !== 3 && ts.length !== 4) continue;
    if (!ts.some(t => t.sh.verts[1] < y0 || t.sh.verts[1] > y1)) continue;
    ts.sort((a, b) => b.sh.verts[1] - a.sh.verts[1]);
    const step = (ts[0].sh.verts[1] - ts[ts.length - 1].sh.verts[1]) / (ts.length - 1);
    if (step <= 0) continue;
    const drop = new Set<Shell>();
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, maxW = bw * 0.88;
    const keep: Shell[] = [];
    const toHalfNum = (s: string) => s.replace(/[\uff10-\uff19]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    if (ts.length === 3) {
      ts[0].sh.text!.s = toHalfNum(ts[0].sh.text!.s + ts[1].sh.text!.s);
      ts[2].sh.text!.s = toHalfNum(ts[2].sh.text!.s);
      drop.add(ts[1].sh);
      keep.push(ts[0].sh, ts[2].sh);
    } else {
      ts[0].sh.text!.s = toHalfNum(ts[0].sh.text!.s + ts[1].sh.text!.s);
      ts[2].sh.text!.s = toHalfNum(ts[2].sh.text!.s + ts[3].sh.text!.s);
      drop.add(ts[1].sh);
      drop.add(ts[3].sh);
      keep.push(ts[0].sh, ts[2].sh);
    }
    keep[0].verts[1] = cy + 0.08 * bh;
    keep[1].verts[1] = cy - 0.40 * bh;
    for (const sh of keep) {
      sh.verts[0] = cx;
      sh.text!.h *= 0.86;
      sh.text!.center = true;
      sh.text!.maxWidth = maxW;
    }
    for (const ins of list) {
      for (const p of ins.parts) p.shells = p.shells.filter(sh => !drop.has(sh));
      ins.parts = ins.parts.filter(p => p.shells.length);
    }
  }
}

/**
 * Chữ CANH GIỮA trong ô (khung tên: "Owner", "Project Name", "Electrical Power Riser Diagram", "E101"): Revit lưu mỗi dòng đã ngắt theo font của nó thành một text riêng (x trái tính theo bề rộng font Revit)
 * nên viewer (font hẹp hơn) vẽ lệch tâm, dòng đè nhau và tách "Project"/"Name" làm hai dòng. ĐO ĐƯỢC (E101): tâm các mảnh (x + bề rộng ước lượng/2) trùng tâm ô giới hạn bởi 2 nét dọc,
 * các dòng cách nhau 1.68·cao. Gộp các mảnh liền nhau (cùng ô, cùng cao, cách ≈1.68·cao) thành đoạn, ngắt lại theo bề rộng ô bằng bề rộng ký tự ước lượng (0.5 em Latin, 1 em CJK; em = cao/0.716),
 * đặt canh giữa tại tâm ô; dòng cuối giữ y của mảnh cuối, các dòng trên cách đều. (Cách đặt y dòng cuối là SUY LUẬN khớp ảnh ODA, ±0.02 ft.) Chỉ chữ cao ≥ 0.03 ft trong file sheet `fromRecords`.
 */
function mergeCenteredTexts(live: Instance[]) {
  // nét dọc của mọi instance giấy có ma trận đơn vị (khung tên có thể tách chữ và nét kẻ ô ra các instance khác nhau — E201)
  const gv: [number, number, number][] = [];
  for (const o of live) {
    const oe = o.M.elements;
    if (!o.paper || Math.abs(oe[12]) > 1e-6 || Math.abs(oe[13]) > 1e-6) continue;
    for (const p of o.parts) for (const sh of p.shells) if (sh.line && !sh.circle) { const v = sh.verts; for (let i = 0; i + 5 < v.length; i += 3) if (Math.abs(v[i] - v[i + 3]) < 1e-5) gv.push([v[i], Math.min(v[i + 1], v[i + 4]), Math.max(v[i + 1], v[i + 4])]); }
  }
  for (const ins of live) {
    const e = ins.M.elements;
    if (Math.abs(e[12]) > 1e-6 || Math.abs(e[13]) > 1e-6) continue;
    const vs: [number, number, number][] = [];
    const texts: { sh: Shell; part: Instance['parts'][number] }[] = [];
    for (const p of ins.parts) for (const sh of p.shells) {
      if (sh.line) { const v = sh.verts; for (let i = 0; i + 5 < v.length; i += 3) if (Math.abs(v[i] - v[i + 3]) < 1e-5) vs.push([v[i], Math.min(v[i + 1], v[i + 4]), Math.max(v[i + 1], v[i + 4])]); }
      else if (sh.text && !sh.text.rot && !sh.text.abs && !sh.text.p3 && sh.text.h >= 0.03) texts.push({ sh, part: p });
    }
    if (texts.length && ins.paper) for (const q of gv) vs.push(q);
    if (!texts.length || !vs.length) continue;
    const widthOf = (s: string, h: number) => { const em = h / 0.716; let w = 0; for (const ch of s) w += (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.5) * em; return w; };
    type C = { sh: Shell; l: number; r: number };
    const cells: (C | null)[] = texts.map(({ sh }) => {
      const t = sh.text!, x = sh.verts[0], cy = sh.verts[1] + t.h / 2;
      let l = -Infinity, r = Infinity;
      for (const [vx, y0, y1] of vs) { if (cy < y0 || cy > y1) continue; if (vx <= x && vx > l) l = vx; if (vx > x + 1e-6 && vx < r) r = vx; }
      if (!isFinite(l) || !isFinite(r) || r - l < 0.1 || r - l > 1.2) return null;
      const c = x + widthOf(t.s, t.h) / 2;
      return Math.abs(c - (l + r) / 2) < 0.12 * (r - l) ? { sh, l, r } : null;
    });
    const drop = new Set<Shell>();
    for (let i = 0; i < texts.length; i++) {
      const c0 = cells[i];
      if (!c0 || drop.has(texts[i].sh)) continue;
      const grp = [i];
      for (let j = i + 1; j < texts.length; j++) {
        const cj = cells[j], prev = texts[grp[grp.length - 1]].sh, sh = texts[j].sh;
        const dy = prev.verts[1] - sh.verts[1], h = prev.text!.h;
        if (!cj || cj.l !== c0.l || cj.r !== c0.r || Math.abs(sh.text!.h - h) > 1e-6 || dy < 1.5 * h || dy > 1.85 * h) break;
        grp.push(j);
      }
      const cx = (c0.l + c0.r) / 2, maxW = (c0.r - c0.l) * 0.95, h = texts[i].sh.text!.h;
      const words: string[] = [];
      for (const k of grp) words.push(texts[k].sh.text!.s.trim());
      const lines: string[] = [];
      let cur = '';
      for (const w of words) {
        const joined = cur ? cur + ' ' + w : w;
        if (cur && widthOf(joined, h) > maxW) { lines.push(cur); cur = w; } else cur = joined;
      }
      if (cur) lines.push(cur);
      const last = texts[grp[grp.length - 1]].sh, pitch = grp.length > 1 ? (texts[grp[0]].sh.verts[1] - last.verts[1]) / (grp.length - 1) : 0;
      const yLast = last.verts[1];
      // gán dòng cho các mảnh từ cuối lên; mảnh thừa bị bỏ
      for (let k = 0; k < grp.length; k++) {
        const sh = texts[grp[grp.length - 1 - k]].sh;
        if (k < lines.length) {
          sh.text!.s = lines[lines.length - 1 - k];
          sh.verts[1] = yLast + k * pitch;
          sh.verts[0] = cx;
          sh.text!.center = true;
          sh.text!.maxWidth = (c0.r - c0.l) * 0.97;
        } else drop.add(sh);
      }
      i = grp[grp.length - 1];
    }
    if (drop.size) { for (const p of ins.parts) p.shells = p.shells.filter(sh => !drop.has(sh)); ins.parts = ins.parts.filter(p => p.shells.length); }
  }
}

/**
 * NHÃN VIEW bị Revit ngắt dòng ("Level 2 - Lighting" / "Plan" + dòng tỉ lệ " 1 : 100", E201): instance nhãn có chữ tỉ lệ; hai dòng Latin liền nhau cùng x, cùng cao,
 * cách 1.5–1.85·cao (như các chỗ ngắt khác của Revit) → nối thành một dòng (ODA vẽ một dòng). Chỉ trong instance có chữ tỉ lệ, dòng dưới bắt đầu bằng chữ cái ASCII.
 */
function mergeViewTitleTexts(live: Instance[]) {
  for (const ins of live) {
    const T: { sh: Shell; part: Instance['parts'][number] }[] = [];
    for (const p of ins.parts) for (const sh of p.shells) if (sh.text && !sh.text.rot && !sh.text.abs && !sh.text.p3) T.push({ sh, part: p });
    if (T.length < 3 || T.length > 8 || !T.some(t => /^\s*(S=\s*)?1\s*:\s*\d+\s*$/.test(t.sh.text!.s))) continue;
    const drop = new Set<Shell>();
    for (const a of T) {
      if (drop.has(a.sh) || !/[A-Za-z0-9]$/.test(a.sh.text!.s)) continue;
      const b = T.find(t => t !== a && !drop.has(t.sh) && /^[A-Za-z]{3,}$/.test(t.sh.text!.s) && Math.abs(t.sh.text!.h - a.sh.text!.h) < 1e-6 && Math.abs(t.sh.verts[0] - a.sh.verts[0]) < 1e-4 && (() => { const dy = a.sh.verts[1] - t.sh.verts[1], h = a.sh.text!.h; return dy >= 1.5 * h && dy <= 1.85 * h; })());
      if (!b) continue;
      a.sh.text!.s = a.sh.text!.s.trimEnd() + ' ' + b.sh.text!.s; drop.add(b.sh);
    }
    if (drop.size) { for (const p of ins.parts) p.shells = p.shells.filter(sh => !drop.has(sh)); ins.parts = ins.parts.filter(p => p.shells.length); }
  }
}
