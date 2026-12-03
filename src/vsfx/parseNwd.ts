/* Nhánh OdTv xuất từ Navisworks (.nwd/.nwc -> .vsfx qua ODA JobRunner; vd MP14-CTD-ZZ-ZZ-CM-GE-0002_250619.vsfx: mô hình liên kết
 * nhiều file Revit, 300 814 node, 106 931 lưới, luồng giải nén 2.87 GB). Suy ra từ dữ liệu, chưa có spec:
 *  - Node: bản ghi `40 00 11 00 00 01 01 00 00 00 7C | 00×7 | 08 00 00 00 | u32 ID nguồn` (7C — Revit là 73, IFC là 72), sau đó
 *    `0F 02 00 00 00 [u32 handle CHA]` (Revit dùng 0C 02). Handle riêng của node KHÔNG ghi trong bản ghi: node có con được ghi ngay
 *    trước con đầu tiên (thứ tự DFS) nên handle riêng = handle cha của bản ghi kế tiếp (khớp số con 172 811 / 173 117 node).
 *  - Tên + danh sách con: `C0 FF FF [u16 số ký tự] tên UTF-16 [u32 n] n × (12 00 00 00 00 08 00 00 00 00 [u64 handle con])`
 *    (Revit: cùng dạng nhưng tên rỗng). Node lá: `C0 FF FF [len] tên [u32 n]` rồi n hình học (shell 08 / đường 05).
 *  - Ma trận cục bộ `01 01 | tịnh tiến (3 f64) | 3×3 (9 f64)`: node có con -> ngay sau danh sách con (`00 00 01 01`);
 *    node lá -> 98 byte cuối bản ghi (sau hình học). 2 729 ma trận có tỉ lệ (không trực chuẩn) — scanTransforms bỏ qua.
 *    Lưới ở toạ độ CỤC BỘ của node lá: world = Π ma trận từ gốc xuống (file liên kết "*.rvt : n : location Internal" mang ma trận riêng).
 *  - Màu từng lưới: `0D 06 00 00 A1 00 00 [B G R] C2` ngay trước header shell (A1 = màu riêng; 20 … C0 = theo lớp -> kế thừa).
 *  - Đường thẳng: `05 00 00 01 01 00 [B G R] C2 00 | 0C 00 cờ cờ2 00 | u32 cnt | cnt × (x,y,z f64)` (226 000 đoạn 2 điểm).
 * Parser Revit (parseTv) không nhận ra các dạng trên: chỉ ~170/106 931 lưới có ma trận -> gần hết dồn về gốc toạ độ, mất màu, mất đường. */
import * as THREE from 'three';
import { lastLE, views } from './scan';
import { detectUnitMM } from './units';
import type { Instance, Shell, VsfxModel } from './types';

const SIG = [0x40, 0, 0x11, 0, 0, 1, 1, 0, 0, 0, 0x7c];
const isNode = (raw: Uint8Array, o: number) => {
  for (let k = 0; k < SIG.length; k++) if (raw[o + k] !== SIG[k]) return false;
  return true;
};

/** Nhận diện nhanh: ≥ 20 bản ghi node Navisworks trong 160 MB đầu (bản ghi đầu tiên của file mẫu nằm ở ~33 MB). */
export function looksLikeNwd(raw: Uint8Array): boolean {
  const lim = Math.min(raw.length - 64, 160 * 1024 * 1024);
  let n = 0;
  for (let o = raw.indexOf(0x7c, 10); o !== -1 && o < lim; o = raw.indexOf(0x7c, o + 1)) {
    if (!isNode(raw, o - 10)) continue;
    const b = o - 10;
    let par = false;
    for (let q = b + 11; q < b + 64; q++) if (raw[q] === 0x0f && raw[q + 1] === 2 && !raw[q + 2] && !raw[q + 3] && !raw[q + 4]) { par = true; break; }
    if (par && ++n >= 20) return true;
  }
  return false;
}

export interface NwdNode {
  o: number;
  end: number;
  par: number | null;
  /** handle riêng (chỉ biết khi node có con) */
  h: number | null;
  nKids: number;
  name: string;
  /** ID nguồn (u32 sau `08 00 00 00`) */
  src: number;
  M: THREE.Matrix4 | null;
}

