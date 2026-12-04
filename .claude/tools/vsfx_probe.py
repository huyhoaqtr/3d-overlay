#!/usr/bin/env python3
"""Công cụ dò file .vsfx (ODA Visualize) dùng khi reverse-engineering / kiểm chứng parser.

Chỉ dùng thư viện chuẩn. Chạy với `python3 -I` (không nạp module lạ từ thư mục hiện tại).

    python3 -I .claude/tools/vsfx_probe.py decompress public/mp.vsfx /tmp/mp.bin
    python3 -I .claude/tools/vsfx_probe.py stats      public/mp.vsfx
    python3 -I .claude/tools/vsfx_probe.py extents    public/mp.vsfx --json /tmp/mp-extents.json
    python3 -I .claude/tools/vsfx_probe.py strings    public/revit.vsfx --top 60

`extents` trích các bảng [u64 handle][u8 flag][6 × f64 bbox] (bước 57 byte) nằm trong metadata.
Đây là "đáp án" để kiểm chứng: bbox world của từng entity/instance phải khớp một mục trong bảng
(sai số ≤ 0.01 đơn vị file). Xem .claude/memory/verification.md.
"""
import argparse
import collections
import json
import math
import re
import struct
import sys
import zlib


def decompress(data: bytes) -> bytes:
    """'VSFX' + header tới 0x75, sau đó các block [u32 len][zlib] -> nối lại."""
    if data[:4] != b'VSFX':
        raise SystemExit('Không phải file VSFX')
    pos, out = 0x75, []
    while pos + 4 <= len(data):
        cl = struct.unpack_from('<I', data, pos)[0]
        out.append(zlib.decompress(data[pos + 4:pos + 4 + cl]))
        pos += 4 + cl
    return b''.join(out)


def shells(raw: bytes):
    """Header 08 00 00 00 00 0C 00 [cờ] [cờ2∈{0,1}] 00 | u32 cnt | cnt×3 f64 | face list.
    Biến thể có thuộc tính (school.vsfx): 08 00 00 02 10 00 [u32 vật liệu] 00×4 01 00 [BGR] C2 00 | 0C 00 …"""
    L, out, pos = len(raw), [], 0
    pat = rb'\x08\x00\x00(?:\x00\x00|\x02\x10\x00.{4}\x00{4}\x01\x00.{3}\xc2\x00)\x0c\x00.[\x00\x01]\x00'
    for m in re.finditer(pat, raw, re.S):
        o = m.start()
        if o < pos:
            continue
        h = m.end() - 5                     # vị trí byte 0C
        cnt = struct.unpack_from('<I', raw, h + 5)[0]
        s = h + 9
        if not (1 <= cnt <= 500000) or s + cnt * 24 + 8 > L:
            continue
        v = struct.unpack_from('<%dd' % (cnt * 3), raw, s)
        if not all(math.isfinite(x) and abs(x) < 1e7 for x in v):
            continue
        e = s + cnt * 24
        a, T = struct.unpack_from('<2I', raw, e)
        if a == 0xFFFFFFFF:
            if T < 4 or e + 8 + T * 4 > L:
                continue
            w = struct.unpack_from('<%di' % T, raw, e + 8)
            p, ok = 0, True
            while p < T:
                n = abs(w[p])
                if n < 3 or p + 1 + n > T or any(not (0 <= w[p + k] < cnt) for k in range(1, n + 1)):
                    ok = False
                    break
                p += 1 + n
            if not ok:
                continue
            end = e + 8 + T * 4
        elif 3 <= a <= 64 and T > 0 and T % (a + 1) == 0:
            nf = T // (a + 1)
            idx = struct.unpack_from('<%dI' % (nf * a), raw, e + 8)
            if any(i >= cnt for i in idx):
                continue
            end = e + 8 + nf * a * 4
        else:
            continue
        out.append(dict(hdr=o, off=s, end=end, cnt=cnt, v=v))
        pos = end
    return out


def bbox(v):
    return [min(v[0::3]), min(v[1::3]), min(v[2::3]), max(v[0::3]), max(v[1::3]), max(v[2::3])]


