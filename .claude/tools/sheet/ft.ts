import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
// ft <file> <chuỗi>: instance chứa chữ có chuỗi con đó (index, handle, ma trận, toạ độ chữ)
const [f, q] = process.argv.slice(2);
const buf = readFileSync(f); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw);
m.instances.forEach((ins: any, i: number) => ins.parts.forEach((p: any) => p.shells.forEach((sh: any) => { if (sh.text && sh.text.s.includes(q)) { const e = ins.M.elements; console.log('#' + i, 'h', ins.handle, JSON.stringify(sh.text.s), 'abs', !!sh.text.abs, 'xy', [...sh.verts].slice(0, 2).map((x: number) => +x.toFixed(2)), 'T', e[12].toFixed(2), e[13].toFixed(2), e[14].toFixed(2)); } })));
