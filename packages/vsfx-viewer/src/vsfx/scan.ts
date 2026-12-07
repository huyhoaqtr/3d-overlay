/* Các bộ quét dùng chung cho mọi biến thể .vsfx (mọi số đều little-endian).
 * Không có spec công khai; quy tắc suy ra bằng reverse-engineering trên file mẫu. */
import * as THREE from 'three';
import type { Shell } from './types';

export interface RawViews {
  dv: DataView;
  f64: (o: number) => number;
  u32: (o: number) => number;
  i32: (o: number) => number;
}

export const views = (raw: Uint8Array): RawViews => {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  return {
    dv,
    f64: o => dv.getFloat64(o, true),
    u32: o => dv.getUint32(o, true),
    i32: o => dv.getInt32(o, true),
  };
};

/* Shell (lưới):  08 00 00 00 00 0C 00 [cờ] [cờ2] 00 | u32 cnt | cnt × (x,y,z float64)
 *   cờ2 = 01 khi shell có thêm dữ liệu theo đỉnh (normal/UV; vd tấm kính trong file Revit).
 * Face list:  u32 0xFFFFFFFF, u32 N, N × i32  -> (n, i0..in-1)... ; n âm = lỗ của face trước
 *        hoặc u32 n (cố định, vd 4), u32 T    -> T/(n+1) face, mỗi face n index (không có count)
 * Màu theo từng mặt (file Revit, vd mặt đất): 01 00 00 03 00 01 00 01 00 01 [u32 n] + n × (01 B G R C2)
 *
 * Biến thể header có thuộc tính riêng của shell (gặp ở school.vsfx — 3 618 shell, gồm mặt bậc thang; 3 file mẫu
 * cũ không có):  08 00 00 02 10 00 [u32 handle vật liệu] 00×4 01 00 [B G R] C2 00 | 0C 00 [cờ] [cờ2] 00 | u32 cnt …
 * Phần từ 0C trở đi giống hệt dạng thường. */
export function scanShells(raw: Uint8Array): Shell[] {
  return scanShellsRange(raw, 0, raw.length).shells;
}

/** Quét shell có điểm bắt đầu trong [lo, hi) (bản ghi được phép kéo dài quá hi, tới hết `raw`). `next` = vị trí quét tiếp theo
 *  (≥ hi; nhảy qua bản ghi cuối nếu nó vượt hi) — dùng cho đọc luồng theo cửa sổ (streamNwd.ts). */
export function scanShellsRange(raw: Uint8Array, lo: number, hi: number): { shells: Shell[]; next: number } {
  const L = raw.length, { f64, u32, i32 } = views(raw);
  const shells: Shell[] = [];
  let o = lo;
  for (; o < hi && o + 22 <= L; o++) {
    if (raw[o] !== 8 || raw[o + 1] || raw[o + 2]) continue;
    // h = vị trí byte 0C của header
    let h: number, color: number | undefined, mat: number | undefined;
    if (!raw[o + 3] && !raw[o + 4]) h = o + 5;
    else if (raw[o + 3] === 2 && raw[o + 4] === 0x10 && !raw[o + 5] && o + 34 <= L &&
      !raw[o + 10] && !raw[o + 11] && !raw[o + 12] && !raw[o + 13] &&
      raw[o + 14] === 1 && !raw[o + 15] && raw[o + 19] === 0xc2 && !raw[o + 20]) {
      h = o + 21;
      color = (raw[o + 18] << 16) | (raw[o + 17] << 8) | raw[o + 16];
      mat = u32(o + 6);
    } else continue;
    if (raw[h] !== 0x0c || raw[h + 1] || raw[h + 3] > 1 || raw[h + 4]) continue;
    const cnt = u32(h + 5), s = h + 9;
    if (cnt < 1 || cnt > 500000 || s + cnt * 24 + 8 > L) continue;
    const v = new Float64Array(cnt * 3);
    let ok = true;
    for (let i = 0; i < cnt * 3; i++) {
      const x = f64(s + i * 8);
      if (!Number.isFinite(x) || Math.abs(x) > 1e7) { ok = false; break; }
      v[i] = x;
    }
    if (!ok) continue;
    const e = s + cnt * 24, a = u32(e), T = u32(e + 4);
    let faces: Int32Array, end: number;
    if (a === 0xFFFFFFFF) {
      if (T < 4 || e + 8 + T * 4 > L) continue;
      faces = new Int32Array(T);
      let p = 0;
      for (let i = 0; i < T; i++) faces[i] = i32(e + 8 + i * 4);
      while (p < T) {
        const n = Math.abs(faces[p]);
        if (n < 3 || p + 1 + n > T) { ok = false; break; }
        for (let k = 1; k <= n; k++) if (faces[p + k] < 0 || faces[p + k] >= cnt) ok = false;
        p += 1 + n;
      }
      if (!ok || p !== T) continue;
      end = e + 8 + T * 4;
    } else if (a >= 3 && a <= 64 && T > 0 && T % (a + 1) === 0) {
      const nf = T / (a + 1);
      if (e + 8 + nf * a * 4 > L) continue;
      faces = new Int32Array(T);
      let q = 0;
      for (let f = 0; f < nf && ok; f++) {
        faces[q++] = a;
        for (let k = 0; k < a; k++) {
          const idx = u32(e + 8 + (f * a + k) * 4);
          if (idx >= cnt) { ok = false; break; }
          faces[q++] = idx;
        }
      }
      if (!ok) continue;
      end = e + 8 + nf * a * 4;
    } else continue;

    let faceColors: Int32Array | null = null;
    if (end + 14 <= L && raw[end] === 1 && raw[end + 3] === 3 && raw[end + 5] >= 1 && raw[end + 5] <= 4 &&   // byte +5: 1 ở revit.vsfx, 2 ở school.vsfx (chưa rõ nghĩa; từng chặn mất màu mặt đất)
      raw[end + 7] === 1 && raw[end + 9] === 1) {
      const n = u32(end + 10), q = end + 14;
      if (n > 0 && n < 1e6 && q + n * 5 <= L) {
        faceColors = new Int32Array(n);
        for (let k = 0; k < n; k++) {
          const b = q + k * 5;
          if (raw[b] !== 1 || raw[b + 4] !== 0xc2) { faceColors = null; break; }
          faceColors[k] = (raw[b + 3] << 16) | (raw[b + 2] << 8) | raw[b + 1];
        }
      }
    }
    shells.push({ off: s, end, verts: v, faces, faceColors, color, mat });
    o = end - 1;
  }
  return { shells, next: o };
}

/* Đường gấp khúc (hình học kiểu 05 — file Revit: đường ống/ống luồn dây, đường mô hình…): cùng header với shell nhưng byte
 * kiểu = 05 thay vì 08:  05 00 00 00 00 0C 00 [cờ] [cờ2] 00 | u32 cnt | cnt × (x,y,z f64), KHÔNG có face list (hết là sang bản ghi
 * kế). Màu nằm trong bản ghi `0D 04|06 00 00 [f1 f2] 00 [B G R] C2` ngay trước (file_5.vsfx: 1 759 đường 2 điểm, xanh/cam/olive
 * như viewer gốc). Chỉ nhận khi có bản ghi màu đó phía trước, để khỏi nhầm với byte 05 ngẫu nhiên. Suy luận, chưa có spec. */
/** AutoCAD Color Index (bản ghi màu `[idx 00 00] C7`): 1 đỏ, 2 vàng, 3 lục, 4 cyan, 5 xanh dương, 6 tím; còn lại đen */
export function aciColor(i: number): number {
  if (i >= 250 && i <= 255) return [0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff][i - 250];
  return [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff][i] ?? 0x000000;
}

