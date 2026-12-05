import { readFileSync } from 'fs';
import { readStream } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/container';
import { parseRaw } from '/Users/huyhoang/workspace/3d-overlay/packages/vsfx-viewer/src/vsfx/parse';
const buf = readFileSync(process.argv[2]); const raw = await readStream(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const m: any = parseRaw(raw); const C = new Map<string, number>(); const WH = new Set<string>();
m.instances.forEach((ins: any) => { if (ins.paper) return; ins.parts.forEach((p: any) => p.shells.forEach((sh: any) => { if (!sh.line||sh.circle) return; const k=(p.color??-1).toString(16)+(p.byLayer?'L':''); C.set(k,(C.get(k)||0)+1); if ((p.color??0)===0xffffff) WH.add(String(ins.handle)); })); });
console.log([...C].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x.join(':')).join(' ')); console.log('white handles', WH.size, [...WH].slice(0,60).join(','));
