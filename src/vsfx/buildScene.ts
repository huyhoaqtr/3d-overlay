/* Main thread: tạo Three.js object từ MeshData (worker đã triangulate, tính normal và cạnh). */
import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree, MeshBVH } from 'three-mesh-bvh';
import { RANGE_STRIDE } from './types';
import type { ChunkKind, ImageItem, MeshData, TextItem } from './types';

// Raycast tăng tốc bằng BVH (mesh chưa có cây thì three tự rơi về duyệt từng tam giác).
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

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
  bvh: boolean;
  /** chunk "chi tiết" (vật nhỏ / mảnh): có thể tạm ẩn khi đang điều hướng nếu khung nhìn vượt ngân sách (updateDetail) */
  detail?: boolean;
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

export interface EntityPart {
  batch: Batch;
  range: PartRange;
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
  private warmTimer: number | null = null;
  private disposed = false;

  constructor(data: MeshData) {
    this.entityNames = data.entities;
    this.entityHandles = data.handles;
    if (data.unselectable) for (const id of data.unselectable) this.unselectable.add(id);
    const mats = new Map<string, THREE.Material>();
    const edgeMat = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 0.7, depthWrite: false });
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

    const getMat = (kind: string, color: number, opacity: number): THREE.Material => {
      const key = kind === 'faceCol' ? kind : `${kind}:${color}:${opacity}`;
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
            polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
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
      lines.name = 'edges';
      if (c.box) {   // nén Int16 chuẩn hoá: ma trận riêng đưa [-1,1] về toạ độ chunk (BVH/raycast đọc qua getX nên tự giải chuẩn hoá, ray đổi về hệ local bằng ma trận này)
        const b = c.box;
        for (const o of c.positionsQ ? [lines, mesh] : [lines]) {   // kính giữ positions Float32 (chỉ cạnh nén) nên mesh không có ma trận
          o.matrix.makeScale(b[3], b[4], b[5]).setPosition(b[0], b[1], b[2]); o.matrixWorldNeedsUpdate = true; }
      }
      if (!wire) lines.raycast = () => {};        // chỉ chọn theo mặt, không theo cạnh (đường dữ liệu kiểu 05 thì chọn được)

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
      mesh.renderOrder = 1;
      mesh.raycast = () => {};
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
   *  chữ hoa (Arial cao chữ hoa ≈ 0.716 em). Đặt trực tiếp ma trận vì mọi nút con tắt matrixAutoUpdate. */
  private addTexts(texts: TextItem[]) {
    const PX = 128, CAP = 0.716;   // px / em trong canvas
    for (const t of texts) {
      const em = t.height / CAP;
      const cv = document.createElement('canvas'), g = cv.getContext('2d');
      if (!g) continue;
      const font = `${PX}px Arial, Helvetica, sans-serif`;
      g.font = font;
      const w = Math.max(8, Math.ceil(g.measureText(t.text).width) + 8);
      cv.width = w; cv.height = Math.ceil(PX * 1.5);
      g.font = font;                       // đặt kích thước canvas xoá trạng thái -> đặt lại
      g.fillStyle = '#' + t.color.toString(16).padStart(6, '0');
      g.textBaseline = 'alphabetic';
      g.fillText(t.text, 4, PX * 1.15);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const geo = new THREE.PlaneGeometry(1, 1);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 2;
      mesh.raycast = () => {};
      // phẳng 1×1, tâm ở giữa -> đổi về góc dưới-trái: rộng w/PX em, cao 1.5 em; đường cơ sở cách đáy 0.35 em (1.5 − 1.15)
      const W = (w / PX) * em, H = 1.5 * em;
      const ax = new THREE.Vector3(...t.ax), ay = new THREE.Vector3(...t.ay), az = new THREE.Vector3().crossVectors(ax, ay);
      const o = new THREE.Vector3(...t.origin)
        .addScaledVector(ax, -4 / PX * em).addScaledVector(ay, -0.35 * em)   // góc dưới-trái của canvas
        .addScaledVector(ax, W / 2).addScaledVector(ay, H / 2);              // tâm mặt phẳng
      mesh.matrix.makeBasis(ax.multiplyScalar(W), ay.multiplyScalar(H), az).setPosition(o);
      this.textures.push(tex);
      this.mats.push(mat);
      this.group.add(mesh);
      let list = this.textMeshes.get(t.entity);
      if (!list) this.textMeshes.set(t.entity, list = []);
      list.push(mesh);
    }
  }

  private mats: THREE.Material[] = [];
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
  /** chunk chi tiết đang tạm ẩn (chỉ trong lúc điều hướng) */
  private droppedDetail = new Set<Batch>();
  private detailCheckedAt = 0;
  private readonly _frustum = new THREE.Frustum();
  private readonly _pv = new THREE.Matrix4();
  private readonly _sphere = new THREE.Sphere();
  /** model có chunk "chi tiết" -> có thể giảm tải khi điều hướng */
  get hasDetail(): boolean { return this.batches.some(b => b.detail); }

  /** Ngân sách khi điều hướng: tổng tam giác + đoạn cạnh của các chunk TRONG khung nhìn. Đo trên laptop (MP14-CTD…_250619.vsfx): ~27 FPS khi xoay
   *  với ~21 triệu tam giác + ~1 triệu cạnh không phải chi tiết -> 8 triệu giữ dư địa; dưới ngân sách thì không ẩn gì. */
  static DETAIL_BUDGET = 8_000_000;

  setEdgesVisible(visible: boolean) {
    this.edgesOn = visible;
    this.applyVisibility();
  }

  /** Đang xoay / pan / zoom (model rất lớn, kiểu "drop-out" của Navisworks): ẩn tạm chunk chi tiết (ống, phụ kiện, vật nhỏ) và cạnh để giữ FPS;
   *  dừng tay thì hiện lại đầy đủ. Model không có chunk chi tiết thì không làm gì. */
  setInteracting(on: boolean, camera?: THREE.Camera) {
    if (on === this.interacting || !this.hasDetail) return;
    this.interacting = on;
    if (on && camera) { this.detailCheckedAt = 0; this.updateDetail(camera); return; }
    this.droppedDetail.clear();
    this.applyVisibility();
  }

  /** Gọi liên tục trong lúc điều hướng (tự giới hạn ~8 lần/giây): đếm tải (tam giác + đoạn cạnh) của các chunk nằm trong frustum;
   *  vượt DETAIL_BUDGET thì ẩn chunk chi tiết XA camera nhất trước tới khi về dưới ngân sách. Zoom sát một khu -> thường không ẩn gì. */
  updateDetail(camera: THREE.Camera) {
    if (!this.interacting) return;
    const now = performance.now();
    if (now - this.detailCheckedAt < 120) return;
    this.detailCheckedAt = now;
    camera.updateMatrixWorld();
    this.group.updateMatrixWorld();
    this._pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._pv);
    const eye = camera.getWorldPosition(new THREE.Vector3());
    let load = 0;
    const cand: { b: Batch; d: number; cost: number }[] = [];
    for (const b of this.batches) {
      const obj = b.kind === 'wire' ? b.lines : b.mesh, g = obj.geometry;
      if (!g.boundingSphere) continue;
      this._sphere.copy(g.boundingSphere).applyMatrix4(obj.matrixWorld);
      if (!this._frustum.intersectsSphere(this._sphere)) continue;
      const cost = this.costOf(b);
      if (b.detail) cand.push({ b, d: this._sphere.center.distanceTo(eye) - this._sphere.radius, cost }); else load += cost;
    }
    cand.sort((p, q) => p.d - q.d);
    const drop = new Set<Batch>();
    for (const c of cand) { if (load + c.cost <= SceneModel.DETAIL_BUDGET) load += c.cost; else drop.add(c.b); }
    let same = drop.size === this.droppedDetail.size;
    if (same) for (const b of drop) if (!this.droppedDetail.has(b)) { same = false; break; }
    if (same) return;
    this.droppedDetail = drop;
    this.applyVisibility();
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
    const drop = this.interacting ? this.droppedDetail : null;
    for (const b of this.batches) {
      const off = !!drop?.has(b);
      if (b.kind === 'wire') { b.lines.visible = !off && !b.linesEmpty; continue; }   // đường dữ liệu (kiểu 05) không phải cạnh
      b.mesh.visible = !off && !b.meshEmpty;
      b.lines.visible = this.edgesOn && !off && !b.linesEmpty;   // cạnh giữ nguyên khi điều hướng, chỉ ẩn theo chunk chi tiết đang ẩn
    }
  }

  /** Điều chỉnh độ mờ cạnh theo khoảng cách zoom để tránh bệt đen khi nhìn xa hoặc cạnh dày đặc. */
  setEdgeOpacity(opacity: number) {
    if (Math.abs(this.edgeMat.opacity - opacity) > 0.01) {
      this.edgeMat.opacity = opacity;
      this.glassEdgeMat.opacity = opacity * 0.65;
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
    return this.hidden.has(entity);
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
  private mask(entity: number, visible: boolean, dirty: Set<Batch>) {
    for (const { batch, range } of this.parts.get(entity) ?? []) {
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
      for (const r of b.ranges) if (this.hidden.has(r.entity) && (r.iCount ?? r.vCount)) { hiddenAny = true; break; }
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
    for (const r of b.ranges) if (r.eCount && this.hidden.has(r.entity)) spans.push([r.eStart, r.eStart + r.eCount]);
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

  private flushDraw(dirty: Set<Batch>) {
    if (!dirty.size) return;
    for (const b of dirty) this.compactDraw(b);
    this.applyVisibility();
  }

  /** `dirty`: gom batch cần dựng lại index vẽ (gọi hàng loạt); bỏ trống thì dựng lại ngay. */
  setVisible(entity: number, visible: boolean, dirty?: Set<Batch>) {
    if (visible === !this.hidden.has(entity)) return;
    const own = dirty ?? new Set<Batch>();
    if (visible) this.hidden.delete(entity); else this.hidden.add(entity);
    this.mask(entity, visible, own);
    const tm = this.textMeshes.get(entity);
    if (tm) for (const m of tm) m.visible = visible;
    if (!dirty) this.flushDraw(own);
  }

  hide(entities: Iterable<number>) {
    const dirty = new Set<Batch>();
    for (const e of entities) this.setVisible(e, false, dirty);
    this.flushDraw(dirty);
  }

  /** Chỉ giữ lại các entity này, ẩn mọi entity khác. */
  isolate(keep: ReadonlySet<number>) {
    const allIds = new Set<number>([...this.parts.keys(), ...this.textMeshes.keys()]);
    const dirty = new Set<Batch>();
    for (const id of allIds) this.setVisible(id, keep.has(id), dirty);
    this.flushDraw(dirty);
  }

  showAll() {
    const dirty = new Set<Batch>();
    for (const id of [...this.hidden]) this.setVisible(id, true, dirty);
    this.flushDraw(dirty);
  }

  getHiddenIds(): number[] {
    return [...this.hidden];
  }

  setHiddenIds(ids: number[]) {
    const want = new Set(ids);
    const dirty = new Set<Batch>();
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
    for (const [id, parts] of this.parts) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const { batch, range } of parts) {
        const useV = range.vCount > 0;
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
          if (qx0 <= qx1) {
            const b = batch.box;
            const x0 = (qx0 / 32767) * b[3] + b[0], x1 = (qx1 / 32767) * b[3] + b[0];
            const y0 = (qy0 / 32767) * b[4] + b[1], y1 = (qy1 / 32767) * b[4] + b[1];
            const z0 = (qz0 / 32767) * b[5] + b[2], z1 = (qz1 / 32767) * b[5] + b[2];
            if (x0 < mn[0]) mn[0] = x0; if (x1 > mx[0]) mx[0] = x1;
            if (y0 < mn[1]) mn[1] = y0; if (y1 > mx[1]) mx[1] = y1;
            if (z0 < mn[2]) mn[2] = z0; if (z1 > mx[2]) mx[2] = z1;
          }
        } else {
          const arr = useV ? batch.positions : batch.edgePositions;
          for (let i = from; i < to; i += 3) for (let d = 0; d < 3; d++) {
            const x = arr[i + d];
            if (x < mn[d]) mn[d] = x;
            if (x > mx[d]) mx[d] = x;
          }
        }
      }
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

  /** Bảo đảm các batch giao tia `ray` (hoặc toàn bộ nếu không truyền `ray`) đã có BVH trước khi raycast. */
  ensureBvh(ray?: THREE.Ray) {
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

function iota(n: number): Uint32Array {
  const a = new Uint32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}