export function scanLines(raw: Uint8Array, lenient = false): Shell[] {
  const L = raw.length, { f64, u32 } = views(raw), lines: Shell[] = [];
  let runEnd = -1, runColor: number | undefined, chainEnd = -1;   // cuối nét vừa nhận (bản ghi có màu / chuỗi ô bảng nối tiếp)
  const pushLine = (s: number, cnt: number, color?: number): number => {
    const v = new Float64Array(cnt * 3);
    for (let i = 0; i < cnt * 3; i++) {
      const x = f64(s + i * 8);
      if (!Number.isFinite(x) || Math.abs(x) > 1e7) return -1;
      v[i] = x;
    }
    lines.push({ off: s, end: s + cnt * 24, verts: v, faces: new Int32Array(0), faceColors: null, line: true, color });
    return s + cnt * 24 - 1;
  };
  for (let o = 0; o + 14 <= L; o++) {
    // Biến thể CÓ KHỐI THUỘC TÍNH (khung tên/khung giấy của school_sheet_1: ~40 đường): `05 00 00 04 10 00 [handle…] … 20 00 00 00 01 00 [B G R] C2 00 | 0C 00 cờ cờ2 00 | cnt`
    // (giống biến thể header shell của school.vsfx). Màu ngay trước C2; 000000 = đen. Tìm `0C` trong 60 byte sau.
    if (raw[o] === 5 && !raw[o + 1] && !raw[o + 2] && raw[o + 3] === 4 && raw[o + 4] === 0x10 && !raw[o + 5]) {
      let hit = -1;
      for (let h = o + 6; h < o + 60 && h + 9 < L; h++) {
        if (raw[h] !== 0x0c || raw[h + 1] || raw[h + 3] > 1 || raw[h + 4] || raw[h - 2] !== 0xc2) continue;
        const cnt = u32(h + 5);
        if (cnt >= 2 && cnt <= 100000 && h + 9 + cnt * 24 <= L) { hit = h; break; }
      }
      if (hit >= 0) {
        const cnt = u32(hit + 5), color = (raw[hit - 3] << 16) | (raw[hit - 4] << 8) | raw[hit - 5];
        const e = pushLine(hit + 9, cnt, color);
        if (e >= 0) { o = e; continue; }
      }
    }
    // Biến thể màu ACI (A101: đường mặt trời xanh dương, 366 điểm 3D): `05 00 00 02 20 00 00 00 01 00 [idx 00 00] C7 00 | 0C 00 00 00 00 | cnt`
    if (raw[o] === 5 && !raw[o + 1] && !raw[o + 2] && raw[o + 3] === 2 && raw[o + 4] === 0x20 && o + 30 <= L && raw[o + 8] === 1 && !raw[o + 9] && !raw[o + 11] && !raw[o + 12] && raw[o + 13] === 0xc7 && !raw[o + 14] &&
      raw[o + 15] === 0x0c && !raw[o + 16] && !raw[o + 17] && !raw[o + 18] && !raw[o + 19]) {
      const cnt = u32(o + 20);
      if (cnt >= 2 && cnt <= 100000 && o + 24 + cnt * 24 <= L) {
        const e = pushLine(o + 24, cnt, aciColor(raw[o + 10]));
        if (e >= 0) { o = e; continue; }
      }
    }
    // Biến thể `08 00 14 | 00×8 | 0C 00 cờ 00 | cnt` (viền trên/phải của ô bảng trong 20 - 建具表(3), chỉ khi lenient)
    const is0814 = lenient && raw[o] === 8 && !raw[o + 1] && raw[o + 2] === 0x14 && o + 20 <= L && [3, 4, 5, 6, 7, 8, 9, 10].every(k => !raw[o + k]);
    if (!is0814 && ((raw[o] !== 5 && raw[o] !== 0x20) || raw[o + 1] || raw[o + 2] || raw[o + 3] || raw[o + 4])) continue;   // 20 = đường có kiểu nét/độ dày riêng (school_sheet_1: 494, school.vsfx: 454 — trước đây bị bỏ sót)
    const h = o + (is0814 ? 11 : 5);
    if (raw[h] !== 0x0c || raw[h + 1] || raw[h + 3] > 1 || raw[h + 4]) continue;
    const cnt = u32(h + 5), s = h + 9;
    if (cnt < 2 || cnt > 100000 || s + cnt * 24 > L) continue;
    let hasColor = is0814, lineColorVal: number | undefined;
    // Loạt nét liền nhau (111_sheet_h01: bảng thống kê, `07 00 00 00` rồi 7 bản ghi 05 nối tiếp, cách nhau 2 byte 0): chỉ nét ĐẦU có bản ghi màu;
    // các nét sau dùng chung màu đó — trước đây bị bỏ (ngắn, không màu) nên bảng mất viền ô.
    if (o > runEnd && o <= runEnd + 4 && raw.subarray(runEnd, o).every(b => !b)) { hasColor = true; lineColorVal = runColor; }
    // Nét kiểu 20 (kiểu nét / độ dày riêng) đứng ngay sau khối thuộc tính `05 00 00 03 80 …` (20 byte, không màu = ByLayer): viền ô của bảng thống kê
    // (111_sheet_h01: 2849 đoạn ngắn, trước đây bị lọc vì ngắn và không có bản ghi màu). Chỉ với file bản vẽ.
    if (lenient && raw[o] === 0x20 && o >= 20 && raw[o - 20] === 5 && !raw[o - 19] && !raw[o - 18] && raw[o - 17] === 3 && raw[o - 16] === 0x80) hasColor = true;
    for (let q = h - 1; q >= Math.max(0, h - 60) && !hasColor; q--) {
      // Bản ghi thuộc tính màu của đường: 0D hoặc 0C theo sau là [B G R] C2 (màu riêng) hoặc [0 0 0] C0 (ByLayer).
      // file_5.vsfx dùng prefix 0D 06/04; file_17.vsfx dùng prefix 0C 0C; file_2.vsfx / 123.vsfx dùng 0D 02.
      if ((raw[q] === 0x0d || raw[q] === 0x0c) && !raw[q + 2] && !raw[q + 3] && !raw[q + 6] && (raw[q + 10] === 0xc2 || raw[q + 10] === 0xc0)) {
        hasColor = true;
        if (raw[q + 10] === 0xc2) {
          lineColorVal = (raw[q + 9] << 16) | (raw[q + 8] << 8) | raw[q + 7];
        }
      }
    }
    if (lenient && (raw[o] === 5 || raw[o] === 0x20) && !hasColor) {
      const end = s + cnt * 24, nx = end + 2;
      const inChain = o === chainEnd + 2 && !raw[o - 2] && !raw[o - 1];
      const nearChain = chainEnd >= 0 && o - chainEnd < 300 && cnt === 2 && f64(s + 16) === 0 && f64(s + 40) === 0;
      const hasNext = nx + 14 <= L && !raw[end] && !raw[end + 1] && (raw[nx] === 5 || raw[nx] === 0x20) && !raw[nx + 1] && !raw[nx + 2] && !raw[nx + 3] && !raw[nx + 4] && raw[nx + 5] === 0x0c && !raw[nx + 6] && raw[nx + 7] <= 1 && !raw[nx + 8] && u32(nx + 10) >= 2 && nx + 14 + u32(nx + 10) * 24 <= L;
      if (inChain || nearChain || hasNext) { hasColor = true; chainEnd = end; }
    }
    if (!hasColor && !lenient) continue;   // lenient (file bản vẽ): đường không có bản ghi màu — đường lưới, dây kích thước… — vẫn nhận (ByLayer)
    const v = new Float64Array(cnt * 3);
    let ok = true;
    for (let i = 0; i < cnt * 3; i++) {
      const x = f64(s + i * 8);
      if (!Number.isFinite(x) || Math.abs(x) > 1e7) { ok = false; break; }
      v[i] = x;
    }
    if (!ok) continue;
    // đường ngắn không màu xuất phát đúng GỐC LOCAL (0,0,0) của instance nhãn view (A101: gạch chân dưới "Solar Analysis" 0.75 ft): hình học của chính instance, không phải nét lẫn vào khung giấy
    const fromOrigin = cnt === 2 && f64(s) === 0 && f64(s + 8) === 0 && f64(s + 16) === 0 && f64(s + 40) === 0 && Math.abs(f64(s + 24)) > 0.05 && f64(s + 32) === 0;
    if (!hasColor && fromOrigin) hasColor = true;
    if (!hasColor) {   // chỉ giữ đường dài (> 5 ft: đường lưới / dây kích thước theo toạ độ mô hình); đường ngắn không màu hay rơi vào khổ giấy và bị coi là trang giấy
      let len = 0;
      for (let i = 0; i + 5 < v.length; i += 3) len += Math.hypot(v[i + 3] - v[i], v[i + 4] - v[i + 1], v[i + 5] - v[i + 2]);
      if (len <= 5) continue;
    }
    lines.push({ off: s, end: s + cnt * 24, verts: v, faces: new Int32Array(0), faceColors: null, line: true, color: lineColorVal });
    if (hasColor) { runEnd = s + cnt * 24; runColor = lineColorVal; }
    o = s + cnt * 24 - 1;
  }
  return lines;
}

/* Vòng tròn (hình học kiểu 00 — file bản vẽ: vòng quanh số lưới của view; sheet3.vsfx có 26 cái):
 *   01 00 00 00 00 | 00 00 00 00 | 0C 00 00 00 00 | tâm (x, y, z: 3 × f64) | bán kính (f64)
 * Nằm trong mặt phẳng XY local (cùng mặt phẳng với chữ của đầu lưới). Suy luận từ 26 cái (bán kính 0.0132–0.0214 ft ≈ 4–6.5 mm giấy); trả về đường gấp khúc kín
 * (33 điểm) để dùng chung đường vẽ `wire`. */