def transforms(raw: bytes):
    """3 f64 tịnh tiến + 9 f64 xoay trực giao (lưu theo hàng). Chậm (quét từng byte)."""
    L, out, o = len(raw), [], 0
    while o + 96 <= L:
        m = struct.unpack_from('<9d', raw, o + 24)
        if all(abs(x) <= 1.0000001 for x in m):
            r = [m[0:3], m[3:6], m[6:9]]
            ok = all(abs(sum(x * x for x in r[i]) - 1) < 1e-6 for i in range(3)) and \
                all(abs(sum(a * b for a, b in zip(r[i], r[j]))) < 1e-6 for i in range(3) for j in range(i + 1, 3))
            t = struct.unpack_from('<3d', raw, o)
            if ok and all(math.isfinite(x) and abs(x) < 1e7 for x in t):
                out.append((o, t, m))
                o += 96
                continue
        o += 1
    return out


def extent_tables(raw: bytes, lo=0, hi=None):
    """Tìm các bảng extents: ≥4 mục liên tiếp [u64 handle][u8 flag 0..6][6 f64, min ≤ max]."""
    hi = hi or len(raw)

    def ok(o):
        if o + 57 > len(raw):
            return False
        h = struct.unpack_from('<Q', raw, o)[0]
        if not (0 < h < 0x10000000) or raw[o + 8] > 6:
            return False
        b = struct.unpack_from('<6d', raw, o + 9)
        return all(math.isfinite(x) and abs(x) < 1e7 for x in b) and all(b[i] <= b[i + 3] + 1e-9 for i in range(3))

    tables, o = [], lo
    while o < hi:
        if ok(o) and ok(o + 57) and ok(o + 114) and ok(o + 171):
            s = o
            while ok(o):
                o += 57
            tables.append((s, o))
            continue
        o += 1
    return tables


def table_entries(raw: bytes, s: int, e: int):
    return [(struct.unpack_from('<Q', raw, o)[0], raw[o + 8], struct.unpack_from('<6d', raw, o + 9))
            for o in range(s, e, 57)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('decompress', help='giải nén ra luồng nhị phân')
    p.add_argument('file'); p.add_argument('out')
    p = sub.add_parser('stats', help='số shell, bbox tổng, marker node IFC / bản ghi OdTv')
    p.add_argument('file'); p.add_argument('--transforms', action='store_true', help='đếm cả ma trận (chậm)')
    p = sub.add_parser('extents', help='trích bảng extents (handle + bbox)')
    p.add_argument('file'); p.add_argument('--json', help='ghi mọi mục ra JSON: [[handle, x0,y0,z0,x1,y1,z1], ...]')
    p.add_argument('--limit', type=int, default=3000000, help='chỉ quét metadata tới offset này (mặc định 3 MB)')
    p = sub.add_parser('strings', help='chuỗi UTF-16 phổ biến (tên class, vật liệu, đơn vị…)')
    p.add_argument('file'); p.add_argument('--top', type=int, default=40)
    a = ap.parse_args()

    raw = decompress(open(a.file, 'rb').read())
    if a.cmd == 'decompress':
        open(a.out, 'wb').write(raw)
        print(f'{len(raw)} byte -> {a.out}')
    elif a.cmd == 'stats':
        sh = shells(raw)
        bbs = [bbox(s['v']) for s in sh]
        print('giải nén:', len(raw), 'byte')
        print('shell:', len(sh))
        if bbs:
            print('bbox tổng:', [round(min(b[d] for b in bbs), 2) for d in range(3)],
                  [round(max(b[d + 3] for b in bbs), 2) for d in range(3)])
        print('marker node IFC (40 10 11 … 72):', len(re.findall(rb'\x40\x10\x11\x00\x00\x01\x01\x00\x00\x00\x72', raw)))
        print('bản ghi OdTv (50 00 11):', len(re.findall(rb'\x50\x00\x11', raw)))
        if a.transforms:
            print('ma trận trực giao:', len(transforms(raw)))
    elif a.cmd == 'extents':
        tabs = extent_tables(raw, 0, a.limit)
        allrows = []
        for s, e in tabs:
            rows = table_entries(raw, s, e)
            allrows += [[h] + [round(x, 4) for x in b] for h, _, b in rows]
            print(f'bảng @{s}: {len(rows)} mục')
        print('tổng:', len(allrows))
        if a.json:
            json.dump(allrows, open(a.json, 'w'), separators=(',', ':'))
            print('->', a.json)
    elif a.cmd == 'strings':
        c = collections.Counter(m.group().decode('utf-16le') for m in re.finditer(rb'(?:[\x20-\x7e]\x00){5,}', raw))
        for s, n in c.most_common(a.top):
            print(n, repr(s))


if __name__ == '__main__':
    sys.exit(main())