function readMatrix(raw: Uint8Array, f64: (o: number) => number, q: number): THREE.Matrix4 | null {
  if (raw[q] !== 1 || raw[q + 1] !== 1 || q + 98 > raw.length) return null;
  const m: number[] = [];
  for (let k = 0; k < 12; k++) {
    const x = f64(q + 2 + k * 8);
    if (!Number.isFinite(x) || (x !== 0 && Math.abs(x) < 1e-200)) return null;
    m.push(x);
  }
  if (m.slice(0, 3).some(x => Math.abs(x) > 1e11) || m.slice(3).some(x => Math.abs(x) > 1e4)) return null;
  const [t0, t1, t2, a, b, c, d, e, f, g, h, i] = m;
  if (Math.abs(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)) < 1e-9) return null;
  // cùng quy ước với scanTransforms: 3 hàng lưu trong file là 3 CỘT của phần tuyến tính
  return new THREE.Matrix4().set(a, d, g, t0, b, e, h, t1, c, f, i, t2, 0, 0, 0, 1);
}

export function scanNwdNodes(raw: Uint8Array): NwdNode[] {
  const L = raw.length, { u32, f64 } = views(raw);
  const starts: number[] = [];
  for (let o = raw.indexOf(0x7c, 10); o !== -1; o = raw.indexOf(0x7c, o + 1)) if (isNode(raw, o - 10)) starts.push(o - 10);
  const nodes: NwdNode[] = starts.map((o, i) => readNode(raw, u32, f64, o, i + 1 < starts.length ? starts[i + 1] : L, true));
  for (let i = 0; i + 1 < nodes.length; i++) if (nodes[i].nKids) nodes[i].h = nodes[i + 1].par;
  return nodes;
}

/** Đọc bản ghi node bắt đầu ở `o`, kết thúc ở `end` (vị trí node kế; `endKnown` = false khi node kế nằm ngoài cửa sổ đang đọc —
 *  khi đó `end` = cuối cửa sổ, chỉ dùng làm giới hạn đọc và CHƯA đọc ma trận cuối bản ghi; streamNwd.ts đọc bù khi gặp node kế). */
function readNode(raw: Uint8Array, u32: (o: number) => number, f64: (o: number) => number, o: number, end: number, endKnown: boolean): NwdNode {
    let par: number | null = null;
    for (let q = o + 11; q < Math.min(o + 200, end - 9); q++)
      if (raw[q] === 0x0f && raw[q + 1] === 2 && !raw[q + 2] && !raw[q + 3] && !raw[q + 4]) { par = u32(q + 5); break; }
    let name = '', nKids = 0, kend = -1;
    for (let q = o + 11; q + 9 <= Math.min(end, o + 4000); q++) {
      if (raw[q] < 0xc0 || raw[q] > 0xc3 || raw[q + 1] !== 0xff || raw[q + 2] !== 0xff) continue;
      const len = raw[q + 3] | (raw[q + 4] << 8), p0 = q + 5 + len * 2;
      if (len > 1000 || p0 + 4 > end) continue;
      let s = '';
      for (let k = 0; k < len; k++) s += String.fromCharCode(raw[q + 5 + k * 2] | (raw[q + 6 + k * 2] << 8));
      name = s;
      const n = u32(p0);
      let p = p0 + 4;
      if (n >= 1 && n <= 1e6 && raw[p] === 0x12 && raw[p + 5] === 8) {
        for (let k = 0; k < n && p + 18 <= end && raw[p] === 0x12 && raw[p + 5] === 8; k++, p += 18) nKids++;
        kend = p;
      }
      break;
    }
    const M = (kend >= 0 ? readMatrix(raw, f64, kend + 2) : null) ?? (endKnown && end - 98 > o ? readMatrix(raw, f64, end - 98) : null);
    return { o, end, par, h: null, nKids, name, src: raw[o + 18] === 8 ? u32(o + 22) : 0, M };
}

/** Quét node Navisworks theo từng cửa sổ của luồng (không giữ cả luồng 2.7 GB). Gọi `scan` cho mỗi cửa sổ theo thứ tự, rồi `finish`. */
export class NwdNodeStream {
  readonly nodes: NwdNode[] = [];
  /** node cuối chưa biết điểm kết thúc (node kế nằm ở cửa sổ sau) */
  private open: NwdNode | null = null;

  /** `raw` = cửa sổ, `base` = vị trí tuyệt đối của raw[0]; nhận node bắt đầu trong [lo, hi); `eof` = cửa sổ chứa hết phần còn lại của luồng. */
  scan(raw: Uint8Array, base: number, lo: number, hi: number, eof: boolean) {
    const L = raw.length, { u32, f64 } = views(raw);
    const starts: number[] = [];
    for (let o = raw.indexOf(0x7c, Math.max(10, lo + 10)); o !== -1; o = raw.indexOf(0x7c, o + 1)) if (isNode(raw, o - 10)) starts.push(o - 10);
    for (let k = 0; k < starts.length && starts[k] < hi; k++) {
      const o = starts[k];
      this.close(raw, f64, base, o);
      const known = k + 1 < starts.length || eof;
      const end = k + 1 < starts.length ? starts[k + 1] : L;
      const n = readNode(raw, u32, f64, o, end, known);
      n.o += base; n.end += base;
      this.nodes.push(n);
      if (!known) this.open = n;
    }
  }