export function scanCircles(raw: Uint8Array): Shell[] {
  const L = raw.length, { f64 } = views(raw), out: Shell[] = [];
  const SEG = 32;
  for (let o = 12; o + 43 <= L; o++) {
    // Biến thể có khối thuộc tính (school_sheet_1: bong bóng lưới): `01 08 00 14 | 00×8 | 0C 00 00 00 00 | tâm | bán kính`
    const attr = raw[o] === 0x0c && !raw[o + 1] && !raw[o + 2] && !raw[o + 3] && !raw[o + 4] && raw[o - 12] === 1 && raw[o - 11] === 8 && !raw[o - 10] && raw[o - 9] === 0x14 &&
      [1, 2, 3, 4, 5, 6, 7, 8].every(k => !raw[o - k]);
    // Biến thể có khối màu (111_sheet_05: bong bóng lưới, r = 0.0131 ft nằm trong instance chữ số/chữ cái): `08 00 14 | 00×7 | 01 00 00 00 00 C2 00 | 0C 00 00 00 00 | tâm | bán kính`
    const attr2 = !attr && o >= 18 && raw[o] === 0x0c && !raw[o + 1] && !raw[o + 2] && !raw[o + 3] && !raw[o + 4] && !raw[o - 1] && raw[o - 2] === 0xc2 && !raw[o - 3] && !raw[o - 4] && !raw[o - 5] && !raw[o - 6] &&
      raw[o - 7] === 1 && raw[o - 15] === 0x14 && raw[o - 17] === 8 && [8, 9, 10, 11, 12, 13, 14].every(k => !raw[o - k]);
    // Biến thể khối thuộc tính 3 (111_sheet_04: vòng la bàn r = 0.0328 / 0.0197 ft): `08 00 14` + 15..22 byte thuộc {00, 01, 20, C2} rồi `0C 00 00 00 00 | tâm | r`
    let attr3 = false;
    if (!attr && !attr2 && o >= 24 && raw[o] === 0x0c && !raw[o + 1] && !raw[o + 2] && !raw[o + 3] && !raw[o + 4]) {
      for (let k = 15; k <= 24 && !attr3; k++) {
        if (raw[o - k] !== 8 || raw[o - k + 1] || raw[o - k + 2] !== 0x14) continue;
        let good = true;
        for (let q = o - k + 3; q < o; q++) { const bq = raw[q]; if (bq !== 0 && bq !== 1 && bq !== 0x20 && bq !== 0xc2) { good = false; break; } }
        attr3 = good;
      }
    }
    if (!attr && !attr2 && !attr3 && (raw[o - 4] !== 1 || raw[o - 3] || raw[o - 2] || raw[o - 1] || raw[o] || raw[o + 1] || raw[o + 2] || raw[o + 3] || raw[o + 4] ||
      raw[o + 5] !== 0x0c || raw[o + 6] || raw[o + 7] || raw[o + 8] || raw[o + 9])) continue;
    const c = attr || attr2 || attr3 ? o + 5 : o + 10, cx = f64(c), cy = f64(c + 8), cz = f64(c + 16), r = f64(c + 24);
    if (![cx, cy, cz, r].every(Number.isFinite) || !(r > 1e-4 && r < 1e3) || Math.abs(cx) > 1e5 || Math.abs(cy) > 1e5 || Math.abs(cz) > 1e5) continue;
    let ux = 1, uy = 0, uz = 0, vx = 0, vy = 1, vz = 0;
    if (!attr && !attr2 && !attr3 && c + 58 <= L && raw[c + 32] === 1 && !raw[c + 33]) {
      const nx = f64(c + 34), ny = f64(c + 42), nz = f64(c + 50);
      if ([nx, ny, nz].every(Number.isFinite) && Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-4 && Math.abs(nz) < 0.999) {
        // Vòng tròn mặt đứng/mặt cắt (P301: N = (1, 0, 0)): dựng trên mặt phẳng vuông góc N thay vì ép mặt phẳng XY
        const ax = Math.abs(nz) < 0.9 ? 0 : 1, az = Math.abs(nz) < 0.9 ? 1 : 0;
        const tx = -az * ny, ty = az * nx - ax * nz, tz = ax * ny, tl = Math.hypot(tx, ty, tz) || 1;
        ux = tx / tl; uy = ty / tl; uz = tz / tl;
        vx = ny * uz - nz * uy; vy = nz * ux - nx * uz; vz = nx * uy - ny * ux;
      }
    }
    const v = new Float64Array((SEG + 1) * 3);
    for (let i = 0; i <= SEG; i++) {
      const t = (i / SEG) * 2 * Math.PI, cs = Math.cos(t), sn = Math.sin(t);
      v[i * 3] = cx + r * (cs * ux + sn * vx); v[i * 3 + 1] = cy + r * (cs * uy + sn * vy); v[i * 3 + 2] = cz + r * (cs * uz + sn * vz);
    }
    out.push({ off: c, end: c + 32, verts: v, faces: new Int32Array(0), faceColors: null, line: true, circle: { c: [cx, cy, cz], r }, recOnly: attr2 || attr3 || undefined });
    o = c + 31;
  }
  return out;
}

/* Cung tròn qua 3 điểm (đường dẫn chú thích màu đỏ của sheet 111_sheet_01, 2 cái):
 *   03 00 00 00 01 00 00 00 00 | 0C 00 00 00 00 01 | điểm đầu, điểm giữa, điểm cuối (9 × f64) | 00×5 | 0C 00 00 00 00 | tâm (3 × f64) | bán kính (f64)
 * Phần sau là vòng tròn nhỏ (r ≈ 0.00066 ft) đánh dấu điểm đầu cung. Trả về 2 đường gấp khúc (cung 32 đoạn + vòng tròn). Suy luận từ 1 file, chưa có spec. */
