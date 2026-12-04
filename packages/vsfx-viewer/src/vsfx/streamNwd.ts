/* Đọc file Navisworks (.vsfx từ .nwd/.nwc) THEO LUỒNG: giải nén từng cửa sổ (~176 MB) rồi quét ngay trong cửa sổ, không giữ cả luồng
 * giải nén (MP14-CTD-ZZ-ZZ-CM-GE-0002_250619.vsfx: file 575 MB -> luồng 2.7 GB; trước đây bước "đọc cấu trúc" giữ cùng lúc file + luồng + model
 * ≈ 4.7 GB -> iPad (Safari giết tab ~1.5–3 GB) tràn RAM ngay từ code cũ).
 * Đọc file từ Blob/File theo từng đoạn nên cũng không cần nạp nguyên file nén vào RAM.
 * Kết quả giống hệt parseRaw (nhánh parseNwd): mỗi bộ quét chỉ nhận bản ghi BẮT ĐẦU trong phần lõi của cửa sổ, được đọc tràn sang phần
 * nhìn trước (LOOK, lớn hơn bản ghi lớn nhất: shell ≤ 500 000 đỉnh ≈ 12 MB + face list), và giữ lại BACK byte phía sau cho các chỗ đọc lùi
 * (màu lưới dò lùi 600 byte, ma trận node ở 98 byte cuối bản ghi, độ dài tên đơn vị). Lưới gọn lại (compactShell) để model nhỏ hơn. */
import { inflate } from './container';
import { scanShellsRange } from './scan';
import { NwdNodeStream, parseNwd, scanNwdLinesRange, shellColor } from './parseNwd';
import { UnitStream } from './units';
import type { Shell, VsfxModel } from './types';

export interface ByteSource {
  size: number;
  read(off: number, len: number): Promise<Uint8Array>;
}

export function byteSource(x: Blob | ArrayBuffer): ByteSource {
  if (x instanceof ArrayBuffer) return { size: x.byteLength, read: async (o, l) => new Uint8Array(x, o, Math.max(0, Math.min(l, x.byteLength - o))) };
  return { size: x.size, read: async (o, l) => new Uint8Array(await x.slice(o, Math.min(x.size, o + l)).arrayBuffer()) };
}

/** Các block zlib đã giải nén, đúng thứ tự (giải nén song song theo lô; đọc file nén từng đoạn READ byte). */
async function* inflatedBlocks(src: ByteSource): AsyncGenerator<Uint8Array> {
  const READ = 8 * 1024 * 1024, BATCH = 64;
  const head = await src.read(0, 4);
  if (String.fromCharCode(...head) !== 'VSFX') throw new Error('Không phải file VSFX');
  let chunk = new Uint8Array(0), chunkOff = 0;
  const ensure = async (o: number, n: number) => {
    if (o >= chunkOff && o + n <= chunkOff + chunk.length) return;
    chunk = await src.read(o, Math.max(READ, n));
    chunkOff = o;
  };
  let pos = 0x75;
  while (pos + 4 <= src.size) {
    const batch: Promise<Uint8Array>[] = [];
    while (batch.length < BATCH && pos + 4 <= src.size) {
      await ensure(pos, 4);
      const p = pos - chunkOff, cl = (chunk[p] | (chunk[p + 1] << 8) | (chunk[p + 2] << 16) | (chunk[p + 3] << 24)) >>> 0;
      await ensure(pos + 4, cl);
      batch.push(inflate(chunk.subarray(pos + 4 - chunkOff, pos + 4 - chunkOff + cl)));   // inflate sao chép dữ liệu vào Blob ngay -> đổi chunk sau đó vẫn an toàn
      pos += 4 + cl;
    }
    for (const out of await Promise.all(batch)) yield out;
  }
}

/** Lưới gọn: đỉnh Float32 khi toạ độ đủ nhỏ (lưới Navisworks ở hệ CỤC BỘ của node; |x| < 2e5 -> sai số ≤ ~0.008 đơn vị file), face list Int16 khi ít đỉnh. */
function compactShell(sh: Shell) {
  const v = sh.verts;
  let big = false;
  for (let i = 0; i < v.length; i++) if (v[i] > 2e5 || v[i] < -2e5) { big = true; break; }
  if (!big) sh.verts = Float32Array.from(v);
  if (sh.faces.length && v.length / 3 <= 32767) sh.faces = Int16Array.from(sh.faces);
}

/**
 * Trả null nếu phần đầu luồng không phải Navisworks (`isNwd` nhận ≥ 160 MB đầu, hoặc cả luồng nếu ngắn hơn) — khi đó đọc theo cách cũ.
 * `onParse` gọi khi đã nhận diện xong (chuyển nhãn tiến độ sang bước đọc cấu trúc).
 */
export async function streamNwd(src: ByteSource, isNwd: (head: Uint8Array) => boolean, onParse?: () => void, compact = true): Promise<VsfxModel | null> {
  const BACK = 4096, CORE = 128 * 1024 * 1024, LOOK = 48 * 1024 * 1024;
  const buf = new Uint8Array(BACK + CORE + LOOK);
  const it = inflatedBlocks(src);
  let carry: Uint8Array | null = null;   // block chưa vừa chỗ trống của cửa sổ
  let base = 0, filled = 0, eof = false, first = true;
  let shellNext = 0, lineNext = 0, lo = 0;
  const meshShells: Shell[] = [], lines: Shell[] = [], colors = new Map<Shell, number>();
  const nodes = new NwdNodeStream(), units = new UnitStream();
  for (;;) {
    while (!eof) {
      if (!carry) { const r = await it.next(); if (r.done) { eof = true; break; } carry = r.value; }
      if (filled + carry.length > buf.length) break;
      buf.set(carry, filled); filled += carry.length; carry = null;
    }
    const win = buf.subarray(0, filled);
    if (first) {
      first = false;
      if (!isNwd(win)) return null;
      onParse?.();
    }
    const hi = eof ? filled : filled - LOOK;
    const rs = scanShellsRange(win, shellNext, hi);
    for (const sh of rs.shells) {
      colors.set(sh, shellColor(win, sh.off - 9));
      if (compact) compactShell(sh);
      sh.off += base; sh.end += base;
      meshShells.push(sh);
    }
    shellNext = rs.next;
    const rl = scanNwdLinesRange(win, lineNext, hi);
    for (const sh of rl.lines) { if (compact) compactShell(sh); sh.off += base; sh.end += base; lines.push(sh); }
    lineNext = rl.next;
    nodes.scan(win, base, lo, hi, eof);
    units.scan(win, lo, hi);
    if (eof) break;
    // trượt cửa sổ: giữ BACK byte trước hi + phần nhìn trước
    const shift = hi - BACK;
    buf.copyWithin(0, shift, filled);
    filled -= shift; base += shift;
    shellNext -= shift; lineNext -= shift; lo = BACK;
  }
  return parseNwd(null, meshShells, { nodes: nodes.finish(), lines, unitMM: units.result(), colors });
}