  /** Node đang mở kết thúc tại `o` (tương đối cửa sổ): ghi end và đọc bù ma trận ở 98 byte cuối bản ghi. */
  private close(raw: Uint8Array, f64: (o: number) => number, base: number, o: number) {
    const n = this.open;
    if (!n) return;
    this.open = null;
    n.end = base + o;
    if (!n.M && n.end - 98 > n.o && o - 98 >= 0) n.M = readMatrix(raw, f64, o - 98);
  }

  finish(): NwdNode[] {
    const nodes = this.nodes;
    for (let i = 0; i + 1 < nodes.length; i++) if (nodes[i].nKids) nodes[i].h = nodes[i + 1].par;
    return nodes;
  }
}

/** Đường thẳng của file Navisworks (xem đầu file): màu nằm ngay trong header. */
export function scanNwdLines(raw: Uint8Array): Shell[] {
  return scanNwdLinesRange(raw, 0, raw.length).lines;
}

/** Như scanNwdLines nhưng chỉ nhận bản ghi bắt đầu trong [lo, hi); `next` = vị trí quét tiếp (nhảy qua bản ghi vượt hi). */
export function scanNwdLinesRange(raw: Uint8Array, lo: number, hi: number): { lines: Shell[]; next: number } {
  const L = raw.length, { u32, f64 } = views(raw), out: Shell[] = [];
  let next = hi;
  for (let o = raw.indexOf(5, lo); o !== -1 && o < hi && o + 22 <= L; o = raw.indexOf(5, o + 1)) {
    if (raw[o + 1] || raw[o + 2] || raw[o + 3] !== 1 || raw[o + 4] !== 1 || raw[o + 5] || raw[o + 9] !== 0xc2 || raw[o + 10]) continue;
    const h = o + 11;
    if (raw[h] !== 0x0c || raw[h + 1] || raw[h + 3] > 1 || raw[h + 4]) continue;
    const cnt = u32(h + 5), s = h + 9;
    if (cnt < 2 || cnt > 100000 || s + cnt * 24 > L) continue;
    const v = new Float64Array(cnt * 3);
    let ok = true;
    for (let i = 0; i < cnt * 3; i++) {
      const x = f64(s + i * 8);
      if (!Number.isFinite(x) || Math.abs(x) > 1e7) { ok = false; break; }
      v[i] = x;
    }
    if (!ok) continue;
    out.push({ off: s, end: s + cnt * 24, verts: v, faces: new Int32Array(0), faceColors: null, line: true, color: (raw[o + 8] << 16) | (raw[o + 7] << 8) | raw[o + 6] });
    o = s + cnt * 24 - 1;
    next = Math.max(next, s + cnt * 24);
  }
  return { lines: out, next };
}

/** Màu riêng của lưới: `0D 06 00 00 A1 00 00 [B G R] C2 | FF FF [u16 len] tên [u32 n]` đứng trước header (byte 0C ở h) — khoảng
 *  cách tuỳ độ dài tên nên dò tới 600 byte, bắt buộc có `Cx FF FF` sau màu; -1 = theo lớp / không có. */
export function shellColor(raw: Uint8Array, h: number): number {
  for (let q = h - 18; q >= Math.max(0, h - 600); q--) {
    if (raw[q] !== 0x0d || raw[q + 1] !== 6 || raw[q + 2] || raw[q + 3] || raw[q + 6] || raw[q + 11] !== 0xff || raw[q + 12] !== 0xff) continue;
    if (raw[q + 4] === 0xa1 && raw[q + 10] === 0xc2) return (raw[q + 9] << 16) | (raw[q + 8] << 8) | raw[q + 7];
    return -1;
  }
  return -1;
}

const FILE_NODE = /\.(rvt|nwc|nwd|nwf|dwg|dxf|ifc|dgn|fbx|skp|3ds|rcp|rcs)\b/i;