export function scanArcs(raw: Uint8Array): Shell[] {
  const L = raw.length, { f64 } = views(raw), out: Shell[] = [];
  const SIG = [3, 0, 0, 0, 1, 0, 0, 0, 0, 0x0c, 0, 0, 0, 0, 1];
  const pushArc = (b: number, recOnly?: boolean, color?: number): number | null => {
    const P = Array.from({ length: 9 }, (_, i) => f64(b + i * 8));
    if (!P.every(x => Number.isFinite(x) && Math.abs(x) < 1e5) || P[2] !== P[5] || P[2] !== P[8]) return null;
    // tâm đường tròn ngoại tiếp 3 điểm (mặt phẳng XY)
    const [ax, ay, bx, by, cx, cy] = [P[0], P[1], P[3], P[4], P[6], P[7]];
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const span = Math.hypot(cx - ax, cy - ay);
    if (!(Math.abs(d) > 1e-12 * Math.max(1, span * span)) || span < 1e-6) return null;
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
    const r = Math.hypot(ax - ux, ay - uy);
    if (!(r > 0 && r < 1e5)) return null;
    const ang = (x: number, y: number) => Math.atan2(y - uy, x - ux);
    const t0 = ang(ax, ay), TAU = 2 * Math.PI;
    const norm = (t: number) => ((t - t0) % TAU + TAU) % TAU;
    let sweep = norm(ang(cx, cy));
    if (norm(ang(bx, by)) > sweep) sweep -= TAU;   // điểm giữa không nằm trên chiều dương -> đi chiều âm
    const SEG = 32, v = new Float64Array((SEG + 1) * 3);
    for (let i = 0; i <= SEG; i++) {
      const t = t0 + (sweep * i) / SEG;
      v[i * 3] = ux + r * Math.cos(t); v[i * 3 + 1] = uy + r * Math.sin(t); v[i * 3 + 2] = P[2];
    }
    out.push({ off: b, end: b + 72, verts: v, faces: new Int32Array(0), faceColors: null, line: true, ...(recOnly ? { recOnly: true } : {}), ...(color !== undefined ? { color } : {}) });
    return r;
  };
  // Cung 3 điểm trong KHÔNG GIAN 3D (A101: đường đi mặt trời trong ngày, màu ACI xanh dương): `01 00 00 02 20 00 00 00 01 00 [idx 00 00] C7 00 | 0C 00 00 00 00 01 | 9 f64`
  const pushArc3D = (b: number, color: number): boolean => {
    const P = Array.from({ length: 9 }, (_, i) => f64(b + i * 8));
    if (!P.every(x => Number.isFinite(x) && Math.abs(x) < 1e5)) return false;
    const A = P.slice(0, 3), ab = [P[3] - A[0], P[4] - A[1], P[5] - A[2]], ac = [P[6] - A[0], P[7] - A[1], P[8] - A[2]];
    const cross = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const n = cross(ab, ac), nn = dot(n, n);
    if (nn < 1e-9) return false;
    const w = cross([dot(ab, ab) * ac[0] - dot(ac, ac) * ab[0], dot(ab, ab) * ac[1] - dot(ac, ac) * ab[1], dot(ab, ab) * ac[2] - dot(ac, ac) * ab[2]], n);
    const cen = [A[0] + w[0] / (2 * nn), A[1] + w[1] / (2 * nn), A[2] + w[2] / (2 * nn)];
    const ra = [A[0] - cen[0], A[1] - cen[1], A[2] - cen[2]], r = Math.hypot(ra[0], ra[1], ra[2]);
    if (!(r > 0 && r < 1e5)) return false;
    const e1 = ra.map(x => x / r), nl = Math.sqrt(nn), e2 = cross(n, e1).map(x => x / nl);
    const ang = (x: number, y: number, z: number) => { const q = [x - cen[0], y - cen[1], z - cen[2]]; return Math.atan2(dot(q, e2), dot(q, e1)); };
    const TAU = 2 * Math.PI, norm = (t: number) => ((t % TAU) + TAU) % TAU;
    let sweep = norm(ang(P[6], P[7], P[8]));
    if (norm(ang(P[3], P[4], P[5])) > sweep) sweep -= TAU;
    const SEG = 96, v = new Float64Array((SEG + 1) * 3);
    for (let i = 0; i <= SEG; i++) {
      const t = (sweep * i) / SEG, c = Math.cos(t) * r, sn = Math.sin(t) * r;
      for (let k = 0; k < 3; k++) v[i * 3 + k] = cen[k] + c * e1[k] + sn * e2[k];
    }
    out.push({ off: b, end: b + 72, verts: v, faces: new Int32Array(0), faceColors: null, line: true, color });
    return true;
  };
  for (let o = 0; o + 15 + 72 <= L; o++) {
    if (raw[o] === 1 && !raw[o + 1] && !raw[o + 2] && raw[o + 3] === 2 && raw[o + 4] === 0x20 && o + 21 + 72 <= L && raw[o + 8] === 1 && !raw[o + 9] && !raw[o + 11] && !raw[o + 12] && raw[o + 13] === 0xc7 && !raw[o + 14] &&
      raw[o + 15] === 0x0c && !raw[o + 16] && !raw[o + 17] && !raw[o + 18] && !raw[o + 19] && raw[o + 20] === 1 && pushArc3D(o + 21, aciColor(raw[o + 10]))) { o += 21 + 71; continue; }
    // Biến thể có khối thuộc tính `01 00 00 04 … 08 00 14 … 01 00 [B G R] C2 00 | 0C 00 00 00 00 01 | 9 f64` (4 góc bo tròn của ô ký hiệu A025)
    if (o >= 34 && raw[o] === 0x0c && !raw[o + 1] && !raw[o + 2] && !raw[o + 3] && !raw[o + 4] && raw[o + 5] === 1 && o + 6 + 72 <= L) {
      const b = o + 6;
      let attr = false;
      for (let q = b - 18; q >= b - 34; q--) {
        if (raw[q] === 0x08 && !raw[q + 1] && raw[q + 2] === 0x14 && q >= 14 && raw[q - 14] === 1 && !raw[q - 13] && !raw[q - 12] && raw[q - 11] === 4) {
          attr = true; break;
        }
      }
      if (attr) {
        const col = raw[b - 13] === 1 && !raw[b - 12] && raw[b - 8] === 0xc2 ? ((raw[b - 9] << 16) | (raw[b - 10] << 8) | raw[b - 11]) : undefined;
        if (pushArc(b, false, col) != null) { o = b + 71; continue; }
      }
    }
    // Biến thể khối thuộc tính ngắn `01 08 00 14 | 00×8 | 0C 00 00 00 00 01 | 9 f64` (A101: vòng tròn số view "2" = 2 cung nửa đường tròn, cùng dạng bong bóng lưới của scanCircles `attr`)
    if (o >= 12 && raw[o] === 0x0c && !raw[o + 1] && !raw[o + 2] && !raw[o + 3] && !raw[o + 4] && raw[o + 5] === 1 && o + 6 + 72 <= L && raw[o - 12] === 1 && raw[o - 11] === 8 && !raw[o - 10] && raw[o - 9] === 0x14 && [1, 2, 3, 4, 5, 6, 7, 8].every(k => !raw[o - k])) {
      if (pushArc(o + 6, true) != null) { o = o + 6 + 71; continue; }
    }
    // 03 = cung có vòng tròn đánh dấu (111_sheet_01); 01 = cung trơn (111_sheet_05: cung mở cửa r ≈ 2 ft, cung 延焼 r = 9.8 / 24.3 ft)
    if (raw[o] !== 3 && raw[o] !== 1) continue;
    let ok = true;
    for (let k = 1; k < SIG.length; k++) if (raw[o + k] !== SIG[k]) { ok = false; break; }
    if (!ok) continue;
    const b = o + 15, r = pushArc(b, raw[o] === 1);
    if (r == null) continue;
    // vòng tròn nhỏ ở điểm đầu
    const q = b + 72 + 5, SEG = 32, TAU = 2 * Math.PI;
    if (q + 32 <= L && raw[q] === 0x0c && !raw[q + 1] && !raw[q + 2] && !raw[q + 3] && !raw[q + 4]) {
      const ccx = f64(q + 5), ccy = f64(q + 13), ccz = f64(q + 21), rr = f64(q + 29);
      if ([ccx, ccy, ccz, rr].every(Number.isFinite) && rr > 0 && rr < r) {
        const c = new Float64Array((SEG + 1) * 3);
        for (let i = 0; i <= SEG; i++) { const t = (i / SEG) * TAU; c[i * 3] = ccx + rr * Math.cos(t); c[i * 3 + 1] = ccy + rr * Math.sin(t); c[i * 3 + 2] = ccz; }
        out.push({ off: q + 5, end: q + 37, verts: c, faces: new Int32Array(0), faceColors: null, line: true, circle: { c: [ccx, ccy, ccz], r: rr } });
        o = q + 36; continue;
      }
    }
    o = b + 71;
  }
  return out;
}

/* Ảnh bitmap nhúng (file bản vẽ: logo Autodesk trong khung tên của sheet3.vsfx, 2026-12-01). Suy ra từ dữ liệu, đối chiếu với ảnh gốc:
 *  - DỮ LIỆU ĐIỂM ẢNH: `u32 rộng | u32 cao | u32 4 | u64 N | N byte` — BGR 24-bit KHÔNG nén, mỗi hàng căn 4 byte (stride = (rộng·3 + 3) & ~3,
 *    N = stride · cao), hàng đầu tiên là hàng DƯỚI CÙNG (kiểu BMP). sheet3: 1063 × 206, N = 657 552. Không có chữ ký PNG/JPEG hay zlib.
 *  - THỰC THỂ ẢNH (nằm trong cây phần tử của trang, khác chỗ dữ liệu): `… | gốc (3 × f64) | u (3 × f64) | v (3 × f64) | rộng px (f64) | cao px (f64) | …`;
 *    cặp (rộng, cao) dạng f64 xuất hiện hai lần (trong khối dữ liệu và trong thực thể) — lấy lần ở xa khối dữ liệu. u, v = vector đơn vị bao trọn ảnh.
 *  - KÍCH THƯỚC / VỊ TRÍ THẬT nằm ở ma trận RIÊNG của phần tử chứa thực thể (không trực chuẩn — có tỉ lệ — nên scanTransforms bỏ qua): trong danh sách con của
 *    phần tử cha: `12 00 00 00 00 08 00 00 00 00 [u64 handle] 00 00 | 01 01 | tịnh tiến (3 × f64) | 3×3 (9 f64, lưu theo hàng)`. sheet3: tịnh tiến (2.385, 1.739),
 *    ma trận chéo (0.2909, 0.0563, 0.0162) → ảnh 0.2909 × 0.0563 ft (tỉ lệ 5.17 ≈ 1063/206), nằm gọn trong ô logo của khung tên.
 *    school_sheet_1 có cùng ảnh 1063 × 206 nhưng mục của phần tử không có ma trận (flag 00 rồi sang bản ghi kế) -> `placed = false`, parseTv đặt theo ô logo của khung tên.
 *  world = Σ vᵢ · hàngᵢ + tịnh tiến. Trả về giả-shell: verts = 4 góc đã nhân ma trận riêng; `image` giữ điểm ảnh. Chỉ gọi cho file bản vẽ. */
/** BGRA (4 byte / điểm) -> BGR hàng căn 4 byte như ảnh 24-bit; bỏ kênh alpha (ảnh mẫu đục hoàn toàn). */
function bgraToBgr(raw: Uint8Array, data: number, w: number, h: number, stride: number): Uint8Array {
  const out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++)
    for (let x = 0, s = data + y * w * 4, d = y * stride; x < w; x++, s += 4, d += 3) { out[d] = raw[s]; out[d + 1] = raw[s + 1]; out[d + 2] = raw[s + 2]; }
  return out;
}

function grayToBgr(raw: Uint8Array, data: number, w: number, h: number, stride: number, stride1: number): Uint8Array {
  const out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++)
    for (let x = 0, s = data + y * stride1, d = y * stride; x < w; x++, s++, d += 3) out[d] = out[d + 1] = out[d + 2] = raw[s];
  return out;
}

