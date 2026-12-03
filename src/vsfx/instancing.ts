/* Instancing (dùng chung lưới cho hình học lặp lại): tìm các instance có hình học LOCAL giống hệt nhau (cửa, ghế, bulông, phụ kiện ống…),
 * dựng hình học của mỗi mẫu MỘT lần trong hệ local, còn từng instance chỉ giữ một ma trận 4×4 (64 byte) + id đối tượng.
 * Main thread vẽ mỗi (mẫu × nhóm ô) bằng một InstancedMesh — thay vì "nướng" N bản sao toạ độ world vào chunk (file_14: 85 % số đỉnh là hình lặp).
 * Hình học mẫu dựng bằng chính buildMeshData (cùng nhận diện kính, tam giác hoá, lọc cạnh) nên hiển thị giống hệt đường nướng. */
import * as THREE from 'three';
import { buildMeshData, computeModelOrigin, entityIds, instanceBox, isAnnotationInstance, isDetail, modelScale } from './meshData';
import type { BuildOptions, Instance, MeshChunk, MeshData, ProtoChunk, ProtoGroup, VsfxModel } from './types';

/** số instance tối thiểu để tách thành mẫu (thấp: ưu tiên RAM trên iPad / điện thoại) */
export const INSTANCE_MIN = 4;
/** cạnh ô (mm) chia nhóm instance của một mẫu để vẫn cắt theo khung nhìn */
const GROUP_CELL_MM = 32000;
/** ô có ít instance hơn thì gộp vào nhóm "còn lại" của mẫu (tránh bùng số draw call) */
const GROUP_MIN = 16;
/** mẫu ít instance hơn thì không chia ô (một nhóm mỗi cờ chi tiết) */
const SPLIT_MIN = 128;
/** số đỉnh tiết kiệm tối thiểu ((số instance − 1) × số đỉnh mẫu) để đáng tách mẫu (thay đổi được để đo) */
export let MIN_SAVED_VERTS = Number((globalThis as { process?: { env?: Record<string, string> } }).process?.env?.MIN_SAVED ?? 500);

const byKeyVerts = (l: number[], model: VsfxModel) => model.instances[l[0]].parts.reduce((a, p) => a + p.shells.reduce((b, s) => b + s.verts.length / 3, 0), 0);

export interface ProtoPlan {
  /** chỉ số mẫu của từng instance; −1 = nướng vào chunk như cũ */
  protoOf: Int32Array;
  /** các instance của từng mẫu (thành viên đầu tiên là mẫu đại diện) */
  members: number[][];
  /** điểm neo local (đỉnh đầu tiên) của từng instance, 3 số mỗi instance: hình học mẫu = toạ độ local − neo, nên mọi instance dùng chung được kể cả khi file lưu toạ độ đã "nướng" */
  anchors: Float64Array;
}

