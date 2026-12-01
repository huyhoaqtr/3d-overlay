/* Đơn vị: bản ghi [u32 số ký tự] tên (UTF-16) 02 00 00 00 viết-tắt, vd "Millimeters"/"mm", "Feet"/"ft". */
const UNITS: Record<string, number> = { Millimeters: 1, Centimeters: 10, Meters: 1000, Feet: 304.8, Inches: 25.4 };
const LABELS: Record<number, string> = { 1: 'mm', 10: 'cm', 1000: 'm', 304.8: 'feet', 25.4: 'inch' };

/** Số mm của 1 đơn vị file, hoặc null nếu file không có bản ghi đơn vị. */
export function detectUnitMM(raw: Uint8Array): number | null {
  for (const [name, mm] of Object.entries(UNITS)) {
    const n = name.length;
    const c0 = name.charCodeAt(0);
    outer: for (let q = 3; q + n * 2 + 4 <= raw.length; ) {
      q = raw.indexOf(c0, q + 1);   // tìm ký tự đầu bằng indexOf (nhanh hơn nhiều so với vòng JS trên 263 MB)
      if (q < 0 || q + n * 2 + 4 > raw.length) break;
      if (raw[q + 1]) continue;
      for (let k = 1; k < n; k++) if (raw[q + k * 2] !== name.charCodeAt(k) || raw[q + k * 2 + 1]) continue outer;
      const e = q + n * 2;
      if (raw[q - 4] === n && !raw[q - 3] && !raw[q - 2] && !raw[q - 1] &&
          raw[e] === 2 && !raw[e + 1] && !raw[e + 2] && !raw[e + 3]) return mm;
    }
  }
  return null;
}

export function unitLabel(mm: number): string {
  return LABELS[mm] ?? `${mm} mm`;
}

/** File IFC KHÔNG có bản ghi đơn vị (vd file_10.vsfx): suy từ bảng extents (bbox world của từng đối tượng, theo đơn vị file).
 *  Công trình mm luôn rộng hàng nghìn đơn vị; nếu cả mô hình chỉ rộng < 1 000 đơn vị thì không thể là mm (< 1 m) mà là MÉT
 *  (file_10: 315 × 42 × 15 đơn vị, các ô cửa 1.6 × 0.8 → mét). Không có bảng extents thì giữ mặc định mm. */
export function inferUnitMM(ext: { bb: number[] }[]): number {
  if (!ext.length) return 1;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  let used = 0;
  for (const { bb } of ext) {
    // scanExtents có thể nhặt nhầm vài mục rác (file_10: một mục toạ độ 5e9) — bỏ mục toạ độ ≥ 1e8 (không dùng 1e5 vì công trình mm như file_14 ở toạ độ 3e5)
    if (bb.some(v => !Number.isFinite(v) || Math.abs(v) >= 1e8)) continue;
    if (bb[3] - bb[0] <= 0 && bb[4] - bb[1] <= 0 && bb[5] - bb[2] <= 0) continue;
    used++;
    for (let i = 0; i < 3; i++) {
      if (bb[i] < mn[i]) mn[i] = bb[i];
      if (bb[3 + i] > mx[i]) mx[i] = bb[3 + i];
    }
  }
  if (!used) return 1;
  const size = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
  return size > 0 && size < 1000 ? 1000 : 1;
}