export function scanImages(raw: Uint8Array): Shell[] {
  const L = raw.length, { f64, u32 } = views(raw), out: Shell[] = [];
  const blocks: { w: number; h: number; stride: number; stride1: number; bgra: boolean; gray: boolean; data: number; n: number }[] = [];
  for (let q = 0; q + 20 < L; q++) {
    if (raw[q + 8] !== 4 || raw[q + 9] || raw[q + 10] || raw[q + 11]) continue;
    const w = u32(q), h = u32(q + 4);
    if (w < 8 || h < 8 || w > 16384 || h > 16384) continue;
    const stride = (w * 3 + 3) & ~3, stride1 = (w + 3) & ~3;
    // 24-bit BGR (hàng căn 4 byte; sheet3, school_sheet_1), 32-bit BGRA (111_sheet_01), hoặc 8-bit grayscale (S000 ảnh lịch sử)
    const nb = u32(q + 12), bgra = nb === w * h * 4 && nb !== stride * h, gray = !bgra && nb === stride1 * h && nb !== stride * h, n = bgra || gray ? nb : stride * h;
    if (nb !== n || u32(q + 16) !== 0) continue;
    const data = q + 20;
    if (data + n > L) continue;
    blocks.push({ w, h, stride, stride1, bgra, gray, data, n });
    q = data + n - 1;
  }
  const inBlock = (x: number) => blocks.some(b => x > b.data - 600 && x < b.data + b.n);
  const usedP = new Set<number>();
  for (const { w, h, stride, stride1, bgra, gray, data, n } of blocks) {
    // thực thể: cặp (rộng, cao) f64 nằm ngoài mọi khối dữ liệu pixel; nhiều ảnh cùng kích thước -> ghép lần lượt theo thứ tự (usedP)
    const wb = new DataView(new ArrayBuffer(8)); wb.setFloat64(0, w, true);
    const b6 = wb.getUint8(6), b7 = wb.getUint8(7);
    let p = -1;
    for (let x = 80; x + 16 < L; x++) {
      if (raw[x + 7] !== b7 || raw[x + 6] !== b6) continue;
      if (f64(x) !== w || f64(x + 8) !== h) continue;
      if (usedP.has(x) || inBlock(x)) continue;
      p = x; break;
    }
    if (p < 0) continue;
    usedP.add(p);
    let O = [f64(p - 72), f64(p - 64), f64(p - 56)], U = [f64(p - 48), f64(p - 40), f64(p - 32)], V = [f64(p - 24), f64(p - 16), f64(p - 8)];
    if (![...O, ...U, ...V].every(Number.isFinite)) continue;
    let own = false;   // gốc + 2 cạnh ảnh ghi sẵn toạ độ giấy (không cần ma trận phần tử)
    const eps = (x: number, t: number) => Math.abs(x - t) < 1e-6;
    if (O.every(x => eps(x, 0)) && eps(U[0], 1) && eps(U[1], 0) && eps(U[2], 0) && eps(V[0], 0) && eps(V[1], 1) && eps(V[2], 0)) {
      // Ảnh 32-bit của view chú giải (111_sheet_01): 3 vector trên chỉ là hình vuông đơn vị (UV); toạ độ giấy thật nằm trước đó ~300 byte:
      // gốc O, cạnh U (rộng), cạnh V (cao) — 9 f64 liền nhau, |U| / |V| = rộng / cao điểm ảnh, U ⟂ V.
      const len = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
      for (let x = p - 80; x > p - 700 && x >= 0; x--) {
        const o = [f64(x), f64(x + 8), f64(x + 16)], u = [f64(x + 24), f64(x + 32), f64(x + 40)], v = [f64(x + 48), f64(x + 56), f64(x + 64)];
        if (![...o, ...u, ...v].every(n => Number.isFinite(n) && Math.abs(n) < 1e6)) continue;
        const lu = len(u), lv = len(v);
        if (!(lu > 1e-6 && lv > 1e-6) || Math.abs(lu - 1) < 1e-9 || Math.abs(u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) > 1e-6 * lu * lv) continue;
        if (Math.abs((lu / lv) / (w / h) - 1) > 0.01) continue;
        O = o; U = u; V = v; own = true; break;
      }
    }
    // phần tử chứa thực thể: bản ghi (40|50 00 11) gần nhất phía trước, handle = u32 sau `0C 02 00 00 00`
    let rec = -1;
    for (let x = p - 4; x > p - 700 && x > 0; x--) if ((raw[x] === 0x40 || raw[x] === 0x50) && !raw[x + 1] && raw[x + 2] === 0x11) { rec = x; break; }
    let H = -1;
    if (rec >= 0) for (let x = rec; x < p; x++) if (raw[x] === 0x0c && raw[x + 1] === 2 && !raw[x + 2] && !raw[x + 3] && !raw[x + 4]) { H = u32(x + 5); break; }
    // ma trận riêng của phần tử H trong danh sách con của cha
    let T = [0, 0, 0], R = [1, 0, 0, 0, 1, 0, 0, 0, 1], placed = own;
    if (H >= 0 && !own) {
      for (let x = 0; x + 40 < L; x++) {
        if (raw[x] !== 0x12 || raw[x + 5] !== 8 || raw[x + 1] || raw[x + 2] || raw[x + 3] || raw[x + 4] || raw[x + 6] || raw[x + 7] || raw[x + 8] || raw[x + 9]) continue;
        if (u32(x + 10) !== H || u32(x + 14) !== 0) continue;
        let k = x + 18;
        if (!raw[k] && !raw[k + 1]) k += 2;
        if (raw[k] === 1 && raw[k + 1] === 1 && k + 2 + 96 <= L) {
          const m = Array.from({ length: 12 }, (_, i) => f64(k + 2 + i * 8));
          if (m.every(Number.isFinite)) { T = m.slice(0, 3); R = m.slice(3); placed = true; }
        }
        break;
      }
    }
    // Không có ma trận riêng (school_sheet_1) -> `placed = false`: parseTv đặt ảnh theo ô logo của khung tên (placeLooseImages)
    const at = (a: number, b: number) => {            // góc ảnh (a·u + b·v) quanh gốc, rồi nhân ma trận riêng
      const v = [O[0] + a * U[0] + b * V[0], O[1] + a * U[1] + b * V[1], O[2] + a * U[2] + b * V[2]];
      return [0, 1, 2].map(j => v[0] * R[j] + v[1] * R[3 + j] + v[2] * R[6 + j] + T[j]);
    };
    const verts = new Float64Array([...at(0, 0), ...at(1, 0), ...at(1, 1), ...at(0, 1)]);
    out.push({ off: p, end: p + 16, verts, faces: new Int32Array(0), faceColors: null, image: { w, h, placed, stride, bgr: bgra ? bgraToBgr(raw, data, w, h, stride) : gray ? grayToBgr(raw, data, w, h, stride, stride1) : raw.slice(data, data + n) } });
  }
  return out;
}

/* Thực thể chữ (file bản vẽ Revit/sheet3.vsfx; suy luận từ 79 dòng chữ, đối chiếu vị trí với ảnh gốc):
 *   0C 00 [2 byte] 00 0D | x y x y (4 × f64, cặp sau lặp lại cặp đầu) | 01 | rộng-tỉ-lệ (f64, 1.0) | cao chữ (f64) | u16 số ký tự | UTF-16

 *   Biến thể TUYỆT ĐỐI (nhãn "Level 2", "Foundation", "Level 1 Living Rm.", giá trị cao độ của view): `0C 00 46 20 00 0C [f64 = |y0| của view] x y x y` rồi `00 | góc (≈0) | −1.0 | 0.0 | 1.0 | cao | u16 | UTF-16` —
 *   toạ độ là toạ độ MÔ HÌNH (x = X, y = Z) và cao chữ cũng theo đơn vị mô hình (0.984 ft = 3 mm × 100), khác các nhãn kia dùng kích thước giấy.
 *   Chữ XOAY (byte cờ 05 thay 0D; ngày giờ ở mép phải khổ giấy, xoay 90°): sau `01` có thêm góc quay (f64, radian) trước rộng-tỉ-lệ.
 * Gốc chữ canh TRÁI, đường cơ sở (khớp "Elevations/Sections" tràn ra trái khung tên ở ảnh gốc). Đơn vị feet, toạ độ giấy gốc ở góc
 * dưới trái khổ giấy (A1 ≈ 2.76 × 1.95 ft). Trả về giả-shell: verts = [x, y, 0] ở hệ local, `text` giữ cao + chuỗi. */