/** Khoá băm hình học local của instance (màu/độ đục part + đỉnh tương đối so với neo, lượng tử 1e-4 + face + màu face). null = không tách (chú thích, chữ, đường, ma trận lật/suy biến…). */
function instanceKey(ins: Instance, anchors: Float64Array, i: number): string | null {
  if (isAnnotationInstance(ins) || ins.name === 'Grid' || ins.name.endsWith('::IfcSite')) return null;   // xem các xử lý riêng trong buildMeshData
  const e = ins.M.elements;
  // ma trận lật (định thức âm) đảo chiều tam giác + pháp tuyến kính: để đường nướng xử lý
  const det = e[0] * (e[5] * e[10] - e[6] * e[9]) - e[4] * (e[1] * e[10] - e[2] * e[9]) + e[8] * (e[1] * e[6] - e[2] * e[5]);
  if (!(det > 1e-12)) return null;
  let h1 = 0x811c9dc5 | 0, h2 = 0x9747b28c | 0, verts = 0;
  const mix = (x: number) => { h1 = Math.imul(h1 ^ x, 0x01000193); h2 = Math.imul(h2 ^ x, 0x5bd1e995); h2 ^= h2 >>> 15; };
  let ax = NaN, ay = 0, az = 0;
  for (const part of ins.parts) {
    mix(part.color); mix(part.opacity === undefined ? -1 : Math.round(part.opacity * 1e4)); mix(part.shells.length);
    for (const sh of part.shells) {
      if (sh.text || sh.line || sh.image || sh.circle || sh.textM) return null;
      const v = sh.verts, f = sh.faces, fc = sh.faceColors;
      if (v.length >= 3 && Number.isNaN(ax)) { ax = v[0]; ay = v[1]; az = v[2]; }
      mix(v.length); mix(sh.color ?? -1);
      for (let k = 0; k + 2 < v.length; k += 3) {
        mix(Math.round((v[k] - ax) * 1e4) | 0); mix(Math.round((v[k + 1] - ay) * 1e4) | 0); mix(Math.round((v[k + 2] - az) * 1e4) | 0);
      }
      mix(f.length);
      for (let k = 0; k < f.length; k++) mix(f[k]);
      if (fc) { mix(fc.length); for (let k = 0; k < fc.length; k++) mix(fc[k]); } else mix(-7);
      verts += v.length / 3;
    }
  }
  if (!verts) return null;
  anchors[i * 3] = ax; anchors[i * 3 + 1] = ay; anchors[i * 3 + 2] = az;
  return `${h1 >>> 0}.${h2 >>> 0}.${verts}`;
}

/** Nhóm các instance có hình học local giống hệt nhau (≥ INSTANCE_MIN). null = model không áp dụng (bản vẽ, màu debug, tắt). */
export function findPrototypes(model: VsfxModel, opts: BuildOptions): ProtoPlan | null {
  if (model.sheet || model.plan || opts.debugColors || opts.noInstancing) return null;
  const n = model.instances.length;
  const anchors = new Float64Array(n * 3);
  const byKey = new Map<string, number[]>();
  model.instances.forEach((ins, i) => {
    const k = instanceKey(ins, anchors, i);
    if (k === null) return;
    const l = byKey.get(k);
    if (l) l.push(i); else byKey.set(k, [i]);
  });
  const protoOf = new Int32Array(n).fill(-1);
  const members: number[][] = [];
  for (const l of byKey.values()) {
    // mẫu nhỏ ít lần lặp tiết kiệm không đáng một draw call (mặt + cạnh) riêng: nướng như cũ
    const verts = Number(byKeyVerts(l, model));
    if (l.length < INSTANCE_MIN || (l.length - 1) * verts < MIN_SAVED_VERTS) continue;
    for (const i of l) protoOf[i] = members.length;
    members.push(l);
  }
  return members.length ? { protoOf, members, anchors } : null;
}