/** `raw` = null khi đọc theo luồng (streamNwd.ts): khi đó `pre` phải có đủ nodes, lines, unitMM và colors (màu riêng của từng lưới, tính sẵn trong cửa sổ). */
export function parseNwd(raw: Uint8Array | null, meshShells: Shell[], pre?: { nodes?: NwdNode[]; lines?: Shell[]; unitMM?: number | null; colors?: Map<Shell, number> }): VsfxModel {
  const nodes = pre?.nodes ?? scanNwdNodes(raw!);
  const shells = [...meshShells, ...(pre?.lines ?? scanNwdLines(raw!))].sort((a, b) => a.off - b.off);
  const byH = new Map<number, number>();
  nodes.forEach((n, i) => { if (n.h != null && !byH.has(n.h)) byH.set(n.h, i); });
  const parentIdx = (i: number) => { const p = nodes[i].par; const j = p == null ? undefined : byH.get(p); return j !== undefined && j !== i ? j : -1; };

  // ma trận thế giới của từng node (nhân từ gốc xuống), nhớ theo chỉ số
  const world: (THREE.Matrix4 | undefined)[] = new Array(nodes.length);
  const ident = new THREE.Matrix4();
  const worldOf = (i: number): THREE.Matrix4 => {
    const chain: number[] = [];
    let x = i, base = ident;
    for (let d = 0; d < 200 && x >= 0; d++) {
      const w = world[x];
      if (w) { base = w; break; }
      chain.push(x);
      x = parentIdx(x);
    }
    for (let k = chain.length - 1; k >= 0; k--) {
      const n = nodes[chain[k]];
      base = n.M ? base.clone().multiply(n.M) : base;
      world[chain[k]] = base;
    }
    return base;
  };
  // đối tượng chọn được = node ngay dưới gốc, hoặc ngay dưới node "file liên kết" (*.rvt : … : location Internal)
  const objectOf = (i: number): number => {
    const chain: number[] = [];
    for (let x = i, d = 0; d < 200 && x >= 0; d++, x = parentIdx(x)) chain.push(x);
    chain.reverse();
    let k = 0;
    while (k + 1 < chain.length && FILE_NODE.test(nodes[chain[k]].name)) k++;
    return chain[k];
  };

  const instances: Instance[] = [];
  const groupIds = new Map<number, number>();
  let lastNode = -1, curColor = 0;
  for (const sh of shells) {
    const ni = lastLE(nodes, sh.off, n => n.o);
    if (ni !== lastNode) { lastNode = ni; curColor = 0; }
    let col: number;
    if (sh.line) col = sh.color ?? 0x0a0a0a;
    else {
      const c = pre?.colors ? (pre.colors.get(sh) ?? -1) : shellColor(raw!, sh.off - 9);
      if (c >= 0) curColor = c;
      col = c >= 0 ? c : curColor || 0xc8c8c8;
    }
    const M = ni >= 0 ? worldOf(ni) : ident;
    const obj = ni >= 0 ? objectOf(ni) : -1;
    let grp = groupIds.get(obj);
    if (grp === undefined) groupIds.set(obj, grp = groupIds.size);
    const last = instances[instances.length - 1];
    if (last && last.M === M && last.group === grp && last.parts[0].color === col) { last.parts[0].shells.push(sh); continue; }
    const on = obj >= 0 ? nodes[obj] : null;
    instances.push({
      parts: [{ color: col, shells: [sh] }], M, group: grp,
      name: on?.name || (ni >= 0 ? nodes[ni].name : '') || 'nwd',
      handle: on?.src ? String(on.src) : undefined,
      dbHandle: on?.h ?? undefined,
    });
  }
  const unitMM = (pre?.unitMM !== undefined ? pre.unitMM : detectUnitMM(raw!)) ?? 304.8;
  sortSpatially(instances, 16000 / unitMM);
  return {
    format: 'OdTv (Navisworks)', shells, instances, records: nodes.length, transforms: nodes.filter(n => n.M).length,
    inserts: 0, skipped: 0, unitMM,
  };
}

/** Sắp instance theo ô không gian (cùng cỡ ô 16 m với meshData) — thứ tự trong file đi theo cây node (mỗi file liên kết, mỗi loại đối tượng trải khắp công trình).
 *  Dựng lưới song song chia danh sách instance thành lát LIÊN TIẾP; nếu mỗi lát trải khắp công trình thì mỗi lát sinh chunk ở mọi ô và số draw call nhân theo
 *  số lát (MP14-CTD: 3 801 chunk thay vì ~700). Sắp theo ô thì mỗi lát gọn trong vài ô. Ổn định (giữ thứ tự cũ trong cùng ô); nhóm chọn (group) không đổi. */
function sortSpatially(instances: Instance[], cell: number) {
  const key = (ins: Instance) => {
    const sh = ins.parts[0]?.shells[0], e = ins.M.elements;
    if (!sh || sh.verts.length < 3) return [0, 0, 0];
    const [x, y, z] = sh.verts;
    return [e[2] * x + e[6] * y + e[10] * z + e[14], e[1] * x + e[5] * y + e[9] * z + e[13], e[0] * x + e[4] * y + e[8] * z + e[12]].map(w => Math.floor(w / cell));
  };
  const keyed = instances.map((ins, i) => ({ ins, i, k: key(ins) }));
  keyed.sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2] || a.i - b.i);
  keyed.forEach((x, i) => { instances[i] = x.ins; });
}