export function scanTexts(raw: Uint8Array): Shell[] {
  const L = raw.length, { f64 } = views(raw), out: Shell[] = [];
  let p3Color: number | undefined;
  for (let o = 5; o + 54 <= L; o++) {
    const absVar = o >= 12 && raw[o - 8] === 0x0c && !raw[o - 9] && raw[o - 10] === 0x20 && raw[o - 11] === 0x46 && !raw[o - 12] && !raw[o + 33] && (Math.abs(f64(o + 42)) === 1 || Math.abs(f64(o + 34)) === 1)   /* ±1: view nhìn ngược (C, D của 11 - 展開図) lưu +1.0 */ && f64(o + 58) > 0 && f64(o + 58) <= 4;   // biến thể tuyệt đối (rộng tỉ lệ 1.0 hoặc 0.8 như số đo kích thước của mặt cắt 09; −1.0 ở o+42 (view dọc Y, 09) hoặc o+34 (view dọc X, 10)) (8 byte trước x là một f64 = |y0| của view)
    const lvlVar = !absVar && raw[o] === 0x0d && !raw[o - 1] && raw[o - 2] === 0x20 && raw[o - 3] === 0x46 && !raw[o - 4] && raw[o - 5] === 0x0c && !raw[o + 33] && f64(o + 58) === 1 && ((f64(o + 50) === -1) || (Math.abs(f64(o + 34)) === 1 && !f64(o + 42) && !f64(o + 50)) || (!f64(o + 34) && Math.abs(f64(o + 42)) === 1 && !f64(o + 50)));   // biến thể nhãn level / chú thích mặt cắt trục chính (không phải 3D xiên)
    // Biến thể tuyệt đối XOAY (chữ số đo dọc "18,100", "3,200" của mặt cắt 09): cờ 04 thay 0C, sau −1.0 | 0.0 là góc quay (f64) rồi rộng tỉ lệ, cao, u16, UTF-16
    if (o >= 12 && raw[o - 8] === 0x04 && !raw[o - 9] && raw[o - 10] === 0x20 && raw[o - 11] === 0x46 && !raw[o - 12] && !raw[o + 33] && (Math.abs(f64(o + 42)) === 1 || Math.abs(f64(o + 34)) === 1)   /* ±1: view nhìn ngược (C, D của 11 - 展開図) lưu +1.0 */ && f64(o + 58) > -7 && f64(o + 58) < 7 && f64(o + 66) > 0 && f64(o + 66) <= 4) {
      const x = f64(o + 1), y = f64(o + 9), rot = f64(o + 58), h = f64(o + 74), n = raw[o + 82] | (raw[o + 83] << 8), t0 = o + 84;
      if (Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && f64(o + 17) === x && f64(o + 25) === y && h > 0 && h < 1e3 && n >= 1 && n <= 200 && t0 + n * 2 <= L) {
        let s = '', ok = true;
        for (let i = 0; i < n; i++) { const c = raw[t0 + i * 2] | (raw[t0 + 1 + i * 2] << 8); if (c < 0x20 || (c >= 0xd800 && c < 0xe000)) { ok = false; break; } s += String.fromCharCode(c); }
        if (ok) {
          out.push({ off: o + 1, end: t0 + n * 2, verts: new Float64Array([x, y, 0]), faces: new Int32Array(0), faceColors: null, text: { h, s, rot, abs: true } });
          o = t0 + n * 2 - 1;
          continue;
        }
      }
    }
    // Chữ 3D hướng theo mặt phẳng view (A101: nhãn giờ của đường mặt trời "13:31"): `0C 00 46 20 00 0C [z f64] x y x y 00 | pháp tuyến đơn vị (3 f64) | rộng 1.0 | cao | u16 | UTF-16`; x, y, z = toạ độ mô hình 3D
    if (!absVar && !lvlVar && o >= 12 && raw[o - 8] === 0x0c && !raw[o - 9] && raw[o - 10] === 0x20 && raw[o - 11] === 0x46 && !raw[o - 12] && !raw[o + 33] && Math.abs(f64(o + 58) - 1) < 1e-9 &&
      Math.abs(Math.hypot(f64(o + 34), f64(o + 42), f64(o + 50)) - 1) < 1e-6 && Math.abs(f64(o + 34)) < 0.999999 + 1 && Math.abs(f64(o + 42)) !== 1) {
      const x = f64(o + 1), y = f64(o + 9), z = f64(o - 7), h = f64(o + 66), n = raw[o + 74] | (raw[o + 75] << 8), t0 = o + 76;
      if (Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && Math.abs(z) < 1e6 && Math.abs(f64(o + 17) - x) < 1e-9 && Math.abs(f64(o + 25) - y) < 1e-9 && h > 0 && h < 1e3 && n >= 1 && n <= 200 && t0 + n * 2 <= L) {
        let s = '', ok = true;
        for (let i = 0; i < n; i++) { const c = raw[t0 + i * 2] | (raw[t0 + 1 + i * 2] << 8); if (c < 0x20 || (c >= 0xd800 && c < 0xe000)) { ok = false; break; } s += String.fromCharCode(c); }
        if (ok) {
          let color: number | undefined;   // không có bản ghi màu riêng (05:18, 18:13) → dính màu chữ kế trước
          for (let q = o - 13; q >= Math.max(3, o - 32); q--) if (raw[q] === 0xc7 && !raw[q - 1] && !raw[q - 2] && (raw[q - 3] <= 7 || raw[q - 3] >= 250)) { color = aciColor(raw[q - 3]); break; }
          if (color === undefined) color = p3Color; else p3Color = color;
          out.push({ off: o + 1, end: t0 + n * 2, verts: new Float64Array([x, y, z]), faces: new Int32Array(0), faceColors: null, color, text: { h, s, rot: 0, abs: true, p3: true } });
          o = t0 + n * 2 - 1;
          continue;
        }
      }
    }
    // Chữ 3D hướng theo mặt phẳng view KHÔNG có f64 độ sâu (M601: nhãn ghi chú view 3D "Return Air Plenum", "Supply Air Flow"): `0C 00 46 20 00 (0D | 05) x y x y 00 | pháp tuyến đơn vị (3 f64) | [góc nếu 05] | rộng 1.0 | cao | u16 | UTF-16`.
    // ĐO ĐƯỢC (M601, 4 nhãn so với ảnh ODA, sai ≤ 0.03 ft): (x, y) là toạ độ trong mặt phẳng camera như chữ p3 của A101, s = 0.05.
    if (!absVar && !lvlVar && o >= 5 && (raw[o] === 0x0d || raw[o] === 0x05) && !raw[o - 1] && raw[o - 2] === 0x20 && raw[o - 3] === 0x46 && !raw[o - 4] && raw[o - 5] === 0x0c && !raw[o + 33] &&
      Math.abs(Math.hypot(f64(o + 34), f64(o + 42), f64(o + 50)) - 1) < 1e-6) {
      const rotated = raw[o] === 0x05, rot = rotated ? f64(o + 58) : 0, bw = rotated ? o + 66 : o + 58;
      const x = f64(o + 1), y = f64(o + 9), h = f64(bw + 8), n = raw[bw + 16] | (raw[bw + 17] << 8), t0 = bw + 18;
      if (Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && Math.abs(f64(o + 17) - x) < 1e-9 && Math.abs(f64(o + 25) - y) < 1e-9 && Math.abs(f64(bw) - 1) < 1e-6 && Math.abs(rot) < 7 && h > 0 && h < 1e3 && n >= 1 && n <= 200 && t0 + n * 2 <= L) {
        let s = '', ok = true;
        for (let i = 0; i < n; i++) { const c = raw[t0 + i * 2] | (raw[t0 + 1 + i * 2] << 8); if (c < 0x20 || (c >= 0xd800 && c < 0xe000)) { ok = false; break; } s += String.fromCharCode(c); }
        if (ok) {
          out.push({ off: o + 1, end: t0 + n * 2, verts: new Float64Array([x, y, 0]), faces: new Int32Array(0), faceColors: null, text: { h, s, rot, abs: true, p3: true, cam3: true } });
          o = t0 + n * 2 - 1;
          continue;
        }
      }
    }
    if (absVar || lvlVar) {
      const x = f64(o + 1), y = f64(o + 9), h = f64(o + 66), n = raw[o + 74] | (raw[o + 75] << 8), t0 = o + 76;
      if (!(Math.abs(x) < 1e6 && Math.abs(y) < 1e6) || f64(o + 17) !== x || f64(o + 25) !== y || !(h > 0 && h < 1e3) || n < 1 || n > 200 || t0 + n * 2 > L) continue;
      let s = '', ok = true;
      for (let i = 0; i < n; i++) { const c = raw[t0 + i * 2] | (raw[t0 + 1 + i * 2] << 8); if (c < 0x20 || (c >= 0xd800 && c < 0xe000)) { ok = false; break; } s += String.fromCharCode(c); }
      if (!ok) continue;
      out.push({ off: o + 1, end: t0 + n * 2, verts: new Float64Array([x, y, 0]), faces: new Int32Array(0), faceColors: null, text: { h, s, rot: 0, ...(absVar || !f64(o + 50) ? { abs: true } : {}) } });
      o = t0 + n * 2 - 1;
      continue;
    }
    // Biến thể TUYỆT ĐỐI của view MẶT BẰNG (số đo dây kích thước "8,100", "16,200"… 111_sheet_05): `0C 00 46 20 00 (0C|04) [f64 = Z mặt phẳng view] x y x y 01 [góc nếu 04] [rộng 0.8] [cao] u16 UTF-16`;
    // x, y là toạ độ MÔ HÌNH (cao chữ 0.984 ft = 3 mm × 100), 04 = chữ xoay (dây kích thước dọc, góc π/2).
    if (o >= 13 && (raw[o - 8] === 0x0c || raw[o - 8] === 0x04) && !raw[o - 9] && raw[o - 10] === 0x20 && raw[o - 11] === 0x46 && !raw[o - 12] && raw[o - 13] === 0x0c && raw[o + 33] === 1) {
      const x = f64(o + 1), y = f64(o + 9), rotated = raw[o - 8] === 0x04, rot = rotated ? f64(o + 34) : 0, b = rotated ? o + 50 : o + 42, h = f64(b);
      if (Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && f64(o + 17) === x && f64(o + 25) === y && f64(b - 8) > 0 && f64(b - 8) <= 4 && h > 0 && h < 1e3 && (!rotated || Math.abs(rot) < 7)) {
        const n = raw[b + 8] | (raw[b + 9] << 8), t0 = b + 10;
        if (n >= 1 && n <= 200 && t0 + n * 2 <= L) {
          let s = '', ok = true;
          for (let i = 0; i < n; i++) { const c = raw[t0 + i * 2] | (raw[t0 + 1 + i * 2] << 8); if (c < 0x20 || (c >= 0xd800 && c < 0xe000)) { ok = false; break; } s += String.fromCharCode(c); }
          if (ok) {
            out.push({ off: o + 1, end: t0 + n * 2, verts: new Float64Array([x, y, 0]), faces: new Int32Array(0), faceColors: null, text: { h, s, rot, abs: true } });
            o = t0 + n * 2 - 1;
            continue;
          }
        }
      }
    }
    if ((raw[o] !== 0x0d && raw[o] !== 0x05) || raw[o - 1] || raw[o - 5] !== 0x0c || raw[o - 4] || raw[o + 33] !== 1) continue;
    const x = f64(o + 1), y = f64(o + 9);
    if (!(Math.abs(x) < 1e6 && Math.abs(y) < 1e6) || f64(o + 17) !== x || f64(o + 25) !== y) continue;
    // cờ 0D: chữ không xoay, "rộng" f64(o+34) thường = 1 nhưng có thể khác (0.8 ở số đo 111_sheet_04) -> thử không xoay trước khi coi là xoay
    let rotated = f64(o + 34) !== 1, rot = rotated ? f64(o + 34) : 0, b = rotated ? o + 50 : o + 42;   // b = vị trí cao chữ
    let h = 0, n = 0, t0 = 0, s = '', ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      if (attempt === 1) { if (!(rotated && raw[o] === 0x0d && f64(o + 34) > 0 && f64(o + 34) <= 4)) break; rotated = false; rot = 0; b = o + 42; }
      if (rotated && !(Math.abs(rot) < 7)) continue;
      h = f64(b);
      if (!(h > 0 && h < 1e3)) continue;
      n = raw[b + 8] | (raw[b + 9] << 8); t0 = b + 10;
      if (n < 1 || n > 200 || t0 + n * 2 > L) continue;
      s = ''; ok = true;
      for (let i = 0; i < n; i++) {
        const c = raw[t0 + i * 2] | (raw[t0 + 1 + i * 2] << 8);
        if (c < 0x20 || (c >= 0xd800 && c < 0xe000) || c === 0xfffe || c === 0xffff) { ok = false; break; }
        s += String.fromCharCode(c);
      }
    }
    if (!ok) continue;
    out.push({ off: o + 1, end: t0 + n * 2, verts: new Float64Array([x, y, 0]), faces: new Int32Array(0), faceColors: null, text: { h, s, rot } });
    o = t0 + n * 2 - 1;
  }
  return out;
}