/** Dựng hình học các mẫu (hệ local, không nén) + nhóm instance theo ô 32 m / cờ chi tiết. Mẫu không ra hình học nào thì trả các instance của nó về đường nướng (protoOf = −1). */
export function buildProtos(model: VsfxModel, plan: ProtoPlan, opts: BuildOptions, idOf: number[]): ProtoChunk[] {
  const { unitMM } = model;
  const [ox, oy, oz] = opts.origin ?? [0, 0, 0];
  const cell = GROUP_CELL_MM / (unitMM || 1);
  const out: ProtoChunk[] = [];
  const protoOpts: BuildOptions = { ...opts, quantEdges: false, noCells: true, detailSize: undefined, origin: [0, 0, 0] };
  plan.members.forEach(mem => {
    const rep = model.instances[mem[0]], A = plan.anchors;
    const synth = { parts: rep.parts, M: new THREE.Matrix4().makeTranslation(-A[mem[0] * 3], -A[mem[0] * 3 + 1], -A[mem[0] * 3 + 2]), name: rep.name } as Instance;
    const md = buildMeshData({ instances: [synth], unitMM, format: model.format } as VsfxModel, protoOpts, { base: 0, idOf: [0] });
    const parts: MeshChunk[] = md.chunks.filter(c => c.kind !== 'wire' && (c.positions.length || c.edges.length));
    if (!parts.length) { for (const i of mem) plan.protoOf[i] = -1; return; }

    // nhóm instance: ô 32 m theo tâm bbox (như chunk nướng), ô quá ít instance gộp vào nhóm "còn lại"
    const buckets = new Map<string, number[]>();
    for (const i of mem) {
      const ins = model.instances[i], box = instanceBox(ins);
      const detail = !!(box && opts.detailSize && isDetail(box, opts.detailSize));
      let key = 'all';
      if (box && mem.length >= SPLIT_MIN)
        key = `${Math.floor(((box[0] + box[3]) / 2 - ox) / cell)}_${Math.floor(((box[1] + box[4]) / 2 - oy) / cell)}_${Math.floor(((box[2] + box[5]) / 2 - oz) / cell)}`;
      key += detail ? 'd' : '';
      const l = buckets.get(key);
      if (l) l.push(i); else buckets.set(key, [i]);
    }
    const merged = new Map<string, number[]>();
    for (const [key, l] of buckets) {
      const k2 = l.length < GROUP_MIN ? (key.endsWith('d') ? 'restd' : 'rest') : key;
      const t = merged.get(k2);
      if (t) t.push(...l); else merged.set(k2, l);
    }
    const groups: ProtoGroup[] = [];
    for (const [key, l] of merged) {
      const matrices = new Float32Array(l.length * 16), ids = new Uint32Array(l.length);
      l.forEach((i, k) => {
        // W = M · T(neo) − origin: hình học mẫu (local − neo) -> toạ độ chunk
        const e = model.instances[i].M.elements, ax = A[i * 3], ay = A[i * 3 + 1], az = A[i * 3 + 2], o = k * 16;
        for (let j = 0; j < 12; j++) matrices[o + j] = e[j];
        matrices[o + 12] = e[0] * ax + e[4] * ay + e[8] * az + e[12] - ox;
        matrices[o + 13] = e[1] * ax + e[5] * ay + e[9] * az + e[13] - oy;
        matrices[o + 14] = e[2] * ax + e[6] * ay + e[10] * az + e[14] - oz;
        matrices[o + 15] = 1;
        ids[k] = idOf[i];
      });
      groups.push({ cell: key, ...(key.endsWith('d') ? { detail: true } : {}), matrices, entityIds: ids });
    }
    out.push({ parts, groups });
  });
  return out;
}

/** Chuẩn bị tuỳ chọn dùng chung cho đường nướng + mẫu: origin RTC và ngưỡng lọc cạnh tính trên CẢ model. */
export function sharedBuildOptions(model: VsfxModel, options: BuildOptions): BuildOptions {
  return {
    ...options,
    origin: options.origin ?? computeModelOrigin(model),
    minEdgeLenSq: options.minEdgeLenSq ?? modelScale(model.instances, model.unitMM).minEdgeLenSq,
  };
}

/** Dựng tuần tự có instancing: mẫu lặp -> `protos`, phần còn lại nướng vào chunk như cũ. */
export function buildMeshDataInstanced(model: VsfxModel, options: BuildOptions): MeshData {
  const plan = findPrototypes(model, options);
  if (!plan) return buildMeshData(model, options);
  const opts = sharedBuildOptions(model, options);
  const ids = entityIds(model.instances);
  const protos = buildProtos(model, plan, opts, ids.idOf);
  const indices: number[] = [];
  for (let i = 0; i < model.instances.length; i++) if (plan.protoOf[i] < 0) indices.push(i);
  const baked = buildMeshData({ ...model, instances: indices.map(i => model.instances[i]) }, opts, { base: 0, idOf: ids.idOf, indices });
  return { ...baked, entities: ids.names, handles: ids.handles, unselectable: ids.unselectable, origin: opts.origin, protos };
}
