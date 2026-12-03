/* Đơn vị: bản ghi [u32 số ký tự] tên (UTF-16) 02 00 00 00 viết-tắt, vd "Millimeters"/"mm", "Feet"/"ft". */
const UNITS: Record<string, number> = { Millimeters: 1, Centimeters: 10, Meters: 1000, Feet: 304.8, Inches: 25.4 };
const LABELS: Record<number, string> = { 1: 'mm', 10: 'cm', 1000: 'm', 304.8: 'feet', 25.4: 'inch' };

/** Số mm của 1 đơn vị file, hoặc null nếu file không có bản ghi đơn vị. */
export function detectUnitMM(raw: Uint8Array): number | null {
  for (const [name, mm] of Object.entries(UNITS)) if (hasUnit(raw, name, 3, raw.length)) return mm;
  return null;
}

/** Có bản ghi đơn vị `name` bắt đầu (ký tự đầu) trong (lo, hi) không. */
function hasUnit(raw: Uint8Array, name: string, lo: number, hi: number): boolean {
  const n = name.length;
  const c0 = name.charCodeAt(0);
  outer: for (let q = lo; q + n * 2 + 4 <= raw.length; ) {
    q = raw.indexOf(c0, q + 1);   // tìm ký tự đầu bằng indexOf (nhanh hơn nhiều so với vòng JS trên 263 MB)
    if (q < 0 || q >= hi || q + n * 2 + 4 > raw.length) break;
    if (raw[q + 1]) continue;
    for (let k = 1; k < n; k++) if (raw[q + k * 2] !== name.charCodeAt(k) || raw[q + k * 2 + 1]) continue outer;
    const e = q + n * 2;
    if (raw[q - 4] === n && !raw[q - 3] && !raw[q - 2] && !raw[q - 1] &&
        raw[e] === 2 && !raw[e + 1] && !raw[e + 2] && !raw[e + 3]) return true;
  }
  return false;
}

/** Dò đơn vị theo từng cửa sổ của luồng (streamNwd.ts): cùng kết quả với detectUnitMM trên cả luồng (ưu tiên theo thứ tự UNITS, không theo vị trí). */
export class UnitStream {
  private found = new Set<string>();
  scan(raw: Uint8Array, lo: number, hi: number) {
    for (const name of Object.keys(UNITS)) if (!this.found.has(name) && hasUnit(raw, name, Math.max(3, lo - 1), hi)) this.found.add(name);
  }
  result(): number | null {
    for (const [name, mm] of Object.entries(UNITS)) if (this.found.has(name)) return mm;
    return null;
  }
}

export function unitLabel(mm: number): string {
  return LABELS[mm] ?? `${mm} mm`;
}

/** File IFC KHÔNG có bản ghi đơn vị (vd file_10.vsfx, file_12.vsfx): suy từ bảng extents (bbox của từng đối tượng, theo đơn vị file).
 *  Dùng phân vị 90% (p90) kích thước từng đối tượng để miễn nhiễm với vài mục rác toạ độ/kích thước lớn (vd file_12 có 8 mục rác ~2000–4800,
 *  file_10 có mục 5e9) lẫn công trình mm đặt ở toạ độ lớn (file_14 ở ~3e5). Hệ mét: p90 ~9–24; hệ mm: p90 hàng nghìn. */
export function inferUnitMM(ext: { bb: number[] }[]): number {
  if (!ext.length) return 1;
  const sizes: number[] = [];
  for (const { bb } of ext) {
    if (bb.some(v => !Number.isFinite(v) || Math.abs(v) >= 1e8)) continue;
    const s = Math.max(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]);
    if (s > 0) sizes.push(s);
  }
  if (!sizes.length) return 1;
  sizes.sort((a, b) => a - b);
  const p90 = sizes[Math.floor(sizes.length * 0.9)];
  return p90 < 500 ? 1000 : 1;
}