/* Ma trận trực giao: 3 double tịnh tiến + 9 double xoay (lưu theo hàng); world = Mᵀ·v + t.
 * Gọi onMatrix(offset, Matrix4) cho mỗi bản ghi tìm thấy. */
export function scanTransforms(raw: Uint8Array, start: number, onMatrix: (off: number, M: THREE.Matrix4) => void): void {
  const L = raw.length, { f64 } = views(raw);
  for (let o = Math.max(0, start); o + 96 <= L; o++) {
    // lọc nhanh: 9 số xoay phải có |x| ≤ 1 -> byte cao nhất (không dấu) của mỗi f64 ≤ 0x3F; phần lớn dữ liệu ngẫu nhiên (toạ độ ≥ 2, byte cao 0x40+) loại ngay ở đây
    if ((raw[o + 31] & 0x7f) > 0x3f || (raw[o + 39] & 0x7f) > 0x3f || (raw[o + 47] & 0x7f) > 0x3f) continue;
    // hàng 1 phải là vector đơn vị (loại vùng toàn số 0 và vùng dữ liệu pháp tuyến/UV) trước khi đọc tiếp — không cấp phát mảng
    const m0 = f64(o + 24), m1 = f64(o + 32), m2 = f64(o + 40);
    if (!(Math.abs(m0) <= 1.0000001 && Math.abs(m1) <= 1.0000001 && Math.abs(m2) <= 1.0000001)) continue;
    if (Math.abs(m0 * m0 + m1 * m1 + m2 * m2 - 1) > 1e-6) continue;
    const m3 = f64(o + 48), m4 = f64(o + 56), m5 = f64(o + 64);
    if (!(Math.abs(m3) <= 1.0000001 && Math.abs(m4) <= 1.0000001 && Math.abs(m5) <= 1.0000001)) continue;
    if (Math.abs(m3 * m3 + m4 * m4 + m5 * m5 - 1) > 1e-6) continue;
    const m6 = f64(o + 72), m7 = f64(o + 80), m8 = f64(o + 88);
    if (!(Math.abs(m6) <= 1.0000001 && Math.abs(m7) <= 1.0000001 && Math.abs(m8) <= 1.0000001)) continue;
    if (Math.abs(m6 * m6 + m7 * m7 + m8 * m8 - 1) > 1e-6) continue;
    if (Math.abs(m0 * m3 + m1 * m4 + m2 * m5) > 1e-6 || Math.abs(m0 * m6 + m1 * m7 + m2 * m8) > 1e-6 || Math.abs(m3 * m6 + m4 * m7 + m5 * m8) > 1e-6) continue;
    let t0 = f64(o), t1 = f64(o + 8), t2 = f64(o + 16);
    if (!(Number.isFinite(t0) && Number.isFinite(t1) && Number.isFinite(t2) && Math.abs(t0) < 1e11 && Math.abs(t1) < 1e11 && Math.abs(t2) < 1e11)) continue;
    // Byte header dính trước ma trận xoay 3x3 thuần (marker 12..08 giải mã thành float subnormal 10⁻²⁷⁰, 10⁻³⁰⁹):
    // đây là ma trận xoay cục bộ không có tịnh tiến riêng -> t = (0, 0, 0), vị trí thật bắt đầu từ o + 24.
    // Ngưỡng 1e-100 để không nhầm sai số làm tròn gần 0 (vd -2.5e-25 ở file_8) thành header.
    const isSubnormal = (t0 !== 0 && Math.abs(t0) < 1e-100) || (t1 !== 0 && Math.abs(t1) < 1e-100) || (t2 !== 0 && Math.abs(t2) < 1e-100);
    if (isSubnormal) { t0 = 0; t1 = 0; t2 = 0; }
    const M = new THREE.Matrix4().set(
      m0, m3, m6, t0,
      m1, m4, m7, t1,
      m2, m5, m8, t2,
      0, 0, 0, 1);
    onMatrix(isSubnormal ? o + 24 : o, M);
    o += 95;
  }
}

/**
 * Quét ma trận 4×4 (có thể mang hệ số scale ≠ 1) theo sau tiền tố `00 00 00 00 00 00 01 01`
 * trong một phạm vi hẹp [from, to) của luồng IFC (khi `scanTransforms` bỏ qua do chuẩn cột ≠ 1).
 * Nếu có nhiều ma trận lồng nhau trong cùng phạm vi (vd sub-entity cha giữ scale 0.1, sub-entity con giữ scale 6.817),
 * nhân dồn theo thứ tự xuất hiện (M1 * M2 * ...).
 */
