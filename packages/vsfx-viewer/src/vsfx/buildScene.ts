/* Main thread: tạo Three.js object từ MeshData (worker đã triangulate, tính normal và cạnh). */
import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree, MeshBVH } from 'three-mesh-bvh';
import { RANGE_STRIDE } from './types';
import { isLowMemoryDevice } from './device';
import type { ChunkKind, ImageItem, MeshChunk, MeshData, TextItem } from './types';

// Raycast tăng tốc bằng BVH (mesh chưa có cây thì three tự rơi về duyệt từng tam giác).
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// Raycast mẫu lặp: InstancedMesh.raycast của three gọi BVH cho MỌI instance khi tia cắt cầu bao cả nhóm (ô 32 m: hàng nghìn instance)
// -> lọc trước bằng cầu bao từng instance (tâm/bán kính geometry mẫu × ma trận instance, không cấp phát), instance ẩn (ma trận 0) bỏ qua;
// firstHitOnly chỉ giữ giao điểm gần nhất.
const _irProbe = new THREE.Mesh();
const _irM = new THREE.Matrix4(), _irW = new THREE.Matrix4(), _irS = new THREE.Sphere(), _irC = new THREE.Vector3();
const _irHits: THREE.Intersection[] = [];
function instRaycast(this: THREE.InstancedMesh, raycaster: THREE.Raycaster, intersects: THREE.Intersection[]) {
  const geo = this.geometry, mw = this.matrixWorld;
  if (this.boundingSphere === null) this.computeBoundingSphere();
  _irS.copy(this.boundingSphere!).applyMatrix4(mw);
  if (!raycaster.ray.intersectsSphere(_irS)) return;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const bs = geo.boundingSphere!, a = this.instanceMatrix.array as Float32Array;
  const first = (raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly;
  _irProbe.geometry = geo; _irProbe.material = this.material;
  let best: THREE.Intersection | null = null;
  for (let i = 0; i < this.count; i++) {
    const o = i * 16;
    const sx = a[o] * a[o] + a[o + 1] * a[o + 1] + a[o + 2] * a[o + 2];
    const sy = a[o + 4] * a[o + 4] + a[o + 5] * a[o + 5] + a[o + 6] * a[o + 6];
    const sz = a[o + 8] * a[o + 8] + a[o + 9] * a[o + 9] + a[o + 10] * a[o + 10];
    const s2 = Math.max(sx, sy, sz);
    if (s2 === 0) continue;   // instance đang ẩn
    _irM.fromArray(a, o);
    _irC.copy(bs.center).applyMatrix4(_irM);
    _irS.center.copy(_irC); _irS.radius = bs.radius * Math.sqrt(s2);
    _irS.applyMatrix4(mw);
    if (!raycaster.ray.intersectsSphere(_irS)) continue;
    _irW.multiplyMatrices(mw, _irM);
    _irProbe.matrixWorld = _irW;
    _irProbe.raycast(raycaster, _irHits);
    for (const h of _irHits) {
      h.instanceId = i; h.object = this;
      if (!first) intersects.push(h);
      else if (!best || h.distance < best.distance) best = h;
    }
    _irHits.length = 0;
  }
  if (best) intersects.push(best);
}

const EDGE_COLOR = 0x2a2d33;
/** màu tô sáng cả model khi chọn tên file (overlay) */
const HIGHLIGHT_COLOR = 0xff9800;

/** Tham số hiển thị kính (file không lưu độ trong suốt; chỉnh theo ảnh tham chiếu). */
export const GLASS = {
  /** mức pha màu kính với trắng: 0 = giữ nguyên màu file, 1 = trắng */
  whiteMix: 0,
  /** độ đục của kính nhận bằng heuristic (file không lưu độ đục): 0 = trong hẳn, 1 = đặc */
  opacity: 0.1,
  /** hệ số nhân độ đục lưu trong file (1 = đúng giá trị file; 1 hơi xanh đậm so với viewer gốc ở mp.vsfx) */
  fileOpacityScale: 0.7,
  /** cường độ tự phát sáng cùng màu (giữ tông xanh khi nằm trong bóng) */
  emissive: 0,
};

/** Độ đục MỖI MẶT để nhìn xuyên tấm kính (hộp mỏng: 2 mặt lớn chồng nhau, DoubleSide + không ghi depth) ra đúng độ đục `a`
 *  lưu trong file: 1 − (1 − x)² = a. Trước đây co về 0.1 × a / 0.35 nên kính xanh 007fbf (a = 0.35) của mp.vsfx nhạt gần như trắng,
 *  lệch hẳn so với viewer gốc. */
const layerOpacity = (a: number) => Math.min(1, Math.max(0, 1 - Math.sqrt(1 - Math.min(1, a))));

/** Đoạn của một entity trong một batch (đơn vị: đỉnh). */
export interface PartRange {
  entity: number;
  vStart: number;
  vCount: number;
  eStart: number;
  eCount: number;
  iStart?: number;
  iCount?: number;
}

/** Một draw call đục/kính (mesh) + cạnh (lines) của cùng vật liệu, gộp mọi entity. */
export interface Batch {
  kind: ChunkKind;
  /** độ đục vật liệu trong file (−1 = không có); 0 = trong suốt 100% -> không nhận click */
  opacity: number;
  mesh: THREE.Mesh;
  lines: THREE.LineSegments;
  positions: Float32Array;
  edgePositions: Float32Array;
  /** nén Int16 (thiết bị ít RAM, model rất lớn): khi có thì positions / edgePositions rỗng — dùng `posRange` / `edgeRange` để giải nén */
  posQ: Int16Array | null;
  edgeQ: Int16Array | null;
  box: number[] | null;
  /** chỉ số tam giác / cạnh; ẩn một đoạn = ghi 0 (suy biến), hiện = ghi lại chính chỉ số. Tạo LAZY (ensureIndex) — hình học không index vẫn vẽ bình thường, chỉ ẩn/hiện và BVH mới cần
   *  (file_14: 92 + 48 MB RAM tiết kiệm lúc mở, quan trọng trên điện thoại) */
  vIndex: Uint32Array | Uint16Array | null;
  vIndexOrig?: Uint32Array | Uint16Array | null;
  /** index buffer cạnh dùng để VẼ: chỉ các đoạn còn hiện, dồn về đầu (+ drawRange). null = không ẩn gì, vẽ không index */
  eIndex: Uint32Array | null;
  /** index buffer mặt dùng để VẼ khi có đối tượng ẩn: các tam giác còn hiện dồn về đầu (+ drawRange) — GPU không phải duyệt hàng triệu tam giác suy biến
   *  khi cô lập. `vIndex` (giữ bố cục gốc, ẩn = 0) chỉ còn cho BVH / chọn. */
  drawIndex?: Uint32Array | Uint16Array | null;
  /** hình học chỉ để dựng BVH / raycast: chung thuộc tính position với mesh, index = `vIndex` (bố cục gốc) nên faceIndex vẫn khớp bảng range */
  pickGeo?: THREE.BufferGeometry;
  /** không còn tam giác / đoạn cạnh nào hiện (ẩn hết) -> tắt hẳn draw call */
  meshEmpty?: boolean;
  linesEmpty?: boolean;
  ranges: PartRange[];
  /** part của mẫu lặp: đoạn duy nhất (cả part) */
  range?: PartRange;
  bvh: boolean;
  /** chunk "chi tiết" (vật nhỏ / mảnh): có thể tạm ẩn khi đang điều hướng nếu khung nhìn vượt ngân sách (updateDetail) */
  detail?: boolean;
  /** part của mẫu lặp: hộp bao local [x0,y0,z0,x1,y1,z1] (tính lazy) */
  localBox?: number[];
  /** paging GPU: buffer WebGL của batch đang (được phép) nằm trên GPU; false = đã giải phóng, chờ tải lại khi vào khung nhìn */
  resident?: boolean;
  /** lần cuối batch nằm trong khung nhìn (performance.now) */
  lastSeen?: number;
  /** số mesh nắp mặt cắt đang dùng CHUNG buffer position của batch (sectionCaps): > 0 thì paging GPU không giải phóng batch */
  capPins?: number;
  /** WebGL2 occlusion query state */
  occQuery?: WebGLQuery | null;
  occPending?: boolean;
  occluded?: boolean;
}

function decodeInto(q: Int16Array, box: number[], start: number, count: number, out: Float32Array, outOff: number) {
  const bx = box[0], by = box[1], bz = box[2], sx = box[3] / 32767, sy = box[4] / 32767, sz = box[5] / 32767;
  for (let i = outOff, o = start * 3, end = outOff + count * 3; i < end; i += 3, o += 3) {
    out[i] = q[o] * sx + bx;
    out[i + 1] = q[o + 1] * sy + by;
    out[i + 2] = q[o + 2] * sz + bz;
  }
}
function decode(q: Int16Array, box: number[], start: number, count: number): Float32Array {
  const out = new Float32Array(count * 3);
  decodeInto(q, box, start, count, out, 0);
  return out;
}
/** Toạ độ cạnh [eStart, eStart+eCount) của batch (đỉnh liên tiếp, xyz, hệ chunk) — giải nén nếu lưu Int16. */
export function edgeRange(b: Batch, eStart: number, eCount: number): Float32Array {
  return b.edgeQ ? decode(b.edgeQ, b.box!, eStart, eCount) : b.edgePositions.subarray(eStart * 3, (eStart + eCount) * 3);
}
/** Chép trực tiếp toạ độ cạnh vào mảng đích (không cấp phát mảng tạm). */
export function copyEdgeRange(b: Batch, eStart: number, eCount: number, dst: Float32Array, dstOff: number) {
  if (b.edgeQ) decodeInto(b.edgeQ, b.box!, eStart, eCount, dst, dstOff);
  else dst.set(b.edgePositions.subarray(eStart * 3, (eStart + eCount) * 3), dstOff);
}
/** Toạ độ đỉnh mặt [vStart, vStart+vCount) của batch — giải nén nếu lưu Int16. */
export function posRange(b: Batch, vStart: number, vCount: number): Float32Array {
  return b.posQ ? decode(b.posQ, b.box!, vStart, vCount) : b.positions.subarray(vStart * 3, (vStart + vCount) * 3);
}
/** Chép trực tiếp toạ độ đỉnh mặt vào mảng đích (không cấp phát mảng tạm). */
export function copyPosRange(b: Batch, vStart: number, vCount: number, dst: Float32Array, dstOff: number) {
  if (b.posQ) decodeInto(b.posQ, b.box!, vStart, vCount, dst, dstOff);
  else dst.set(b.positions.subarray(vStart * 3, (vStart + vCount) * 3), dstOff);
}

/** Một nhóm instance của mẫu lặp (instancing): mỗi part của mẫu một InstancedMesh + một LineSegments instanced, tất cả dùng CHUNG buffer ma trận. */
export interface InstGroup {
  /** part của mẫu (toạ độ LOCAL của mẫu, không nén; dùng chung giữa các nhóm của cùng mẫu) — không nằm trong `batches` */
  parts: Batch[];
  meshes: THREE.InstancedMesh[];
  lines: THREE.LineSegments[];
  /** ma trận đang vẽ (ẩn = toàn 0, bung = gốc + offset) */
  attr: THREE.InstancedBufferAttribute;
  /** ma trận gốc (local mẫu -> toạ độ chunk) */
  orig: Float32Array;
  entityIds: Uint32Array;
  detail?: boolean;
  /** cầu bao (toạ độ chunk) của cả nhóm ở vị trí gốc */
  sphere: THREE.Sphere;
  /** mọi instance đều đang ẩn -> tắt hẳn draw call */
  empty?: boolean;
  /** bán kính boundingBox local của 1 instance mẫu (dùng cho LOD theo kích thước màn hình) */
  protoRadius?: number;
  /** LOD hộp bao 12 tam giác dùng chung `attr` (tạo lười khi bật instancedLod) */
  lodMesh?: THREE.InstancedMesh;
  lodActive?: boolean;
}

/** Đoạn hình học của một entity: đoạn trong batch nướng, hoặc (có `inst`) cả part của mẫu đặt bằng ma trận instance `inst.index` của nhóm. */
export interface EntityPart {
  batch: Batch;
  range: PartRange;
  inst?: { group: InstGroup; index: number };
}

const _pm = new THREE.Matrix4();
/** Ma trận GỐC (chưa ẩn / bung) của instance (dùng chung một Matrix4 tạm), hoặc null với đoạn nướng. */
export function partMatrix(p: EntityPart, out: THREE.Matrix4 = _pm): THREE.Matrix4 | null {
  return p.inst ? out.fromArray(p.inst.group.orig, p.inst.index * 16) : null;
}
function xformInPlace(a: Float32Array, from: number, to: number, m: THREE.Matrix4) {
  const e = m.elements;
  for (let i = from; i < to; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    a[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    a[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    a[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
}
/** Số đỉnh tam giác (không index) của đoạn. */
export function triVertCount(range: PartRange): number {
  return range.iCount ?? range.vCount;
}
/** Chép đỉnh các tam giác (không index, hệ `model.group`) của đoạn vào `dst` từ `offset` (số float). Đoạn instance đã nhân ma trận gốc. */
export function copyPartTris(p: EntityPart, dst: Float32Array, offset: number) {
  const { batch, range } = p;
  if (range.iCount === undefined || !batch.vIndex) copyPosRange(batch, range.vStart, range.vCount, dst, offset);
  else {
    const idx = batch.vIndexOrig ?? batch.vIndex;
    const iStart = range.iStart!, iCount = range.iCount;
    if (batch.posQ && batch.box) {
      const q = batch.posQ, b = batch.box, sx = b[3] / 32767, sy = b[4] / 32767, sz = b[5] / 32767;
      for (let k = 0; k < iCount; k++) {
        const vi = idx[iStart + k] * 3, o = offset + k * 3;
        dst[o] = q[vi] * sx + b[0]; dst[o + 1] = q[vi + 1] * sy + b[1]; dst[o + 2] = q[vi + 2] * sz + b[2];
      }
    } else {
      const ps = batch.positions;
      for (let k = 0; k < iCount; k++) {
        const vi = idx[iStart + k] * 3, o = offset + k * 3;
        dst[o] = ps[vi]; dst[o + 1] = ps[vi + 1]; dst[o + 2] = ps[vi + 2];
      }
    }
  }
  const m = partMatrix(p);
  if (m) xformInPlace(dst, offset, offset + triVertCount(range) * 3, m);
}
/** Tam giác (không index, hệ `model.group`) của đoạn, cộng thêm offset bung nếu có. */
export function partTris(p: EntityPart, off?: [number, number, number] | null): Float32Array {
  const out = new Float32Array(triVertCount(p.range) * 3);
  copyPartTris(p, out, 0);
  if (off) for (let i = 0; i < out.length; i += 3) { out[i] += off[0]; out[i + 1] += off[1]; out[i + 2] += off[2]; }
  return out;
}
/** Chép toạ độ cạnh (hệ `model.group`) của đoạn vào `dst`. */
export function copyPartEdges(p: EntityPart, dst: Float32Array, offset: number) {
  copyEdgeRange(p.batch, p.range.eStart, p.range.eCount, dst, offset);
  const m = partMatrix(p);
  if (m) xformInPlace(dst, offset, offset + p.range.eCount * 3, m);
}
/** Đỉnh mặt (hệ `model.group`) của đoạn — với batch indexed là các đỉnh riêng của đoạn. Có thể là view vào buffer gốc: KHÔNG ghi vào. */
export function partVerts(p: EntityPart): Float32Array {
  const m = partMatrix(p);
  const v = posRange(p.batch, p.range.vStart, p.range.vCount);
  if (!m) return v;
  const out = v.slice();
  xformInPlace(out, 0, out.length, m);
  return out;
}
/** Toạ độ cạnh (hệ `model.group`) của đoạn. Có thể là view vào buffer gốc: KHÔNG ghi vào. */
export function partEdges(p: EntityPart): Float32Array {
  const m = partMatrix(p);
  const v = edgeRange(p.batch, p.range.eStart, p.range.eCount);
  if (!m) return v;
  const out = v.slice();
  xformInPlace(out, 0, out.length, m);
  return out;
}

/** Hộp bao (hệ chunk / local mẫu) của một đoạn nướng — đọc min/max thẳng trên Int16 khi nén. */
function rangeBox(batch: Batch, range: PartRange, mn: number[], mx: number[]) {
  const useV = batch.kind !== 'wire' && range.vCount > 0;
  const q = useV ? batch.posQ : batch.edgeQ;
  const from = (useV ? range.vStart : range.eStart) * 3;
  const to = from + (useV ? range.vCount : range.eCount) * 3;
  if (q && batch.box) {
    let qx0 = 32767, qy0 = 32767, qz0 = 32767, qx1 = -32768, qy1 = -32768, qz1 = -32768;
    for (let i = from; i < to; i += 3) {
      const x = q[i], y = q[i + 1], z = q[i + 2];
      if (x < qx0) qx0 = x; if (x > qx1) qx1 = x;
      if (y < qy0) qy0 = y; if (y > qy1) qy1 = y;
      if (z < qz0) qz0 = z; if (z > qz1) qz1 = z;
    }
    if (qx0 > qx1) return;
    const b = batch.box;
    const x0 = (qx0 / 32767) * b[3] + b[0], x1 = (qx1 / 32767) * b[3] + b[0];
    const y0 = (qy0 / 32767) * b[4] + b[1], y1 = (qy1 / 32767) * b[4] + b[1];
    const z0 = (qz0 / 32767) * b[5] + b[2], z1 = (qz1 / 32767) * b[5] + b[2];
    if (x0 < mn[0]) mn[0] = x0; if (x1 > mx[0]) mx[0] = x1;
    if (y0 < mn[1]) mn[1] = y0; if (y1 > mx[1]) mx[1] = y1;
    if (z0 < mn[2]) mn[2] = z0; if (z1 > mx[2]) mx[2] = z1;
  } else {
    const arr = useV ? batch.positions : batch.edgePositions;
    for (let i = from; i < to; i += 3) {
      const x = arr[i], y = arr[i + 1], z = arr[i + 2];
      if (x < mn[0]) mn[0] = x; if (x > mx[0]) mx[0] = x;
      if (y < mn[1]) mn[1] = y; if (y > mx[1]) mx[1] = y;
      if (z < mn[2]) mn[2] = z; if (z > mx[2]) mx[2] = z;
    }
  }
}
const _bmn = [0, 0, 0], _bmx = [0, 0, 0];
/** Mở rộng hộp [mn, mx] (hệ `model.group`, vị trí gốc) bởi đoạn `p`. Đoạn instance: 8 góc hộp local của part mẫu qua ma trận instance. */
export function expandPartBox(p: EntityPart, mn: number[], mx: number[]) {
  const m = partMatrix(p);
  if (!m) { rangeBox(p.batch, p.range, mn, mx); return; }
  const b = p.batch;
  if (!b.localBox) {
    _bmn[0] = _bmn[1] = _bmn[2] = Infinity; _bmx[0] = _bmx[1] = _bmx[2] = -Infinity;
    rangeBox(b, p.range, _bmn, _bmx);
    b.localBox = [..._bmn, ..._bmx];
  }
  const lb = b.localBox, e = m.elements;
  if (!(lb[0] <= lb[3])) return;
  for (let c = 0; c < 8; c++) {
    const x = c & 1 ? lb[3] : lb[0], y = c & 2 ? lb[4] : lb[1], z = c & 4 ? lb[5] : lb[2];
    const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    if (wx < mn[0]) mn[0] = wx; if (wx > mx[0]) mx[0] = wx;
    if (wy < mn[1]) mn[1] = wy; if (wy > mx[1]) mx[1] = wy;
    if (wz < mn[2]) mn[2] = wz; if (wz > mx[2]) mx[2] = wz;
  }
}

/* Scene dựng từ MeshData: số draw call = số vật liệu. Giữ bảng entity -> các đoạn để chọn/ẩn/cô lập
 * mà không đụng tới geometry (chỉ ghi lại index buffer). */
export class SceneModel {
  readonly group = new THREE.Group();
  readonly batches: Batch[] = [];
  readonly entityNames: string[];
  /** handle trong file của từng đối tượng ('0x245'…) — ID hiển thị */
  readonly entityHandles: string[];
  readonly parts = new Map<number, EntityPart[]>();
  readonly unselectable = new Set<number>();
  private hidden = new Set<number>();
  /** đối tượng gốc đã bị thay bằng bản chỉnh sửa / bị xoá trong phiên Modify (không bị showAll mở lại) */
  private superseded = new Set<number>();
  private warmTimer: number | null = null;
  private disposed = false;
  private onTextureReady?: () => void;

  constructor(data: MeshData, onTextureReady?: () => void) {
    this.onTextureReady = onTextureReady;
    this.entityNames = data.entities;
    this.entityHandles = data.handles;
    if (data.unselectable) for (const id of data.unselectable) this.unselectable.add(id);
    const mats = new Map<string, THREE.Material>();
    const is2d = !!(data.sheet || data.plan);
    const edgeMat = new THREE.LineBasicMaterial({ color: is2d ? 0x0a0a0a : EDGE_COLOR, transparent: !is2d, opacity: is2d ? 1 : 0.7, depthWrite: false });
    const glassEdge = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 0.4, depthWrite: false });
    this.edgeMat = edgeMat;
    this.glassEdgeMat = glassEdge;
    this.mats = [edgeMat, glassEdge];

    // Đường gấp khúc (kiểu 05): vẽ bằng màu riêng của file, hoặc gộp theo vertexColors
    const wireMats = new Map<number, THREE.LineBasicMaterial>();
    const wireMat = (color: number) => {
      let m = wireMats.get(color);
      if (!m) { m = new THREE.LineBasicMaterial({ color }); wireMats.set(color, m); this.mats.push(m); }
      return m;
    };
    let wireVertexMat: THREE.LineBasicMaterial | null = null;
    const getWireVertexMat = () => {
      if (!wireVertexMat) { wireVertexMat = new THREE.LineBasicMaterial({ vertexColors: true }); this.mats.push(wireVertexMat); }
      return wireVertexMat;
    };

    // inst = vật liệu riêng cho InstancedMesh: three dựng biến thể shader instancing theo đối tượng, dùng chung một vật liệu cho cả mesh thường lẫn instanced
    // thì mỗi lần đổi loại đối tượng phải đổi program (chậm) — tách vật liệu cho mỗi loại.
    const getMat = (kind: string, color: number, opacity: number, inst = false): THREE.Material => {
      const key = (kind === 'faceCol' ? kind : `${kind}:${color}:${opacity}`) + (inst ? ':i' : '');
      let m = mats.get(key);
      if (!m) {
        if (kind === 'glass' && (data.sheet || data.plan)) {   // bản vẽ: kính tô phẳng xanh nhạt (màu meshData đã đặt), không chiếu sáng
          m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.6, depthWrite: false });
        } else if (kind === 'glass') {
          // Kính xanh nhạt bán trong suốt: giữ tông màu của file (pha một ít trắng), thêm emissive
          // cùng màu để kính không bị xám khi nằm trong bóng; opacity < 1 -> vẫn lờ mờ thấy bên trong.
          const tint = new THREE.Color(color).lerp(new THREE.Color(0xffffff), GLASS.whiteMix);
          m = new THREE.MeshStandardMaterial({
            color: tint, emissive: tint.clone().multiplyScalar(GLASS.emissive), side: THREE.DoubleSide,
            transparent: true, opacity: opacity >= 0 ? layerOpacity(opacity * GLASS.fileOpacityScale) : GLASS.opacity, roughness: .3, metalness: 0, depthWrite: false,
          });
        } else if (data.sheet || data.plan)   // bản vẽ: không chiếu sáng — tô phẳng đúng màu như nét in
          m = new THREE.MeshBasicMaterial({
            ...(kind === 'faceCol' ? { vertexColors: true } : { color }), side: THREE.DoubleSide,
            polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4,
            ...(data.flat2d ? { depthWrite: false } : {}),
          });
        else
          m = new THREE.MeshLambertMaterial({
            ...(kind === 'faceCol' ? { vertexColors: true } : { color }),
            side: THREE.DoubleSide, flatShading: true,
            polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
          });
        mats.set(key, m);
        this.mats.push(m);
      }
      return m;
    };

    for (const c of data.chunks) {
      const wire = c.kind === 'wire';
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', c.positionsQ ? new THREE.BufferAttribute(c.positionsQ, 3, true) : new THREE.BufferAttribute(c.positions, 3));
      if (c.normals.length) g.setAttribute('normal', new THREE.BufferAttribute(c.normals, 3));   // chỉ kính có (vật liệu đặc flatShading không đọc normal)
      if (!wire && c.colors) g.setAttribute('color', new THREE.BufferAttribute(c.colors, 3, !(c.colors instanceof Float32Array)));
      if (!wire && c.indices) g.setIndex(new THREE.BufferAttribute(c.indices, 1));
      if (!wire) g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, wire ? edgeMat : getMat(c.kind, c.color, c.opacity));
      if (c.kind === 'glass') mesh.renderOrder = 1;
      if (wire) mesh.visible = false;      // không có mặt, chỉ có đoạn thẳng

      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', c.edgesQ ? new THREE.BufferAttribute(c.edgesQ, 3, true) : new THREE.BufferAttribute(c.edges, 3));
      if (wire && c.colors) eg.setAttribute('color', new THREE.BufferAttribute(c.colors, 3, !(c.colors instanceof Float32Array)));
      if (c.edges.length || c.edgesQ?.length) eg.computeBoundingSphere();   // noEdges (thiết bị ít RAM, model rất lớn): hình học cạnh rỗng
      const lines = new THREE.LineSegments(eg, wire ? (c.colors ? getWireVertexMat() : wireMat(c.color)) : c.kind === 'glass' ? glassEdge : edgeMat);
      if (is2d && !wire) lines.renderOrder = c.kind === 'glass' ? 2 : 1;
      lines.name = 'edges';
      if (c.box) {   // nén Int16 chuẩn hoá: ma trận riêng đưa [-1,1] về toạ độ chunk (BVH/raycast đọc qua getX nên tự giải chuẩn hoá, ray đổi về hệ local bằng ma trận này)
        const b = c.box;
        for (const o of c.positionsQ ? [lines, mesh] : [lines]) {   // kính giữ positions Float32 (chỉ cạnh nén) nên mesh không có ma trận
          o.matrix.makeScale(b[3], b[4], b[5]).setPosition(b[0], b[1], b[2]); o.matrixWorldNeedsUpdate = true;
        }
      }
      if (!wire) lines.raycast = () => { };        // chỉ chọn theo mặt, không theo cạnh (đường dữ liệu kiểu 05 thì chọn được)

      const ranges: PartRange[] = [];
      for (let k = 0, rIdx = 0; k < c.ranges.length; k += RANGE_STRIDE, rIdx++)
        ranges.push({
          entity: c.ranges[k], vStart: c.ranges[k + 1], vCount: c.ranges[k + 2], eStart: c.ranges[k + 3], eCount: c.ranges[k + 4],
          ...(c.triRanges ? { iStart: c.triRanges[rIdx * 2], iCount: c.triRanges[rIdx * 2 + 1] } : {}),
        });

      const batch: Batch = { detail: c.detail, kind: c.kind, opacity: c.opacity, mesh, lines, positions: c.positions, edgePositions: c.edges, posQ: c.positionsQ ?? null, edgeQ: c.edgesQ ?? null, box: c.box ?? null, vIndex: c.indices ?? null, eIndex: null, ranges, bvh: false };
      for (const range of ranges) {
        const list = this.parts.get(range.entity);
        if (list) list.push({ batch, range }); else this.parts.set(range.entity, [{ batch, range }]);
      }
      this.batches.push(batch);
      this.group.add(mesh, lines);
    }
    if (data.protos?.length) {
      // Cạnh instanced: LineSegments + InstancedBufferGeometry, đọc thuộc tính instanceMatrix của đối tượng (WebGLBindingStates) khi bật USE_INSTANCING
      const instEdge = edgeMat.clone(), instGlassEdge = glassEdge.clone();
      instEdge.defines = { USE_INSTANCING: '' }; instGlassEdge.defines = { USE_INSTANCING: '' };
      this.instEdgeMat = instEdge; this.instGlassEdgeMat = instGlassEdge;
      this.mats.push(instEdge, instGlassEdge);
      for (const pc of data.protos) {
        const parts = pc.parts.map(c => protoBatch(c));
        for (const pg of pc.groups) {
          const n = pg.entityIds.length;
          const attr = new THREE.InstancedBufferAttribute(pg.matrices.slice(), 16);
          const g: InstGroup = { parts, meshes: [], lines: [], attr, orig: pg.matrices, entityIds: pg.entityIds, detail: pg.detail, sphere: new THREE.Sphere() };
          const box = new THREE.Box3();
          for (const pb of parts) {
            const im = new THREE.InstancedMesh(pb.mesh.geometry, getMat(pb.kind, pb.mesh.userData.color, pb.opacity, true), n);
            im.instanceMatrix = attr;
            im.raycast = instRaycast;
            im.computeBoundingSphere(); im.computeBoundingBox();
            if (pb.kind === 'glass') im.renderOrder = 1;
            box.union(im.boundingBox!);
            const lg = new THREE.InstancedBufferGeometry();
            lg.setAttribute('position', pb.lines.geometry.getAttribute('position'));
            lg.instanceCount = n;
            lg.boundingSphere = im.boundingSphere!.clone();
            lg.boundingBox = im.boundingBox!.clone();
            const ln = new THREE.LineSegments(lg, pb.kind === 'glass' ? instGlassEdge : instEdge);
            (ln as unknown as { instanceMatrix: THREE.InstancedBufferAttribute }).instanceMatrix = attr;
            ln.name = 'edges';
            ln.raycast = () => { };
            if (!pb.range!.eCount) ln.visible = false;
            g.meshes.push(im); g.lines.push(ln);
            this.instMeshOf.set(im, g);
            this.group.add(im, ln);
          }
          box.getBoundingSphere(g.sphere);
          for (let i = 0; i < n; i++) {
            const id = pg.entityIds[i];
            let list = this.parts.get(id);
            if (!list) this.parts.set(id, list = []);
            for (const pb of parts) list.push({ batch: pb, range: pb.range!, inst: { group: g, index: i } });
          }
          this.instGroups.push(g);
        }
      }
    }
    this.addTexts(data.texts);
    this.addImages(data.images ?? []);
    if (data.origin) {
      this.group.position.set(data.origin[0], data.origin[1], data.origin[2]);
      this.group.updateMatrix();
    }
    // Model đứng yên so với root: không cần cập nhật ma trận mỗi khung hình
    this.group.traverse(o => { o.matrixAutoUpdate = false; });
  }

  private textures: THREE.Texture[] = [];
  private textMeshes = new Map<number, THREE.Mesh[]>();
  /** các nhóm instance của mẫu lặp (instancing) */
  readonly instGroups: InstGroup[] = [];
  /** InstancedMesh -> nhóm của nó (tra khi raycast) */
  readonly instMeshOf = new Map<THREE.Object3D, InstGroup>();
  private instEdgeMat: THREE.LineBasicMaterial | null = null;
  private instGlassEdgeMat: THREE.LineBasicMaterial | null = null;

  /** Ảnh bitmap của file bản vẽ (logo khung tên): mỗi ảnh một mặt phẳng dán DataTexture. Dữ liệu BGR 24-bit, hàng đầu tiên = hàng DƯỚI CÙNG
   *  (đúng quy ước hàng đầu của texture WebGL, không cần lật); đổi sang RGBA, bỏ phần căn 4 byte cuối mỗi hàng. */
  private addImages(images: ImageItem[]) {
    for (const im of images) {
      const rgba = new Uint8Array(im.w * im.h * 4);
      for (let y = 0; y < im.h; y++) {
        for (let x = 0, s = y * im.stride, d = y * im.w * 4; x < im.w; x++, s += 3, d += 4) {
          rgba[d] = im.bgr[s + 2]; rgba[d + 1] = im.bgr[s + 1]; rgba[d + 2] = im.bgr[s]; rgba[d + 3] = 255;
        }
      }
      const tex = new THREE.DataTexture(rgba, im.w, im.h, THREE.RGBAFormat);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({ map: tex, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      // vẽ TRƯỚC đường / chữ (ảnh không ghi depth): nét chú thích nằm trên ảnh vẫn hiện, như ODA (111_sheet_01: cung dẫn đỏ đi qua ảnh chú giải)
      mesh.renderOrder = -1;
      mesh.raycast = () => { };
      const ax = new THREE.Vector3(...im.ax), ay = new THREE.Vector3(...im.ay);
      const az = new THREE.Vector3().crossVectors(ax, ay).normalize();
      const o = new THREE.Vector3(...im.origin).addScaledVector(ax, 0.5).addScaledVector(ay, 0.5);   // tâm mặt phẳng 1×1
      mesh.matrix.makeBasis(ax, ay, az).setPosition(o);
      this.textures.push(tex);
      this.mats.push(mat);
      this.group.add(mesh);
      let list = this.textMeshes.get(im.entity);
      if (!list) this.textMeshes.set(im.entity, list = []);
      list.push(mesh);
    }
  }

  /** Chữ của file bản vẽ: mỗi dòng một mặt phẳng dán texture canvas. Gốc chữ canh trái, đường cơ sở; chiều cao Revit = chiều cao
   *  chữ hoa (≈ 0.716 em). Đặt trực tiếp ma trận vì mọi nút con tắt matrixAutoUpdate. */
  private addTexts(texts: TextItem[]) {
    if (!texts.length) return;
    const PX = 128, CAP = 0.716;   // px / em trong canvas
    const font = `${PX}px "Noto Sans JP", Arial, Helvetica, sans-serif`;
    const items: { t: TextItem; cv: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; mesh: THREE.Mesh }[] = [];

    const drawItem = (t: TextItem, cv: HTMLCanvasElement, g: CanvasRenderingContext2D, mesh: THREE.Mesh) => {
      const em = t.height / CAP;
      const gExt = g as CanvasRenderingContext2D & { letterSpacing?: string };
      g.font = font;
      gExt.letterSpacing = '-0.04em';
      const w = Math.max(8, Math.ceil(g.measureText(t.text).width) + 8);
      cv.width = w; cv.height = Math.ceil(PX * 1.5);
      g.font = font;                       // đặt kích thước canvas xoá trạng thái -> đặt lại
      gExt.letterSpacing = '-0.04em';
      g.fillStyle = '#' + t.color.toString(16).padStart(6, '0');
      g.textBaseline = 'alphabetic';
      g.fillText(t.text, 4, PX * 1.15);
      // phẳng 1×1, tâm ở giữa -> đổi về góc dưới-trái: rộng w/PX em, cao 1.5 em; đường cơ sở cách đáy 0.35 em (1.5 − 1.15)
      const H = 1.5 * em;
      // đoạn chữ liền sau cùng dòng (fitTextRuns): ép ngang phần chữ (không tính lề 4 px) để không đè lên đoạn kế tiếp
      const ink = ((w - 8) / PX) * em, sx = t.maxWidth && ink > t.maxWidth ? t.maxWidth / ink : 1;
      const W = (w / PX) * em * sx;
      const ax = new THREE.Vector3(...t.ax), ay = new THREE.Vector3(...t.ay), az = new THREE.Vector3().crossVectors(ax, ay);
      const o = new THREE.Vector3(...t.origin)
        .addScaledVector(ax, t.center ? -W / 2 : -4 / PX * em * sx).addScaledVector(ay, -0.35 * em)   // góc dưới-trái của canvas
        .addScaledVector(ax, W / 2).addScaledVector(ay, H / 2);              // tâm mặt phẳng
      mesh.matrix.makeBasis(ax.multiplyScalar(W), ay.multiplyScalar(H), az).setPosition(o);
    };

    for (const t of texts) {
      const cv = document.createElement('canvas'), g = cv.getContext('2d');
      if (!g) continue;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const geo = new THREE.PlaneGeometry(1, 1);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 2;
      mesh.raycast = () => { };
      drawItem(t, cv, g, mesh);
      this.textures.push(tex);
      this.mats.push(mat);
      this.group.add(mesh);
      let list = this.textMeshes.get(t.entity);
      if (!list) this.textMeshes.set(t.entity, list = []);
      list.push(mesh);
      items.push({ t, cv, g, tex, mesh });
    }

    // Webfont (Noto Sans JP) tải lazy theo unicode-range: kích hoạt load đúng các subset đang dùng rồi vẽ lại canvas khi xong
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fonts || !items.length) return;
    const chars = new Set<string>();
    for (const { t } of items) for (const ch of t.text) chars.add(ch);
    const sample = [...chars].join('');
    if (!sample) return;
    fonts.load(`${PX}px "Noto Sans JP"`, sample).then(loaded => {
      if (this.disposed || !loaded.length) return;
      for (const it of items) {
        drawItem(it.t, it.cv, it.g, it.mesh);
        it.tex.dispose();            // canvas đổi kích thước sau khi webfont tải: bỏ texture GPU cũ (kích thước cố định) để tạo lại, tránh chữ bị cắt/lặp đuôi
        it.tex.needsUpdate = true;
      }
      this.onTextureReady?.();
    }).catch(() => { });
  }

  private mats: THREE.Material[] = [];

  /** gán môi trường (phản chiếu / ánh sáng môi trường) cho vật liệu PBR của model — hiện chỉ kính. Không dùng
   *  scene.environment vì từ three r16x nó áp cả cho MeshLambertMaterial làm tường, sàn sáng bệch. */
  setEnvironment(env: THREE.Texture | null) {
    for (const m of this.mats) {
      if (m instanceof THREE.MeshStandardMaterial && m.envMap !== env) {
        m.envMap = env;
        m.needsUpdate = true;
      }
    }
  }

  private edgeMat!: THREE.LineBasicMaterial;
  private glassEdgeMat!: THREE.LineBasicMaterial;
  private highlighted = false;
  private saved = new Map<THREE.Material, THREE.Color>();

  /** Tô sáng cả model (overlay: chọn tên file). Chỉnh trực tiếp vật liệu riêng của model này: mặt pha phát sáng cam,
   *  cạnh đổi màu cam; tắt thì trả lại màu cũ. Không tạo thêm geometry nên dùng được cả với model rất lớn. */
  setHighlight(on: boolean) {
    if (on === this.highlighted) return;
    this.highlighted = on;
    const hl = new THREE.Color(HIGHLIGHT_COLOR);
    for (const m of this.mats) {
      const target = (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshLambertMaterial)
        ? m.emissive
        : m instanceof THREE.LineBasicMaterial ? m.color : null;
      if (!target) continue;
      if (on) {
        this.saved.set(m, target.clone());
        if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshLambertMaterial) target.lerp(hl, 0.55); else target.copy(hl);
      } else {
        const c = this.saved.get(m);
        if (c) target.copy(c);
      }
    }
    if (!on) this.saved.clear();
  }

  private edgesOn = true;
  private interacting = false;
  private hideEdgesOnInteract = false;
  private instancedLodOn = false;
  private lodCheckedAt = 0;
  private occlusionOn = false;
  private occGl: WebGL2RenderingContext | null = null;
  private occScene: THREE.Scene | null = null;
  private occMesh: THREE.Mesh | null = null;
  private progressiveRestoring = false;
  private adaptiveBudget = 8_000_000;
  /** chunk chi tiết đang tạm ẩn (chỉ trong lúc điều hướng) */
  private droppedDetail = new Set<Batch | InstGroup>();
  private detailCheckedAt = 0;
  private readonly _frustum = new THREE.Frustum();
  private readonly _pv = new THREE.Matrix4();
  private readonly _sphere = new THREE.Sphere();
  /** model có chunk "chi tiết" -> có thể giảm tải khi điều hướng */
  get hasDetail(): boolean { return this.batches.some(b => b.detail) || this.instGroups.some(g => g.detail); }

  /** Ngân sách khi điều hướng: tổng tam giác + đoạn cạnh của các chunk TRONG khung nhìn. Đo trên laptop (MP14-CTD…_250619.vsfx): ~27 FPS khi xoay
   *  với ~21 triệu tam giác + ~1 triệu cạnh không phải chi tiết -> 8 triệu giữ dư địa; dưới ngân sách thì không ẩn gì. */
  static DETAIL_BUDGET = 8_000_000;

  // ---- Paging GPU theo khung nhìn: buffer WebGL của chunk nướng ra khỏi khung nhìn lâu được giải phóng khi tổng vượt ngân sách
  // (iPad: RAM chung CPU–GPU, Safari giết tab ~1–1.5 GB), vào lại khung nhìn thì tải lên dần (chunk gần trước, giới hạn MB mỗi khung hình
  // để không khựng). Dữ liệu CPU giữ nguyên nên chọn / đo / mặt cắt / BVH không đổi; three tự tải lại geometry đã dispose khi vẽ lần sau.
  /** ngân sách bộ nhớ GPU (byte) cho chunk nướng của TẤT CẢ model đang hiện (viewer chia đều cho các lớp) */
  static GPU_BUDGET = (isLowMemoryDevice() ? 256 : 1536) * 1024 * 1024;
  /** tối đa số byte tải lên GPU mỗi khung hình khi chunk quay lại khung nhìn */
  static UPLOAD_PER_FRAME = (isLowMemoryDevice() ? 24 : 96) * 1024 * 1024;
  /** chunk phải ra khỏi khung nhìn ít nhất bấy nhiêu ms mới bị giải phóng (tránh tải đi tải lại khi xoay qua lại) */
  static EVICT_AFTER_MS = 1500;
  private residentBytesCache = 0;

  private static gpuBytes(b: Batch): number {
    let n = 0;
    for (const g of [b.mesh.geometry, b.lines.geometry]) {
      for (const k in g.attributes) n += (g.attributes[k] as THREE.BufferAttribute).array.byteLength;
      const idx = g.getIndex();
      if (idx) n += idx.array.byteLength;
    }
    return n;
  }

  /** Byte GPU (ước tính) của các chunk nướng đang được phép nằm trên GPU — gỡ lỗi / đo. */
  get residentBytes(): number { return this.residentBytesCache; }

  /** Gọi mỗi khung hình (trước khi vẽ): đánh dấu chunk trong khung nhìn, tải lên dần chunk vừa quay lại, giải phóng chunk ngoài khung nhìn khi vượt `budget`.
   *  Trả true nếu còn chunk trong khung nhìn chưa tải (viewer cần vẽ thêm khung hình). `visible` = lớp đang hiện. */
  updateResidency(camera: THREE.Camera, visible: boolean, budget = SceneModel.GPU_BUDGET): boolean {
    const now = performance.now();
    const all = visible && this.explodeApplied !== 0;   // đang bung: cầu bao không còn đúng -> coi mọi chunk là cần
    if (visible && !all) {
      camera.updateMatrixWorld();
      this.group.updateMatrixWorld();
      this._pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(this._pv);
    }
    const eye = visible ? camera.getWorldPosition(new THREE.Vector3()) : null;
    const want: { b: Batch; d: number }[] = [];
    let resident = 0, changed = false;
    for (const b of this.batches) {
      if (b.resident === undefined) b.resident = true;   // mới dựng: three chỉ tải khi vẽ, chunk ngoài khung nhìn thực ra chưa lên GPU
      const obj = b.kind === 'wire' ? b.lines : b.mesh, bs = obj.geometry.boundingSphere;
      let inView = all;
      if (visible && !all && bs) {
        this._sphere.copy(bs).applyMatrix4(obj.matrixWorld);
        inView = this._frustum.intersectsSphere(this._sphere);
      }
      if (inView) {
        b.lastSeen = now;
        if (!b.resident) want.push({ b, d: bs && eye ? this._sphere.copy(bs).applyMatrix4(obj.matrixWorld).distanceToPoint(eye) : 0 });
      }
      if (b.resident) resident += SceneModel.gpuBytes(b);
    }
    // tải lên dần: gần camera trước
    want.sort((p, q) => p.d - q.d);
    let spent = 0, pending = 0;
    for (const { b } of want) {
      const n = SceneModel.gpuBytes(b);
      if (spent > 0 && spent + n > SceneModel.UPLOAD_PER_FRAME) { pending++; continue; }
      b.resident = true; spent += n; resident += n; changed = true;
    }
    // vượt ngân sách: giải phóng chunk ngoài khung nhìn, lâu không thấy nhất trước
    if (resident > budget) {
      const cand = this.batches.filter(b => b.resident && !b.capPins && now - (b.lastSeen ?? 0) >= SceneModel.EVICT_AFTER_MS)
        .sort((p, q) => (p.lastSeen ?? 0) - (q.lastSeen ?? 0));
      for (const b of cand) {
        if (resident <= budget * 0.9) break;
        resident -= SceneModel.gpuBytes(b);
        b.mesh.geometry.dispose();   // xoá buffer WebGL (attribute + index); BufferGeometry + mảng CPU còn nguyên để tải lại
        b.lines.geometry.dispose();
        b.resident = false; changed = true;
      }
    }
    this.residentBytesCache = resident;
    if (changed) this.applyVisibility();
    return pending > 0;
  }

  setEdgesVisible(visible: boolean) {
    this.edgesOn = visible;
    this.applyVisibility();
  }

  /** Đang xoay / pan / zoom (model rất lớn, kiểu "drop-out" của Navisworks): ẩn tạm chunk chi tiết, cạnh và đối tượng rất nhỏ trên màn hình để giữ FPS;
   *  dừng tay thì hiện lại đầy đủ (hoặc hiện dần từng nhịp nếu bật progressiveRendering). */
  setInteracting(
    on: boolean,
    camera?: THREE.Camera,
    opts?: {
      smallFeatureCulling?: boolean;
      smallFeatureMinPx?: number;
      hideEdgesOnInteract?: boolean;
      viewportHeight?: number;
      progressiveRendering?: boolean;
      frameBudgetMs?: number;
      lastRenderMs?: number;
    },
  ) {
    const hideEdges = on && !!opts?.hideEdgesOnInteract;
    const smallCull = !!opts?.smallFeatureCulling;
    const prog = !!opts?.progressiveRendering;
    if (!on) {
      if (!this.interacting) return;
      this.interacting = false;
      this.hideEdgesOnInteract = false;
      if (prog && this.droppedDetail.size > 0) {
        this.progressiveRestoring = true;
      } else {
        this.progressiveRestoring = false;
        this.droppedDetail.clear();
      }
      this.applyVisibility();
      return;
    }
    this.progressiveRestoring = false;
    if (!this.hasDetail && !smallCull && !hideEdges && !prog) return;
    const edgeChanged = hideEdges !== this.hideEdgesOnInteract;
    this.hideEdgesOnInteract = hideEdges;
    if (!this.interacting) {
      this.interacting = true;
      if (camera && (this.hasDetail || smallCull || prog)) {
        this.detailCheckedAt = 0;
        this.updateDetail(camera, opts);
      } else if (edgeChanged) {
        this.applyVisibility();
      }
      return;
    }
    if (edgeChanged) this.applyVisibility();
  }

  /** Hiện dần lại các chunk đã tạm ẩn sau khi dừng tương tác (progressive refinement). Trả `true` nếu còn chunk chờ hiện ở frame sau. */
  stepProgressiveRestore(budgetTris = 2_000_000): boolean {
    if (!this.progressiveRestoring || this.interacting) return false;
    if (!this.droppedDetail.size) { this.progressiveRestoring = false; return false; }
    let restored = 0;
    for (const item of [...this.droppedDetail]) {
      this.droppedDetail.delete(item);
      restored += 'mesh' in item ? this.costOf(item) : this.instCost(item);
      if (restored >= budgetTris) break;
    }
    if (!this.droppedDetail.size) this.progressiveRestoring = false;
    this.applyVisibility();
    return this.droppedDetail.size > 0;
  }

  /** Gọi liên tục trong lúc điều hướng (tự giới hạn ~8 lần/giây): ẩn chunk nhỏ hơn `smallFeatureMinPx` và vượt ngân sách tam giác. */
  updateDetail(
    camera: THREE.Camera,
    opts?: {
      smallFeatureCulling?: boolean;
      smallFeatureMinPx?: number;
      hideEdgesOnInteract?: boolean;
      viewportHeight?: number;
      progressiveRendering?: boolean;
      frameBudgetMs?: number;
      lastRenderMs?: number;
    },
  ) {
    if (!this.interacting) return;
    if (opts?.hideEdgesOnInteract !== undefined) this.hideEdgesOnInteract = !!opts.hideEdgesOnInteract;
    const smallCull = !!opts?.smallFeatureCulling;
    const prog = !!opts?.progressiveRendering;
    if (!this.hasDetail && !smallCull && !prog) return;
    const now = performance.now();
    if (now - this.detailCheckedAt < 120) return;
    this.detailCheckedAt = now;
    if (prog) {
      const targetMs = opts?.frameBudgetMs ?? 16;
      const lastMs = opts?.lastRenderMs ?? 0;
      if (lastMs > targetMs) this.adaptiveBudget = Math.max(200_000, this.adaptiveBudget * 0.72);
      else if (lastMs > 0 && lastMs < targetMs * 0.65) this.adaptiveBudget = Math.min(SceneModel.DETAIL_BUDGET, this.adaptiveBudget * 1.15);
    } else {
      this.adaptiveBudget = SceneModel.DETAIL_BUDGET;
    }
    camera.updateMatrixWorld();
    this.group.updateMatrixWorld();
    this._pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._pv);
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const minPx = opts?.smallFeatureMinPx ?? 3;
    const vpH = opts?.viewportHeight || 800;
    const persp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? (camera as THREE.PerspectiveCamera) : null;
    const ortho = !persp && (camera as THREE.OrthographicCamera).isOrthographicCamera ? (camera as THREE.OrthographicCamera) : null;
    const perspScale = persp ? vpH / (2 * Math.tan(THREE.MathUtils.degToRad(persp.fov) * 0.5)) : 0;
    const orthoScale = ortho ? (vpH * ortho.zoom) / Math.max(1e-6, ortho.top - ortho.bottom) : 0;
    const drop = new Set<Batch | InstGroup>();
    let load = 0;
    const cand: { b: Batch | InstGroup; d: number; cost: number }[] = [];
    for (const b of this.batches) {
      const obj = b.kind === 'wire' ? b.lines : b.mesh, g = obj.geometry;
      if (!g.boundingSphere) continue;
      this._sphere.copy(g.boundingSphere).applyMatrix4(obj.matrixWorld);
      if (!this._frustum.intersectsSphere(this._sphere)) continue;
      const dist = Math.max(1e-4, this._sphere.center.distanceTo(eye));
      if (smallCull && b.kind !== 'wire') {
        const px = persp ? (this._sphere.radius * 2 * perspScale) / dist : this._sphere.radius * 2 * orthoScale;
        if (px < minPx) { drop.add(b); continue; }
      }
      if (this.hasDetail || prog) {
        const cost = this.costOf(b);
        if (b.detail || prog) cand.push({ b, d: dist - this._sphere.radius, cost }); else load += cost;
      }
    }
    for (const g of this.instGroups) {
      if (g.empty) continue;
      this._sphere.copy(g.sphere).applyMatrix4(this.group.matrixWorld);
      if (!this._frustum.intersectsSphere(this._sphere)) continue;
      const dist = Math.max(1e-4, this._sphere.center.distanceTo(eye));
      if (smallCull) {
        const px = persp ? (this._sphere.radius * 2 * perspScale) / dist : this._sphere.radius * 2 * orthoScale;
        if (px < minPx) { drop.add(g); continue; }
      }
      if (this.hasDetail || prog) {
        const cost = this.instCost(g);
        if (g.detail || prog) cand.push({ b: g, d: dist - this._sphere.radius, cost }); else load += cost;
      }
    }
    if (this.hasDetail || prog) {
      const budget = prog ? this.adaptiveBudget : SceneModel.DETAIL_BUDGET;
      cand.sort((p, q) => p.d - q.d);
      for (const c of cand) { if (load + c.cost <= budget) load += c.cost; else drop.add(c.b); }
    }
    let same = drop.size === this.droppedDetail.size;
    if (same) for (const b of drop) if (!this.droppedDetail.has(b)) { same = false; break; }
    if (same) return;
    this.droppedDetail = drop;
    this.applyVisibility();
  }

  /** tải của nhóm instance = (tam giác + đoạn cạnh của mẫu) × số instance */
  private instCost(g: InstGroup): number {
    let n = 0;
    for (const pb of g.parts) n += triVertCount(pb.range!) / 3 + (this.edgesOn ? pb.range!.eCount / 2 : 0);
    return n * g.entityIds.length;
  }

  private costOf(b: Batch): number {
    // theo số phần tử THẬT SỰ vẽ (drawRange sau khi ẩn/cô lập), không phải cả buffer
    const drawn = (g: THREE.BufferGeometry) => {
      const idx = g.getIndex(), p = g.getAttribute('position');
      return Math.min(g.drawRange.count, idx ? idx.count : p ? p.count : 0);
    };
    let n = this.edgesOn && !b.linesEmpty ? drawn(b.lines.geometry) / 2 : 0;
    if (b.kind !== 'wire' && !b.meshEmpty) n += drawn(b.mesh.geometry) / 3;
    return n;
  }

  private applyVisibility() {
    const drop = (this.interacting || this.progressiveRestoring) ? this.droppedDetail : null;
    const showEdges = this.edgesOn && !(this.interacting && this.hideEdgesOnInteract);
    for (const b of this.batches) {
      const off = !!drop?.has(b) || b.resident === false || (this.occlusionOn && !!b.occluded);   // chưa tải lại lên GPU hoặc bị che khuất 100% -> chưa vẽ
      if (b.kind === 'wire') { b.lines.visible = !off && !b.linesEmpty; continue; }   // đường dữ liệu (kiểu 05) không phải cạnh
      b.mesh.visible = !off && !b.meshEmpty;
      b.lines.visible = showEdges && !off && !b.linesEmpty;
    }
    for (const g of this.instGroups) {
      const on = !drop?.has(g) && !g.empty;
      const useLod = on && this.instancedLodOn && !!g.lodActive && !!g.lodMesh;
      for (const m of g.meshes) m.visible = on && !useLod;
      g.lines.forEach((l, k) => { l.visible = on && !useLod && showEdges && g.parts[k].range!.eCount > 0; });
      if (g.lodMesh) g.lodMesh.visible = useLod;
    }
  }

  private static readonly LOD_MIN_TRIS = 60;

  private ensureLodMesh(g: InstGroup) {
    if (g.lodMesh || g.protoRadius === 0) return;
    let tris = 0;
    const pBox = new THREE.Box3();
    for (const pb of g.parts) {
      tris += triVertCount(pb.range!) / 3;
      const geo = pb.mesh.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      if (geo.boundingBox) pBox.union(geo.boundingBox);
    }
    if (tris < SceneModel.LOD_MIN_TRIS || pBox.isEmpty()) {
      g.protoRadius = 0;
      return;
    }
    const sz = pBox.getSize(new THREE.Vector3());
    const ctr = pBox.getCenter(new THREE.Vector3());
    g.protoRadius = sz.length() * 0.5;
    const boxGeo = new THREE.BoxGeometry(Math.max(1e-3, sz.x), Math.max(1e-3, sz.y), Math.max(1e-3, sz.z));
    boxGeo.translate(ctr.x, ctr.y, ctr.z);
    boxGeo.computeBoundingBox();
    boxGeo.computeBoundingSphere();
    const srcMat = (g.meshes.find((_, k) => g.parts[k].kind !== 'glass')?.material ?? g.meshes[0]?.material) as THREE.MeshLambertMaterial | undefined;
    const lodMat = new THREE.MeshLambertMaterial({
      color: srcMat?.color ? srcMat.color.clone() : 0xb0b0b0,
      flatShading: true,
    });
    this.mats.push(lodMat);
    const lod = new THREE.InstancedMesh(boxGeo, lodMat, g.entityIds.length);
    lod.instanceMatrix = g.attr;
    lod.boundingSphere = g.meshes[0]?.boundingSphere?.clone() ?? null;
    lod.boundingBox = g.meshes[0]?.boundingBox?.clone() ?? null;
    lod.raycast = () => { };
    lod.matrixAutoUpdate = false;
    lod.visible = false;
    g.lodMesh = lod;
    this.group.add(lod);
  }

  /** Chuyển các nhóm `InstancedMesh` phức tạp ở xa camera sang hộp bao 12 tam giác. */
  updateInstancedLod(camera: THREE.Camera, enabled: boolean, minPx = 24, viewportHeight = 800) {
    if (!this.instGroups.length) return;
    if (!enabled) {
      if (!this.instancedLodOn) return;
      this.instancedLodOn = false;
      for (const g of this.instGroups) g.lodActive = false;
      this.applyVisibility();
      return;
    }
    const now = performance.now();
    if (this.instancedLodOn && now - this.lodCheckedAt < 100) return;
    this.lodCheckedAt = now;
    this.instancedLodOn = true;

    camera.updateMatrixWorld();
    this.group.updateMatrixWorld();
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const vpH = viewportHeight || 800;
    const persp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? (camera as THREE.PerspectiveCamera) : null;
    const ortho = !persp && (camera as THREE.OrthographicCamera).isOrthographicCamera ? (camera as THREE.OrthographicCamera) : null;
    const perspScale = persp ? vpH / (2 * Math.tan(THREE.MathUtils.degToRad(persp.fov) * 0.5)) : 0;
    const orthoScale = ortho ? (vpH * ortho.zoom) / Math.max(1e-6, ortho.top - ortho.bottom) : 0;
    const worldScale = this.group.matrixWorld.getMaxScaleOnAxis();

    let changed = false;
    for (const g of this.instGroups) {
      if (g.empty) continue;
      if (g.protoRadius === undefined) this.ensureLodMesh(g);
      if (!g.lodMesh || !g.protoRadius) continue;
      this._sphere.copy(g.sphere).applyMatrix4(this.group.matrixWorld);
      const dist = Math.max(1e-4, this._sphere.center.distanceTo(eye) - this._sphere.radius * 0.5);
      const rWorld = g.protoRadius * worldScale;
      const px = persp ? (rWorld * 2 * perspScale) / dist : rWorld * 2 * orthoScale;
      const wantLod = px < minPx;
      if (wantLod !== !!g.lodActive) {
        g.lodActive = wantLod;
        changed = true;
      }
    }
    if (changed) this.applyVisibility();
  }

  /** Đọc kết quả WebGL2 Occlusion Query của frame trước; trả `true` nếu có batch đổi trạng thái ẩn/hiện. */
  updateOcclusion(renderer: THREE.WebGLRenderer, enabled: boolean): boolean {
    const gl = renderer.getContext();
    const isGl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    if (!enabled || !isGl2) {
      if (!this.occlusionOn) return false;
      this.occlusionOn = false;
      const qGl = this.occGl;
      for (const b of this.batches) {
        b.occluded = false;
        b.occPending = false;
        if (b.occQuery && qGl) { qGl.deleteQuery(b.occQuery); b.occQuery = null; }
      }
      this.applyVisibility();
      return false;
    }
    this.occlusionOn = true;
    this.occGl = gl;
    let changed = false;
    for (const b of this.batches) {
      if (!b.occPending || !b.occQuery) continue;
      if (!gl.getQueryParameter(b.occQuery, gl.QUERY_RESULT_AVAILABLE)) continue;
      const visible = Number(gl.getQueryParameter(b.occQuery, gl.QUERY_RESULT)) > 0;
      b.occPending = false;
      const nextOcc = !visible;
      if (nextOcc !== !!b.occluded) {
        b.occluded = nextOcc;
        changed = true;
      }
    }
    if (changed) this.applyVisibility();
    return changed;
  }

  /** Chạy pass test hộp bao AABB của từng batch đục với depth buffer hiện tại để quyết định occlusion cho frame kế tiếp. */
  issueOcclusionQueries(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    const gl = renderer.getContext();
    if (!(typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext)) return;
    this.occGl = gl;
    if (!this.occScene) {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      const sc = new THREE.Scene();
      sc.matrixWorldAutoUpdate = false;
      sc.add(mesh);
      this.occScene = sc;
      this.occMesh = mesh;
    }
    camera.updateMatrixWorld();
    this.group.updateMatrixWorld();
    this._pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._pv);
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const box = new THREE.Box3();
    const sz = new THREE.Vector3();
    const ctr = new THREE.Vector3();
    const occMesh = this.occMesh!;
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    let clearedOcc = false;

    for (const b of this.batches) {
      if (b.kind === 'wire' || b.kind === 'glass' || b.meshEmpty || b.resident === false || b.occPending) continue;
      this.batchWorldBox(b, box);
      if (box.isEmpty()) continue;
      if (box.containsPoint(eye)) {
        if (b.occluded) { b.occluded = false; clearedOcc = true; }
        continue;
      }
      box.getBoundingSphere(this._sphere);
      if (!this._frustum.intersectsSphere(this._sphere)) continue;

      box.getSize(sz).multiplyScalar(1.02);
      box.getCenter(ctr);
      occMesh.matrixWorld.makeScale(Math.max(1e-3, sz.x), Math.max(1e-3, sz.y), Math.max(1e-3, sz.z)).setPosition(ctr.x, ctr.y, ctr.z);
      if (!b.occQuery) b.occQuery = gl.createQuery();
      if (!b.occQuery) continue;
      gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, b.occQuery);
      renderer.render(this.occScene, camera);
      gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      b.occPending = true;
    }

    renderer.autoClear = prevAutoClear;
    if (clearedOcc) this.applyVisibility();
  }

  /** Điều chỉnh độ mờ cạnh theo khoảng cách zoom để tránh bệt đen khi nhìn xa hoặc cạnh dày đặc. */
  setEdgeOpacity(opacity: number) {
    if (Math.abs(this.edgeMat.opacity - opacity) > 0.01) {
      this.edgeMat.opacity = opacity;
      this.glassEdgeMat.opacity = opacity * 0.65;
      if (this.instEdgeMat) this.instEdgeMat.opacity = opacity;
      if (this.instGlassEdgeMat) this.instGlassEdgeMat.opacity = opacity * 0.65;
    }
  }

  /** Entity chứa tam giác `faceIndex` của batch (tìm nhị phân theo vStart). */
  entityAt(batch: Batch, faceIndex: number): number | null {
    const v = faceIndex * 3, r = batch.ranges;
    let lo = 0, hi = r.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const start = r[mid].iStart ?? r[mid].vStart, count = r[mid].iCount ?? r[mid].vCount;
      if (v < start) hi = mid - 1;
      else if (v >= start + count) lo = mid + 1;
      else return r[mid].entity;
    }
    return null;
  }

  /** Entity chứa đoạn thẳng `edgeIndex` (vị trí trong index buffer cạnh) của batch 'wire' (tìm nhị phân theo eStart). */
  entityAtEdge(batch: Batch, edgeIndex: number): number | null {
    const r = batch.ranges;
    let lo = 0, hi = r.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (edgeIndex < r[mid].eStart) hi = mid - 1;
      else if (edgeIndex >= r[mid].eStart + r[mid].eCount) lo = mid + 1;
      else return r[mid].entity;
    }
    return null;
  }

  isHidden(entity: number): boolean {
    return this.hidden.has(entity) || this.superseded.has(entity);
  }

  private isMasked(entity: number): boolean {
    return this.hidden.has(entity) || this.superseded.has(entity);
  }

  isUnselectable(entity: number): boolean {
    if (this.unselectable.has(entity)) return true;
    const name = this.entityNames[entity] || '';
    if (/^(Level|Grid|Levels|Grids|Dimensions|Reference Planes?|Annotations?)(\s*:|$)/i.test(name)) return true;
    return false;
  }

  get hasHidden(): boolean {
    return this.hidden.size > 0;
  }

  get entityCount(): number {
    return this.entityNames.length;
  }

  /** Tạo index mặt bố cục gốc (0, 1, 2, …) cho batch không index khi cần lần đầu (ẩn/hiện). Dựng không index nhìn y hệt dựng với index đồng nhất. */
  private ensureIndex(b: Batch) {
    if (!b.vIndex) {
      b.vIndex = iota((b.posQ ?? b.positions).length / 3);
      b.pickGeo?.setIndex(new THREE.BufferAttribute(b.vIndex, 1));   // BVH đã dựng trên hình học không index: cùng ánh xạ tam giác -> đỉnh
    }
  }

  /** Ghi 0 (ẩn) / chỉ số gốc (hiện) vào `vIndex` — bố cục gốc, chỉ BVH / chọn đọc. Phần VẼ dựng lại trong `compactDraw`. */
  private mask(entity: number, visible: boolean, dirty: Set<Batch | InstGroup>) {
    for (const { batch, range, inst } of this.parts.get(entity) ?? []) {
      if (inst) { dirty.add(inst.group); this.writeInstance(inst.group, inst.index); continue; }   // instance: ma trận 0 (ẩn) / gốc (hiện)
      dirty.add(batch);
      if (batch.kind === 'wire') continue;   // đường kiểu 05 không có mặt
      this.ensureIndex(batch);
      const vIndex = batch.vIndex!;
      if (range.iCount !== undefined) {
        if (!batch.vIndexOrig) batch.vIndexOrig = vIndex.slice();
        const orig = batch.vIndexOrig;
        for (let i = range.iStart!, e = range.iStart! + range.iCount; i < e; i++) vIndex[i] = visible ? orig[i] : 0;
      } else {
        for (let i = range.vStart, e = range.vStart + range.vCount; i < e; i++) vIndex[i] = visible ? i : 0;
      }
    }
  }

  /** Dựng lại index VẼ của batch: chỉ tam giác / đoạn cạnh còn hiện, dồn về đầu buffer + drawRange. Trước đây ẩn = tam giác suy biến (0,0,0) nhưng vẫn
   *  submit đủ index -> cô lập 1 đối tượng trên model hàng chục triệu tam giác GPU vẫn duyệt cả model, FPS gần như không tăng. */
  private compactDraw(b: Batch) {
    const setIdx = <T extends Uint16Array | Uint32Array>(g: THREE.BufferGeometry, arr: T, n: number) => {
      let attr = g.getIndex();
      if (!attr || attr.array !== arr) { attr = new THREE.BufferAttribute(arr, 1); g.setIndex(attr); }
      else { attr.clearUpdateRanges(); attr.addUpdateRange(0, n); attr.needsUpdate = true; }   // chỉ tải phần đầu còn dùng
      g.setDrawRange(0, n);
    };

    // --- mặt: lọc từ vIndex (ẩn = 0,0,0; tam giác thật không bao giờ là (0,0,0))
    if (b.kind !== 'wire' && b.vIndex) {
      const src = b.vIndex;
      let hiddenAny = false;
      for (const r of b.ranges) if (this.isMasked(r.entity) && (r.iCount ?? r.vCount)) { hiddenAny = true; break; }
      if (!hiddenAny) {
        // không ẩn gì: vẽ thẳng bố cục gốc (chung mảng với BVH), bỏ buffer vẽ riêng để trả RAM
        b.drawIndex = null;
        setIdx(b.mesh.geometry, src, src.length);
        b.meshEmpty = false;
      } else {
        let dst = b.drawIndex;
        if (!dst || dst.length !== src.length) dst = b.drawIndex = new (src.constructor as Uint32ArrayConstructor)(src.length);
        let n = 0;
        for (let i = 0, l = src.length; i < l; i += 3) {
          const a = src[i], c = src[i + 1], d = src[i + 2];
          if (a | c | d) { dst[n] = a; dst[n + 1] = c; dst[n + 2] = d; n += 3; }
        }
        setIdx(b.mesh.geometry, dst, n);
        b.meshEmpty = n === 0;
      }
    }

    // --- cạnh: chép các đoạn [eStart, eStart + eCount) của entity còn hiện (và khoảng trống giữa các range) theo thứ tự
    const total = (b.edgeQ ?? b.edgePositions).length / 3;
    if (!total) return;
    const spans: [number, number][] = [];
    for (const r of b.ranges) if (r.eCount && this.isMasked(r.entity)) spans.push([r.eStart, r.eStart + r.eCount]);
    if (!spans.length) {
      b.eIndex = null;
      b.lines.geometry.setIndex(null);
      b.lines.geometry.setDrawRange(0, Infinity);
      b.linesEmpty = false;
      return;
    }
    spans.sort((p, q) => p[0] - q[0]);
    const dst = b.eIndex && b.eIndex.length === total ? b.eIndex : (b.eIndex = new Uint32Array(total));
    let n = 0, cur = 0;
    const copy = (from: number, to: number) => { for (let i = from; i < to; i++) dst[n++] = i; };
    for (const [s, e] of spans) { if (s > cur) copy(cur, s); if (e > cur) cur = e; }
    copy(cur, total);
    setIdx(b.lines.geometry, dst, n);
    b.linesEmpty = n === 0;
  }

  private flushDraw(dirty: Set<Batch | InstGroup>) {
    if (!dirty.size) return;
    for (const b of dirty) {
      if (!('attr' in b)) { this.compactDraw(b); continue; }
      b.attr.needsUpdate = true;
      let any = false;
      for (const id of b.entityIds) if (!this.isMasked(id)) { any = true; break; }
      b.empty = !any;
    }
    this.applyVisibility();
  }

  /** Ghi ma trận đang vẽ của instance `i`: 0 nếu đối tượng ẩn, không thì ma trận gốc + offset bung hiện tại. */
  private writeInstance(g: InstGroup, i: number) {
    const a = g.attr.array as Float32Array, o = i * 16, id = g.entityIds[i];
    if (this.isMasked(id)) { a.fill(0, o, o + 16); return; }
    for (let k = 0; k < 16; k++) a[o + k] = g.orig[o + k];
    const f = this.explodeApplied, v = f ? this.explodeVec?.get(id) : undefined;
    if (v) { a[o + 12] += v[0] * f; a[o + 13] += v[1] * f; a[o + 14] += v[2] * f; }
  }

  /** `dirty`: gom batch cần dựng lại index vẽ (gọi hàng loạt); bỏ trống thì dựng lại ngay. */
  setVisible(entity: number, visible: boolean, dirty?: Set<Batch | InstGroup>) {
    if (visible === !this.hidden.has(entity)) return;
    const own = dirty ?? new Set<Batch | InstGroup>();
    if (visible) this.hidden.delete(entity); else this.hidden.add(entity);
    const vis = !this.isMasked(entity);
    this.mask(entity, vis, own);
    const tm = this.textMeshes.get(entity);
    if (tm) for (const m of tm) m.visible = vis;
    if (!dirty) this.flushDraw(own);
  }

  /** Ẩn/hiện vĩnh viễn đối tượng gốc khi được tách sang Modify hoặc Delete (không bị showAll khôi phục). */
  setSuperseded(entities: Iterable<number>, on: boolean) {
    const dirty = new Set<Batch | InstGroup>();
    for (const entity of entities) {
      if (on === this.superseded.has(entity)) continue;
      if (on) this.superseded.add(entity); else this.superseded.delete(entity);
      const vis = !this.isMasked(entity);
      this.mask(entity, vis, dirty);
      const tm = this.textMeshes.get(entity);
      if (tm) for (const m of tm) m.visible = vis;
    }
    this.flushDraw(dirty);
  }

  hasSuperseded(): boolean {
    return this.superseded.size > 0;
  }

  getSupersededIds(): number[] {
    return [...this.superseded];
  }

  /** Khôi phục toàn bộ đối tượng gốc đã bị tách/xoá trong Modify. */
  clearSuperseded() {
    if (!this.superseded.size) return;
    this.setSuperseded([...this.superseded], false);
  }

  /** Trích xuất hình học (trong hệ `model.group`) của một entity để dựng bản có thể di chuyển / xoay / phóng to-nhỏ / nhân bản. */
  extractEntityParts(entity: number): {
    verts: Float32Array;
    edges: Float32Array;
    kind: ChunkKind;
    material: THREE.Material;
    edgeMaterial: THREE.Material;
    colors?: Float32Array | Uint16Array;
    colorsNormalized?: boolean;
  }[] {
    const out: {
      verts: Float32Array;
      edges: Float32Array;
      kind: ChunkKind;
      material: THREE.Material;
      edgeMaterial: THREE.Material;
      colors?: Float32Array | Uint16Array;
      colorsNormalized?: boolean;
    }[] = [];
    const off = this.explodeOffset(entity);
    for (const p of this.parts.get(entity) ?? []) {
      const verts = partTris(p, off);
      const rawEdges = partEdges(p);
      if (!verts.length && !rawEdges.length) continue;
      const edges = off && rawEdges.length
        ? (() => {
            const outE = rawEdges.slice();
            for (let i = 0; i < outE.length; i += 3) { outE[i] += off[0]; outE[i + 1] += off[1]; outE[i + 2] += off[2]; }
            return outE;
          })()
        : rawEdges;
      let material = p.batch.mesh.material as THREE.Material;
      let edgeMaterial = p.batch.lines.material as THREE.Material;
      if (p.inst) {
        const g = p.inst.group;
        const idx = g.parts.indexOf(p.batch);
        if (idx >= 0) {
          if (g.meshes[idx]) material = g.meshes[idx].material as THREE.Material;
          if (g.lines[idx]) edgeMaterial = g.lines[idx].material as THREE.Material;
        }
      }
      const colAttr = p.batch.mesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
      let colors: Float32Array | Uint16Array | undefined;
      if (colAttr && verts.length > 0) {
        const src = colAttr.array as Float32Array | Uint16Array;
        if (p.range.iCount !== undefined && p.batch.vIndex) {
          const idx = p.batch.vIndexOrig ?? p.batch.vIndex;
          const outC = new (src.constructor as Float32ArrayConstructor | Uint16ArrayConstructor)(p.range.iCount * 3);
          for (let k = 0; k < p.range.iCount; k++) {
            const vi = idx[p.range.iStart! + k] * 3, o = k * 3;
            outC[o] = src[vi]; outC[o + 1] = src[vi + 1]; outC[o + 2] = src[vi + 2];
          }
          colors = outC;
        } else {
          colors = src.slice(p.range.vStart * 3, (p.range.vStart + p.range.vCount) * 3);
        }
      }
      out.push({
        verts,
        edges: edges.slice(),
        kind: p.batch.kind,
        material,
        edgeMaterial,
        ...(colors ? { colors, colorsNormalized: colAttr!.normalized } : {}),
      });
    }
    return out;
  }

  hide(entities: Iterable<number>) {
    const dirty = new Set<Batch | InstGroup>();
    for (const e of entities) this.setVisible(e, false, dirty);
    this.flushDraw(dirty);
  }

  show(entities: Iterable<number>) {
    const dirty = new Set<Batch | InstGroup>();
    for (const e of entities) this.setVisible(e, true, dirty);
    this.flushDraw(dirty);
  }

  /** Chỉ giữ lại các entity này, ẩn mọi entity khác. */
  isolate(keep: ReadonlySet<number>) {
    const allIds = new Set<number>([...this.parts.keys(), ...this.textMeshes.keys()]);
    const dirty = new Set<Batch | InstGroup>();
    for (const id of allIds) this.setVisible(id, keep.has(id), dirty);
    this.flushDraw(dirty);
  }

  showAll() {
    const dirty = new Set<Batch | InstGroup>();
    for (const id of [...this.hidden]) this.setVisible(id, true, dirty);
    this.flushDraw(dirty);
  }

  getHiddenIds(): number[] {
    return [...this.hidden];
  }

  setHiddenIds(ids: number[]) {
    const want = new Set(ids);
    const dirty = new Set<Batch | InstGroup>();
    for (const id of [...this.hidden]) if (!want.has(id)) this.setVisible(id, true, dirty);
    for (const id of want) if (!this.hidden.has(id)) this.setVisible(id, false, dirty);
    this.flushDraw(dirty);
  }

  // ---- Bung (explode): dịch từng đối tượng ra xa tâm mô hình theo hệ số f (0 = nguyên vị trí).
  // Vector bung của đối tượng = tâm hộp bao của nó − tâm hộp bao cả mô hình (hệ file); dịch trực tiếp đỉnh + cạnh trong buffer theo SỐ GIA
  // (f − f_cũ) nên không cần giữ bản sao toạ độ gốc. Không hỗ trợ geometry nén Int16 (thiết bị ít RAM, model rất lớn).
  private explodeVec: Map<number, [number, number, number]> | null = null;
  private explodeApplied = 0;
  private bvhStale = false;
  private gpuExplode = false;
  private gpuExplodeReady = false;
  private gpuExplodeFactor = { value: 0 };

  get canExplode(): boolean {
    return true;
  }

  get isGpuExplode(): boolean {
    return this.gpuExplode;
  }

  /** Offset bung hiện tại (toạ độ chunk/group) của 1 entity khi dùng GPU explode. */
  explodeOffset(id: number): [number, number, number] | null {
    if (!this.gpuExplode || this.explodeApplied === 0 || !this.explodeVec) return null;
    const v = this.explodeVec.get(id);
    if (!v) return null;
    return [v[0] * this.explodeApplied, v[1] * this.explodeApplied, v[2] * this.explodeApplied];
  }

  private computeExplodeVectors(): Map<number, [number, number, number]> {
    const centers = new Map<number, [number, number, number]>();
    const gmn = [Infinity, Infinity, Infinity], gmx = [-Infinity, -Infinity, -Infinity];
    const mn = [0, 0, 0], mx = [0, 0, 0];
    for (const [id, parts] of this.parts) {
      mn[0] = mn[1] = mn[2] = Infinity; mx[0] = mx[1] = mx[2] = -Infinity;
      for (const p of parts) expandPartBox(p, mn, mx);
      if (mn[0] > mx[0]) continue;
      centers.set(id, [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2]);
      for (let d = 0; d < 3; d++) { gmn[d] = Math.min(gmn[d], mn[d]); gmx[d] = Math.max(gmx[d], mx[d]); }
    }
    const c = [(gmn[0] + gmx[0]) / 2, (gmn[1] + gmx[1]) / 2, (gmn[2] + gmx[2]) / 2];
    const vec = new Map<number, [number, number, number]>();
    for (const [id, p] of centers) vec.set(id, [p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
    return vec;
  }

  private initGpuExplode() {
    if (this.gpuExplodeReady) return;
    this.gpuExplodeReady = true;
    const vec = this.explodeVec!;
    const n = Math.max(1, this.entityNames.length);
    const texW = Math.min(2048, n);
    const texH = Math.ceil(n / texW);
    const data = new Float32Array(texW * texH * 4);
    for (const [id, o] of vec) {
      if (id < 0 || id >= n) continue;
      const k = id * 4;
      data[k] = o[0]; data[k + 1] = o[1]; data[k + 2] = o[2];
    }
    const tex = new THREE.DataTexture(data, texW, texH, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    this.textures.push(tex);

    const useU16 = n < 65536;
    const patchMat = (mat: THREE.Material, scaleVec: THREE.Vector3): THREE.Material => {
      const m = mat.clone();
      const prevCompile = m.onBeforeCompile;
      const factor = this.gpuExplodeFactor;
      m.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(m, shader, renderer);
        shader.uniforms.uExplodeTex = { value: tex };
        shader.uniforms.uExplodeTexW = { value: texW };
        shader.uniforms.uExplodeTexH = { value: texH };
        shader.uniforms.uExplodeFactor = factor;
        shader.uniforms.uExplodeScale = { value: scaleVec };
        shader.vertexShader =
          'attribute float aExplodeId;\n' +
          'uniform sampler2D uExplodeTex;\n' +
          'uniform float uExplodeTexW;\n' +
          'uniform float uExplodeTexH;\n' +
          'uniform float uExplodeFactor;\n' +
          'uniform vec3 uExplodeScale;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            if (uExplodeFactor != 0.0) {
              float fid = floor(aExplodeId + 0.5);
              float fy = floor(fid / uExplodeTexW);
              float fx = fid - fy * uExplodeTexW;
              vec2 eUv = vec2((fx + 0.5) / uExplodeTexW, (fy + 0.5) / uExplodeTexH);
              vec3 eOff = texture2D(uExplodeTex, eUv).xyz;
              transformed += eOff * (uExplodeFactor * uExplodeScale);
            }`,
          );
      };
      m.customProgramCacheKey = () => 'vsfx-explode';
      m.needsUpdate = true;
      this.mats.push(m);
      return m;
    };

    for (const b of this.batches) {
      const vAttr = b.mesh.geometry.getAttribute('position');
      if (vAttr && vAttr.count > 0) {
        const ids = useU16 ? new Uint16Array(vAttr.count) : new Float32Array(vAttr.count);
        for (const r of b.ranges) {
          if (r.vCount > 0) ids.fill(r.entity, r.vStart, r.vStart + r.vCount);
        }
        b.mesh.geometry.setAttribute('aExplodeId', new THREE.BufferAttribute(ids, 1));
        const sv = b.posQ && b.box
          ? new THREE.Vector3(1 / (b.box[3] || 1), 1 / (b.box[4] || 1), 1 / (b.box[5] || 1))
          : new THREE.Vector3(1, 1, 1);
        b.mesh.material = patchMat(b.mesh.material as THREE.Material, sv);
      }

      const eAttr = b.lines.geometry.getAttribute('position');
      if (eAttr && eAttr.count > 0) {
        const ids = useU16 ? new Uint16Array(eAttr.count) : new Float32Array(eAttr.count);
        for (const r of b.ranges) {
          if (r.eCount > 0) ids.fill(r.entity, r.eStart, r.eStart + r.eCount);
        }
        b.lines.geometry.setAttribute('aExplodeId', new THREE.BufferAttribute(ids, 1));
        const sv = b.box
          ? new THREE.Vector3(1 / (b.box[3] || 1), 1 / (b.box[4] || 1), 1 / (b.box[5] || 1))
          : new THREE.Vector3(1, 1, 1);
        b.lines.material = patchMat(b.lines.material as THREE.Material, sv);
      }
    }
  }

  /** Đặt hệ số bung: dùng GPU shader cho mọi model (không sửa CPU buffer). */
  setExplode(f: number): boolean {
    if (!this.explodeVec) {
      this.gpuExplode = true;
      this.explodeVec = this.computeExplodeVectors();
    }
    const d = f - this.explodeApplied;
    if (d === 0) return true;
    this.explodeApplied = f;

    if (this.gpuExplode) {
      this.initGpuExplode();
      this.gpuExplodeFactor.value = f;
      for (const b of this.batches) {
        b.mesh.frustumCulled = f === 0;
        b.lines.frustumCulled = f === 0;
      }
      // mẫu lặp: dời phần tịnh tiến của ma trận từng instance (CPU, 16 float mỗi instance)
      for (const g of this.instGroups) {
        for (let i = 0; i < g.entityIds.length; i++) this.writeInstance(g, i);
        g.attr.needsUpdate = true;
        for (const o of [...g.meshes, ...g.lines]) o.frustumCulled = f === 0;
      }
      return true;
    }

    const touched = new Set<Batch>();
    for (const [id, o] of this.explodeVec) {
      const ox = o[0] * d, oy = o[1] * d, oz = o[2] * d;
      for (const { batch, range } of this.parts.get(id) ?? []) {
        const p = batch.positions, e = batch.edgePositions;
        for (let i = range.vStart * 3, end = (range.vStart + range.vCount) * 3; i < end; i += 3) { p[i] += ox; p[i + 1] += oy; p[i + 2] += oz; }
        for (let i = range.eStart * 3, end = (range.eStart + range.eCount) * 3; i < end; i += 3) { e[i] += ox; e[i + 1] += oy; e[i + 2] += oz; }
        touched.add(batch);
      }
    }
    for (const b of touched) {
      b.mesh.geometry.attributes.position.needsUpdate = true;
      b.lines.geometry.attributes.position.needsUpdate = true;
      // hộp/ cầu bao đã tính cho vị trí gốc: khi đang bung thì không cắt theo khung nhìn (tính lại cho cả khối triệu đỉnh mỗi khung là quá đắt)
      b.mesh.frustumCulled = f === 0;
      b.lines.frustumCulled = f === 0;
    }
    this.bvhStale = true;
    return true;
  }

  get explodeFactor(): number {
    return this.explodeApplied;
  }

  /** Dựng BVH (indirect: không đảo index buffer, nên bảng range vẫn đúng) cho batch chưa có. */
  private buildBvh(b: Batch) {
    if (b.bvh || b.kind === 'wire') return;
    // Không tạo index ở đây (92 MB với file_14): BVH không cần; nếu sau này ẩn/hiện mới tạo index đồng nhất — cùng ánh xạ tam giác -> đỉnh nên BVH vẫn đúng.
    // Lá lớn hơn (30 tam giác, mặc định ~10): cây nhỏ ~3×, chọn chậm hơn không đáng kể.
    // BVH dựng trên hình học RIÊNG (chung position, index = vIndex bố cục gốc): index vẽ của mesh bị dồn khi ẩn/cô lập nên không dùng cho BVH được.
    if (!b.pickGeo) {
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', b.mesh.geometry.getAttribute('position'));
      if (b.vIndex) pg.setIndex(new THREE.BufferAttribute(b.vIndex, 1));
      b.pickGeo = pg;
    }
    (b.mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree =
      new MeshBVH(b.pickGeo, { indirect: true, targetLeafSize: 30, maxDepth: 60, verbose: false } as ConstructorParameters<typeof MeshBVH>[1]);
    b.bvh = true;
  }

  private static _sphere = new THREE.Sphere();

  /** BVH cho hình học mẫu lặp (nhỏ: dựng hết một lần) — InstancedMesh.raycast gọi Mesh.raycast (acceleratedRaycast) trên geometry mẫu cho từng instance. */
  private protoBvh = false;
  ensureProtoBvh() {
    if (this.protoBvh) return;
    this.protoBvh = true;
    const seen = new Set<Batch>();
    for (const g of this.instGroups) for (const pb of g.parts) {
      if (seen.has(pb) || pb.kind === 'wire') continue;
      seen.add(pb);
      (pb.mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree =
        new MeshBVH(pb.mesh.geometry, { indirect: true, maxDepth: 60, verbose: false } as ConstructorParameters<typeof MeshBVH>[1]);
      pb.bvh = true;
    }
  }

  /** Bảo đảm các batch giao tia `ray` (hoặc toàn bộ nếu không truyền `ray`) đã có BVH trước khi raycast. */
  ensureBvh(ray?: THREE.Ray) {
    this.ensureProtoBvh();
    for (const b of this.batches) {
      if (b.bvh || b.kind === 'wire') continue;
      if (ray && !this.explodeApplied) {
        const bs = b.mesh.geometry.boundingSphere;
        if (bs) {
          SceneModel._sphere.copy(bs).applyMatrix4(b.mesh.matrixWorld);
          if (!ray.intersectsSphere(SceneModel._sphere)) continue;
        }
      }
      this.buildBvh(b);
    }
    if (this.bvhStale) {   // đỉnh đã dịch (bung): chỉ cập nhật hộp bao của cây BVH, không dựng lại
      for (const b of this.batches) if (b.bvh) (b.mesh.geometry as THREE.BufferGeometry & { boundsTree?: { refit(): void } }).boundsTree?.refit();
      this.bvhStale = false;
    }
  }

  private static _box = new THREE.Box3();
  private static _hit = new THREE.Vector3();
  /** Hộp bao (world) của batch: chunk nén Int16 có sẵn hộp [-1,1]³ trong hệ mesh (ma trận mesh đưa về toạ độ chunk) — không phải quét đỉnh. */
  private batchWorldBox(b: Batch, out: THREE.Box3): THREE.Box3 {
    const g = b.mesh.geometry;
    if (!g.boundingBox) {
      if (b.posQ && b.box) g.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
      else g.computeBoundingBox();
    }
    return out.copy(g.boundingBox!).applyMatrix4(b.mesh.matrixWorld);
  }

  /** Batch mặt (không phải đường, không trong suốt 100%) có hộp bao giao tia, xếp theo khoảng cách tới điểm vào hộp (world) — để raycast gần trước
   *  và chỉ dựng BVH cho batch thật sự nằm trước điểm trúng (trước đây dựng cho MỌI batch có cầu bao bị tia cắt: MP14 0.1–1.3 s mỗi lần rê chuột đo,
   *  khựng tới 0.7 s khi đi bộ 1st person). `withoutBvh` = false: chỉ batch đã có BVH. */
  batchesAlongRay(ray: THREE.Ray, withoutBvh = true): { b: Batch; t: number }[] {
    this.refitIfStale();
    const out: { b: Batch; t: number }[] = [];
    for (const b of this.batches) {
      if (b.kind === 'wire' || (b.kind === 'glass' && b.opacity === 0)) continue;
      if (!b.bvh && !withoutBvh) continue;
      const box = this.batchWorldBox(b, SceneModel._box);
      if (box.containsPoint(ray.origin)) { out.push({ b, t: 0 }); continue; }
      if (!ray.intersectBox(box, SceneModel._hit)) continue;
      out.push({ b, t: SceneModel._hit.distanceTo(ray.origin) });
    }
    return out.sort((p, q) => p.t - q.t);
  }

  /** Dựng BVH (nếu chưa) cho một batch. */
  ensureBatchBvh(b: Batch) {
    if (!b.bvh) this.buildBvh(b);
  }

  /** Bảo đảm BVH cho các batch có hộp bao chạm cầu `sphere` (world) — dò snap quanh một điểm chỉ cần các batch này. */
  ensureBvhInSphere(sphere: THREE.Sphere) {
    this.refitIfStale();
    for (const b of this.batches) {
      if (b.bvh || b.kind === 'wire') continue;
      if (this.batchWorldBox(b, SceneModel._box).intersectsSphere(sphere)) this.buildBvh(b);
    }
  }

  private refitIfStale() {
    if (!this.bvhStale) return;
    for (const b of this.batches) if (b.bvh) (b.mesh.geometry as THREE.BufferGeometry & { boundsTree?: { refit(): void } }).boundsTree?.refit();
    this.bvhStale = false;
  }

  /** Dựng BVH dần lúc rảnh (mỗi batch một lần) để lần click đầu không bị khựng. */
  warmBvh() {
    const queue = this.batches.filter(b => !b.bvh);
    const step = () => {
      this.warmTimer = null;
      const b = queue.shift();
      if (!b || this.disposed) return;
      this.buildBvh(b);
      this.warmTimer = window.setTimeout(step, 0);
    };
    this.warmTimer = window.setTimeout(step, 200);
  }

  dispose() {
    this.disposed = true;
    if (this.warmTimer != null) clearTimeout(this.warmTimer);
    for (const b of this.batches) {
      (b.mesh.geometry as THREE.BufferGeometry & { disposeBoundsTree(): void }).disposeBoundsTree();
      b.pickGeo?.dispose();
      b.mesh.geometry.dispose();
      b.lines.geometry.dispose();
      if (b.occQuery && this.occGl) { this.occGl.deleteQuery(b.occQuery); b.occQuery = null; }
    }
    if (this.occMesh) {
      this.occMesh.geometry.dispose();
      (this.occMesh.material as THREE.Material).dispose();
      this.occMesh = null;
      this.occScene = null;
    }
    const seen = new Set<Batch>();
    for (const g of this.instGroups) {
      for (const l of g.lines) l.geometry.dispose();
      for (const m of g.meshes) m.dispose();
      if (g.lodMesh) { g.lodMesh.geometry.dispose(); g.lodMesh.dispose(); }
      for (const pb of g.parts) {
        if (seen.has(pb)) continue;
        seen.add(pb);
        (pb.mesh.geometry as THREE.BufferGeometry & { disposeBoundsTree(): void }).disposeBoundsTree();
        pb.mesh.geometry.dispose();
        pb.lines.geometry.dispose();
      }
    }
    for (const list of this.textMeshes.values()) {
      for (const m of list) m.geometry.dispose();
    }
    this.textMeshes.clear();
    this.mats.forEach(m => m.dispose());
    this.textures.forEach(t => t.dispose());
    this.group.clear();
  }
}

/** Part của mẫu lặp: hình học LOCAL (không nén) dùng chung cho mọi InstancedMesh của mẫu; mesh/lines không thêm vào scene (chỉ giữ geometry + BVH). */
function protoBatch(c: MeshChunk): Batch {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
  if (c.normals.length) g.setAttribute('normal', new THREE.BufferAttribute(c.normals, 3));
  if (c.colors) g.setAttribute('color', new THREE.BufferAttribute(c.colors, 3, !(c.colors instanceof Float32Array)));
  if (c.indices) g.setIndex(new THREE.BufferAttribute(c.indices, 1));
  g.computeBoundingSphere();
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.BufferAttribute(c.edges, 3));
  const mesh = new THREE.Mesh(g);
  mesh.userData.color = c.color;
  const vN = c.positions.length / 3;
  const range: PartRange = { entity: -1, vStart: 0, vCount: vN, eStart: 0, eCount: c.edges.length / 3, ...(c.indices ? { iStart: 0, iCount: c.indices.length } : {}) };
  return { kind: c.kind, opacity: c.opacity, mesh, lines: new THREE.LineSegments(eg), positions: c.positions, edgePositions: c.edges, posQ: null, edgeQ: null, box: null, vIndex: c.indices ?? null, eIndex: null, ranges: [range], range, bvh: false };
}

function iota(n: number): Uint32Array {
  const a = new Uint32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}