export function scanScaledTransform(raw: Uint8Array, from: number, to: number): THREE.Matrix4 | null {
  const start = Math.max(0, from);
  const end = Math.min(raw.length - 104, to);
  if (end <= start) return null;
  const { f64 } = views(raw);
  let acc: THREE.Matrix4 | null = null;
  for (let i = start; i <= end; i++) {
    if (
      raw[i] !== 0 || raw[i + 1] !== 0 || raw[i + 2] !== 0 || raw[i + 3] !== 0 ||
      raw[i + 4] !== 0 || raw[i + 5] !== 0 || raw[i + 6] !== 1 || raw[i + 7] !== 1
    ) continue;
    const o = i + 8;
    const t0 = f64(o), t1 = f64(o + 8), t2 = f64(o + 16);
    if (!(Number.isFinite(t0) && Number.isFinite(t1) && Number.isFinite(t2) && Math.abs(t0) < 1e11 && Math.abs(t1) < 1e11 && Math.abs(t2) < 1e11)) continue;
    const m0 = f64(o + 24), m1 = f64(o + 32), m2 = f64(o + 40);
    const m3 = f64(o + 48), m4 = f64(o + 56), m5 = f64(o + 64);
    const m6 = f64(o + 72), m7 = f64(o + 80), m8 = f64(o + 88);
    if (!(Number.isFinite(m0) && Number.isFinite(m1) && Number.isFinite(m2) &&
          Number.isFinite(m3) && Number.isFinite(m4) && Number.isFinite(m5) &&
          Number.isFinite(m6) && Number.isFinite(m7) && Number.isFinite(m8))) continue;
    const n0 = Math.hypot(m0, m1, m2), n1 = Math.hypot(m3, m4, m5), n2 = Math.hypot(m6, m7, m8);
    if (!(n0 > 1e-4 && n0 < 1e4 && n1 > 1e-4 && n1 < 1e4 && n2 > 1e-4 && n2 < 1e4)) continue;
    const d01 = Math.abs(m0 * m3 + m1 * m4 + m2 * m5) / (n0 * n1);
    const d02 = Math.abs(m0 * m6 + m1 * m7 + m2 * m8) / (n0 * n2);
    const d12 = Math.abs(m3 * m6 + m4 * m7 + m5 * m8) / (n1 * n2);
    if (d01 > 1e-4 || d02 > 1e-4 || d12 > 1e-4) continue;
    const M = new THREE.Matrix4().set(
      m0, m3, m6, t0,
      m1, m4, m7, t1,
      m2, m5, m8, t2,
      0, 0, 0, 1,
    );
    acc = acc ? acc.multiply(M) : M;
    i += 103;
  }
  return acc;
}

/** Vị trí cuối cùng có key ≤ x trong mảng tăng dần, hoặc -1. */
export function lastLE<T>(arr: readonly T[], x: number, key: (v: T) => number): number {
  let lo = 0, hi = arr.length - 1, r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (key(arr[m]) <= x) { r = m; lo = m + 1; } else hi = m - 1;
  }
  return r;
}

export const identity = (x: number) => x;

/** Bảng extents trong metadata: ≥ 4 mục liên tiếp [u64 handle][u8 cờ 0..6][6 × f64 bbox min ≤ max], bước 57 byte.
 *  Đây là bbox world mà chính file ghi cho từng đối tượng — dùng để lấy handle của entity IFC (handle không nằm cạnh
 *  hình học) và để kiểm chứng parser. Port từ `.claude/tools/vsfx_probe.py extent_tables`. */
export function scanExtents(raw: Uint8Array): { h: number; bb: number[] }[] {
  const L = raw.length, { f64, u32 } = views(raw), out: { h: number; bb: number[] }[] = [];
  const ok = (o: number) => {
    if (o + 57 > L) return false;
    const h = u32(o);
    if (!h || h >= 0x10000000 || u32(o + 4) || raw[o + 8] > 6) return false;
    for (let i = 0; i < 6; i++) { const x = f64(o + 9 + i * 8); if (!Number.isFinite(x) || Math.abs(x) >= 1e11) return false; }
    for (let i = 0; i < 3; i++) if (f64(o + 9 + i * 8) > f64(o + 33 + i * 8) + 1e-9) return false;
    return true;
  };
  for (let o = 0; o + 57 * 4 <= L;) {
    if (raw[o + 4] | raw[o + 5] | raw[o + 6] | raw[o + 7]) { o++; continue; }   // ok(o) đòi u32(o + 4) = 0: loại nhanh theo byte
    if (ok(o) && ok(o + 57) && ok(o + 114) && ok(o + 171)) {
      while (ok(o)) {
        out.push({ h: u32(o), bb: [0, 1, 2, 3, 4, 5].map(i => f64(o + 9 + i * 8)) });
        o += 57;
      }
      continue;
    }
    o++;
  }
  return out;
}

/** Bản ghi mang handle nguồn (handle phần tử IFC / Element ID Revit): `01 01 00 00 00 [72|73] | 00×7 | 08 00 00 00 |
 *  u32 id`. Gặp trong node IFC (marker 40 10 11 … 72), ngay sau tên INSERT IFC, và trong bản ghi phần tử Revit (73).
 *  Trả theo thứ tự offset; `o` = offset byte đầu chữ ký. */
export function scanSourceRecords(raw: Uint8Array): { o: number; id: number }[] {
  const { u32 } = views(raw), out: { o: number; id: number }[] = [];
  const SIG = [1, 1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0];
  outer: for (let o = 0; o + 21 <= raw.length; o++) {
    for (let k = 0; k < SIG.length; k++) {
      const b = raw[o + k];
      if (SIG[k] < 0 ? b !== 0x72 && b !== 0x73 : b !== SIG[k]) continue outer;
    }
    out.push({ o, id: u32(o + 17) });
    o += 20;
  }
  return out;
}


/** Đa giác phẳng kind 0x13 (bản vẽ: ô tô màu phòng Revit, ô màu Room Legend). ĐO ĐƯỢC (A102):
 *  header thường `13 00 00 00 00 | 0C 00 00 00 00 | u32 cnt | cnt × (x,y,z f64)` hoặc có màu `13 00 00 01 01 00 [B G R] C2 00 | 0C …`;
 *  face list dạng THỨ BA: `u32 T | T × i32` = (n, i0..in-1)… (như dạng 0xFFFFFFFF nhưng mở đầu bằng T; ô vuông T=5, phòng 14 đỉnh T=15, phòng có lỗ…); header thường lưu màu tô ở đuôi sau face list:
 *  `04 11 | 00×9 | 59 40 (f64 100.0) | 00×4 | [B G R] C2 FF`. Chỉ trả shell có màu. */
export function scanFills(raw: Uint8Array): Shell[] {
  const out: Shell[] = [], L = raw.length, { f64, u32, i32 } = views(raw);
  for (let o = 0; o + 40 < L; o++) {
    if (raw[o] !== 0x13 || raw[o + 1] || raw[o + 2]) continue;
    let h: number, fill: number | undefined;
    if (!raw[o + 3] && !raw[o + 4]) h = o + 5;
    else if (raw[o + 3] === 1 && raw[o + 4] === 1 && !raw[o + 5] && raw[o + 9] === 0xc2 && !raw[o + 10]) { h = o + 11; fill = (raw[o + 8] << 16) | (raw[o + 7] << 8) | raw[o + 6]; }
    else continue;
    if (raw[h] !== 0x0c || raw[h + 1] || raw[h + 2] || raw[h + 3] || raw[h + 4]) continue;
    const cnt = u32(h + 5), s = h + 9;
    if (cnt < 3 || cnt > 5000 || s + cnt * 24 + 8 > L) continue;
    const v = new Float64Array(cnt * 3); let ok = true;
    for (let i = 0; i < cnt * 3; i++) { const x = f64(s + i * 8); if (!Number.isFinite(x) || Math.abs(x) > 1e7) { ok = false; break; } v[i] = x; }
    if (!ok) continue;
    const e = s + cnt * 24;
    const T = u32(e);
    if (T < 4 || T === 0xFFFFFFFF || e + 4 + T * 4 > L) continue;
    const faces = new Int32Array(T);
    for (let i = 0; i < T; i++) faces[i] = i32(e + 4 + i * 4);
    for (let p = 0; p < T && ok;) {   // (n, i0..in-1)…; n âm = lỗ của face trước
      const n = Math.abs(faces[p]);
      if (n < 3 || p + 1 + n > T) { ok = false; break; }
      for (let k = 1; k <= n; k++) if (faces[p + k] < 0 || faces[p + k] >= cnt) ok = false;
      p += 1 + n;
    }
    if (!ok) continue;
    const end = e + 4 + T * 4;
    if (fill === undefined) {
      for (let k = end, lim = Math.min(end + 80 + cnt * 2, L - 22); k < lim; k++) {
        if ((raw[k] === 8 || raw[k] === 0x13) && !raw[k + 1] && !raw[k + 2] && (raw[k + 5] === 0x0c || raw[k + 11] === 0x0c)) break;
        if (raw[k] === 4 && raw[k + 1] === 0x11 && raw[k + 11] === 0x59 && raw[k + 12] === 0x40 && !raw[k + 13] && !raw[k + 16] && raw[k + 20] === 0xc2 && raw[k + 21] === 0xff) { fill = (raw[k + 19] << 16) | (raw[k + 18] << 8) | raw[k + 17]; break; }
      }
    }
    if (fill === undefined) {   // màu ở bản ghi màu chuẩn ngay trước header: `0D 04|06 00 00 f1 f2 00 [B G R] C2` (ô Bath của Room Legend)
      for (let k = o - 8; k >= o - 34 && k >= 0; k--) {
        if (raw[k] === 0x0d && (raw[k + 1] === 4 || raw[k + 1] === 6) && !raw[k + 2] && !raw[k + 3] && !raw[k + 6] && raw[k + 10] === 0xc2) { const c = (raw[k + 9] << 16) | (raw[k + 8] << 8) | raw[k + 7]; if (c) fill = c; break; }
      }
    }
    if (fill === undefined) continue;
    out.push({ off: s, end, verts: v, faces, faceColors: null, fill });
    o = end - 1;
  }
  return out;
}
