/* Chọn entity bằng click: raycast (BVH) lên các batch gộp, tra bảng range để ra entity, rồi vẽ
 * highlight (mặt phủ cam mờ + viền) từ chính dữ liệu của các đoạn đó. Hỗ trợ ẩn / cô lập / hiện lại. */
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { copyEdgeRange, copyPosRange, edgeRange, posRange, type Batch, type PartRange, type SceneModel } from './buildScene';
import type { Vec3 } from './types';

function triVertCount(range: PartRange): number {
  return range.iCount ?? range.vCount;
}

function copyTriPosRange(batch: Batch, range: PartRange, dst: Float32Array, offset: number) {
  if (range.iCount === undefined || !batch.vIndex) {
    copyPosRange(batch, range.vStart, range.vCount, dst, offset);
    return;
  }
  const idx = batch.vIndexOrig ?? batch.vIndex;
  const iStart = range.iStart!, iCount = range.iCount;
  if (batch.posQ && batch.box) {
    const q = batch.posQ, b = batch.box, sx = b[3] / 32767, sy = b[4] / 32767, sz = b[5] / 32767;
    for (let k = 0; k < iCount; k++) {
      const vi = idx[iStart + k] * 3, o = offset + k * 3;
      dst[o] = q[vi] * sx + b[0]; dst[o + 1] = q[vi + 1] * sy + b[1]; dst[o + 2] = q[vi + 2] * sz + b[2];
    }
  } else {
    const p = batch.positions;
    for (let k = 0; k < iCount; k++) {
      const vi = idx[iStart + k] * 3, o = offset + k * 3;
      dst[o] = p[vi]; dst[o + 1] = p[vi + 1]; dst[o + 2] = p[vi + 2];
    }
  }
}

const COLOR = 0xff9800;
/** độ dày viền bao quanh (pixel) cho hình khối — khớp với linewidth = 1 của LineMaterial */
const OUTLINE_PX = 1;
/** ngưỡng thô (mét, world) khi dò đường gấp khúc; lọc tinh lại theo pixel */
const WIRE_THRESHOLD = 0.5;
/** dung sai chọn đường gấp khúc (pixel) */
const WIRE_PICK_PX = 6;

export interface SelectionInfo {
  /** chỉ số nội bộ (dùng cho chọn/ẩn và hỏi worker), không phải dữ liệu file */
  id: number;
  /** handle trong file ('0x245'; '#n' nếu không tìm được) — ID hiển thị */
  handle: string;
  name: string;
  triangles: number;
  /** số đoạn thẳng của đường gấp khúc (kiểu 05) thuộc đối tượng; 0 nếu không có */
  lines: number;
  /** bbox (dài, rộng, cao) theo MÉT, trục file (Z lên) */
  size: Vec3;
  /** tên file chứa đối tượng (overlay nhiều file); Viewer điền */
  file?: string;
  /** số lượng đối tượng đang chọn (> 1 khi chọn nhiều) */
  count?: number;
}

export interface SelectionCallbacks {
  onSelect: (info: SelectionInfo | null) => void;
  onHiddenChange: (hasHidden: boolean) => void;
  /** yêu cầu vẽ lại (viewer chỉ render khi có thay đổi) */
  invalidate: () => void;
}

export class SelectionController {
  private selected = new Set<number>();
  private highlights: THREE.Object3D[] = [];
  private colored = new Map<number, number>();
  private colorMeshes: THREE.Mesh[] = [];
  private resolution = new THREE.Vector2(1, 1);
  private entityBoxes: Float32Array | null = null;
  private entityBoxValid: Uint8Array | null = null;

  /** @param unitScale số mét của 1 đơn vị file (để báo kích thước theo mét) */
  constructor(private model: SceneModel, private cb: SelectionCallbacks, private unitScale = 1) {}

  get selectedId(): number | null {
    return this.selected.values().next().value ?? null;
  }

  get selectedIds(): ReadonlySet<number> {
    return this.selected;
  }

  setResolution(w: number, h: number) {
    this.resolution.set(w, h);
    for (const o of this.highlights) if ((o as LineSegments2).isLineSegments2) ((o as LineSegments2).material as LineMaterial).resolution.set(w, h);
  }

  /** Giao điểm gần nhất của tia với model này (bỏ đối tượng đang ẩn và mặt trong suốt 100%, vd khối 延焼ライン ở
   *  file_2.vsfx, để còn chọn được vật phía sau). Viewer gọi cho mọi model rồi chọn cái gần nhất (overlay). */
  hitTest(raycaster: THREE.Raycaster, clippingPlanes: readonly THREE.Plane[] = [], buildBvh = true): { id: number; distance: number; point?: THREE.Vector3 } | null {
    if (this.model.explodeFactor !== 0 && this.model.isGpuExplode) {
      return this.hitTestExploded(raycaster, clippingPlanes);
    }
    if (buildBvh) this.model.ensureBvh(raycaster.ray);
    let best: { id: number; distance: number; point?: THREE.Vector3 } | null = null;
    const isClipped = (pt: THREE.Vector3) => clippingPlanes.some(p => p.distanceToPoint(pt) < 0);
    const pickable = this.model.batches.filter(b => b.kind !== 'wire' && !(b.kind === 'glass' && b.opacity === 0) && b.bvh).map(b => b.mesh);
    for (const h of raycaster.intersectObjects(pickable, false)) {
      if (clippingPlanes.length && isClipped(h.point)) continue;
      const batch = this.model.batches.find(b => b.mesh === h.object);
      if (!batch || h.faceIndex == null) continue;
      const id = this.model.entityAt(batch, h.faceIndex);
      if (id == null || this.model.isHidden(id) || this.model.isUnselectable(id)) continue;
      best = { id, distance: h.distance, point: h.point.clone() };
      break;
    }
    // Đường gấp khúc (kiểu 05) mỏng nên bắt bằng dung sai theo PIXEL: Three chỉ nhận ngưỡng theo đơn vị world, nên lấy ngưỡng
    // rộng rồi lọc lại theo khoảng cách từ điểm trúng tới tia so với kích thước 1 pixel tại khoảng cách đó.
    const cam = (raycaster as THREE.Raycaster & { camera?: THREE.Camera }).camera as THREE.PerspectiveCamera | undefined;
    const wires = this.model.batches.filter(b => b.kind === 'wire');
    if (wires.length && cam?.isPerspectiveCamera) {
      const prev = raycaster.params.Line.threshold;
      // ngưỡng Three tính theo toạ độ LOCAL của đường (model có thể nhân tỉ lệ đơn vị -> mm/feet/m), nên chia cho tỉ lệ world
      const sc = new THREE.Vector3().setFromMatrixScale(wires[0].lines.matrixWorld);
      raycaster.params.Line.threshold = WIRE_THRESHOLD / (((sc.x + sc.y + sc.z) / 3) || 1);
      const perPx = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / Math.max(1, this.resolution.y);
      for (const h of raycaster.intersectObjects(wires.map(b => b.lines), false)) {
        if (best && h.distance >= best.distance) break;
        if (clippingPlanes.length && isClipped(h.point)) continue;
        const batch = wires.find(b => b.lines === h.object);
        if (!batch || h.index == null) continue;
        if (raycaster.ray.distanceToPoint(h.point) > WIRE_PICK_PX * perPx * h.distance) continue;
        // h.index là vị trí trong index buffer; index vẽ đã dồn các đoạn còn hiện (ẩn/cô lập) nên đổi về số đỉnh gốc trước khi tra range
        const eIdx = batch.lines.geometry.getIndex();
        const id = this.model.entityAtEdge(batch, eIdx ? eIdx.getX(h.index) : h.index);
        if (id == null || this.model.isHidden(id) || this.model.isUnselectable(id)) continue;
        best = { id, distance: h.distance, point: h.point.clone() };
        break;
      }
      raycaster.params.Line.threshold = prev;
    }
    return best;
  }

  private hitTestExploded(raycaster: THREE.Raycaster, clippingPlanes: readonly THREE.Plane[]): { id: number; distance: number; point?: THREE.Vector3 } | null {
    this.ensureEntityBoxes();
    const boxes = this.entityBoxes!;
    const valid = this.entityBoxValid!;
    this.model.group.updateMatrixWorld();
    const invGroup = new THREE.Matrix4().copy(this.model.group.matrixWorld).invert();
    const localRay = new THREE.Ray(
      raycaster.ray.origin.clone().applyMatrix4(invGroup),
      raycaster.ray.direction.clone().transformDirection(invGroup),
    );
    const shiftedRay = new THREE.Ray();
    const box = new THREE.Box3();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hit = new THREE.Vector3();
    const rayPt = new THREE.Vector3(), segPt = new THREE.Vector3();
    const isClipped = (pt: THREE.Vector3) => clippingPlanes.some(p => p.distanceToPoint(pt) < 0);

    const cam = (raycaster as THREE.Raycaster & { camera?: THREE.Camera }).camera;
    const perspCam = cam && (cam as THREE.PerspectiveCamera).isPerspectiveCamera ? (cam as THREE.PerspectiveCamera) : null;
    const orthoCam = cam && (cam as THREE.OrthographicCamera).isOrthographicCamera ? (cam as THREE.OrthographicCamera) : null;
    const resY = Math.max(1, this.resolution.y);
    const perspPerPx = perspCam ? (2 * Math.tan(THREE.MathUtils.degToRad(perspCam.fov) / 2)) / resY : 0;
    const orthoPerPx = orthoCam ? ((orthoCam.top - orthoCam.bottom) / Math.max(1e-6, orthoCam.zoom)) / resY : 0;
    const gScale = new THREE.Vector3().setFromMatrixScale(this.model.group.matrixWorld);
    const avgScale = ((gScale.x + gScale.y + gScale.z) / 3) || 1;
    const wireExpand = WIRE_THRESHOLD / avgScale;

    let best: { id: number; distance: number; point?: THREE.Vector3 } | null = null;
    for (let id = 0; id < valid.length; id++) {
      if (!valid[id] || this.model.isHidden(id) || this.model.isUnselectable(id)) continue;
      const off = this.model.explodeOffset(id);
      const ox = off ? off[0] : 0, oy = off ? off[1] : 0, oz = off ? off[2] : 0;
      const o = id * 6;
      box.min.set(boxes[o] + ox - wireExpand, boxes[o + 1] + oy - wireExpand, boxes[o + 2] + oz - wireExpand);
      box.max.set(boxes[o + 3] + ox + wireExpand, boxes[o + 4] + oy + wireExpand, boxes[o + 5] + oz + wireExpand);
      if (!localRay.intersectsBox(box)) continue;

      shiftedRay.origin.set(localRay.origin.x - ox, localRay.origin.y - oy, localRay.origin.z - oz);
      shiftedRay.direction.copy(localRay.direction);

      for (const { batch, range } of this.model.parts.get(id) ?? []) {
        if (batch.kind === 'glass' && batch.opacity === 0) continue;
        if (batch.kind === 'wire') {
          if (!range.eCount || (!perspCam && !orthoCam)) continue;
          const pts = edgeRange(batch, range.eStart, range.eCount);
          for (let i = 0; i + 5 < pts.length; i += 6) {
            a.set(pts[i], pts[i + 1], pts[i + 2]);
            b.set(pts[i + 3], pts[i + 4], pts[i + 5]);
            shiftedRay.distanceSqToSegment(a, b, rayPt, segPt);
            segPt.x += ox; segPt.y += oy; segPt.z += oz;
            segPt.applyMatrix4(this.model.group.matrixWorld);
            if (clippingPlanes.length && isClipped(segPt)) continue;
            const dist = raycaster.ray.origin.distanceTo(segPt);
            if (best && dist >= best.distance) continue;
            const pxWorld = perspCam ? perspPerPx * dist : orthoPerPx;
            if (raycaster.ray.distanceToPoint(segPt) > WIRE_PICK_PX * pxWorld) continue;
            best = { id, distance: dist, point: segPt.clone() };
          }
          continue;
        }
        const idx = range.iCount !== undefined ? (batch.vIndexOrig ?? batch.vIndex) : null;
        const start = range.iStart ?? range.vStart;
        const count = range.iCount ?? range.vCount;
        const q = batch.posQ;
        const pos = batch.positions;
        const bx = batch.box;

        const readV = (vi: number, out: THREE.Vector3) => {
          const p = vi * 3;
          if (q && bx) {
            out.set((q[p] / 32767) * bx[3] + bx[0], (q[p + 1] / 32767) * bx[4] + bx[1], (q[p + 2] / 32767) * bx[5] + bx[2]);
          } else {
            out.set(pos[p], pos[p + 1], pos[p + 2]);
          }
        };

        for (let k = start, end = start + count; k + 2 < end; k += 3) {
          if (idx) {
            readV(idx[k], a); readV(idx[k + 1], b); readV(idx[k + 2], c);
          } else {
            readV(k, a); readV(k + 1, b); readV(k + 2, c);
          }
          if (!shiftedRay.intersectTriangle(a, b, c, false, hit)) continue;
          hit.x += ox; hit.y += oy; hit.z += oz;
          hit.applyMatrix4(this.model.group.matrixWorld);
          if (clippingPlanes.length && isClipped(hit)) continue;
          const dist = raycaster.ray.origin.distanceTo(hit);
          if (!best || dist < best.distance) {
            best = { id, distance: dist, point: hit.clone() };
          }
        }
      }
    }
    return best;
  }

  /** Hình học của model vừa dịch (bung): hộp bao theo đối tượng cũ không còn đúng, vẽ lại viền chọn và màu tô theo vị trí mới. */
  refreshGeometry() {
    this.entityBoxes = null;
    this.rebuildHighlight();
    if (this.colored.size) this.rebuildColors();
    this.cb.invalidate();
  }

  private commitSelection() {
    this.rebuildHighlight();
    this.cb.onSelect(this.selected.size ? this.info() : null);
    this.cb.invalidate();
  }

  select(id: number | null) {
    if (id != null && this.model.isUnselectable(id)) return;
    if (id == null && this.selected.size === 0) return;
    if (id != null && this.selected.size === 1 && this.selected.has(id)) return;
    this.selected.clear();
    if (id != null) this.selected.add(id);
    this.commitSelection();
  }

  toggle(id: number) {
    if (this.model.isUnselectable(id)) return;
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
    this.commitSelection();
  }

  selectMany(ids: Iterable<number>, additive = false) {
    if (!additive) this.selected.clear();
    for (const id of ids) {
      if (!this.model.isUnselectable(id) && !this.model.isHidden(id)) this.selected.add(id);
    }
    this.commitSelection();
  }

  private ensureEntityBoxes() {
    if (this.entityBoxes) return;
    const n = this.model.entityCount;
    const boxes = new Float32Array(n * 6);
    const valid = new Uint8Array(n);
    for (const [id, parts] of this.model.parts) {
      let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
      for (const { batch, range } of parts) {
        const wire = batch.kind === 'wire';
        const q = wire ? batch.edgeQ : batch.posQ;
        const start = (wire ? range.eStart : range.vStart) * 3;
        const count = (wire ? range.eCount : range.vCount) * 3;
        if (q && batch.box) {
          let qx0 = 32767, qy0 = 32767, qz0 = 32767, qx1 = -32768, qy1 = -32768, qz1 = -32768;
          for (let i = start, end = start + count; i < end; i += 3) {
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
            if (x0 < mnx) mnx = x0; if (x1 > mxx) mxx = x1;
            if (y0 < mny) mny = y0; if (y1 > mxy) mxy = y1;
            if (z0 < mnz) mnz = z0; if (z1 > mxz) mxz = z1;
          }
        } else {
          const arr = wire ? batch.edgePositions : batch.positions;
          for (let i = start, end = start + count; i < end; i += 3) {
            const x = arr[i], y = arr[i + 1], z = arr[i + 2];
            if (x < mnx) mnx = x; if (x > mxx) mxx = x;
            if (y < mny) mny = y; if (y > mxy) mxy = y;
            if (z < mnz) mnz = z; if (z > mxz) mxz = z;
          }
        }
      }
      if (mnx <= mxx) {
        const o = id * 6;
        boxes[o] = mnx; boxes[o + 1] = mny; boxes[o + 2] = mnz;
        boxes[o + 3] = mxx; boxes[o + 4] = mxy; boxes[o + 5] = mxz;
        valid[id] = 1;
      }
    }
    this.entityBoxes = boxes;
    this.entityBoxValid = valid;
  }

  /** Tìm các entity nằm trong khung chọn NDC [x0..x1] × [y0..y1] (crossing=true: chạm khung, false: nằm gọn trong khung). */
  boxSelect(x0: number, y0: number, x1: number, y1: number, mvp: THREE.Matrix4, crossing: boolean, localClippingPlanes: readonly THREE.Plane[] = []): number[] {
    this.ensureEntityBoxes();
    const boxes = this.entityBoxes!;
    const valid = this.entityBoxValid!;
    const e = mvp.elements;
    const hasClip = localClippingPlanes.length > 0;
    const tmpV = new THREE.Vector3();
    const isVertClipped = (vx: number, vy: number, vz: number) => {
      tmpV.set(vx, vy, vz);
      for (let p = 0; p < localClippingPlanes.length; p++) if (localClippingPlanes[p].distanceToPoint(tmpV) < 0) return true;
      return false;
    };
    const out: number[] = [];
    for (let id = 0; id < valid.length; id++) {
      if (!valid[id] || this.model.isHidden(id) || this.model.isUnselectable(id)) continue;
      const o = id * 6;
      const off = this.model.explodeOffset(id);
      const ox = off ? off[0] : 0, oy = off ? off[1] : 0, oz = off ? off[2] : 0;
      const bx0 = boxes[o] + ox, by0 = boxes[o + 1] + oy, bz0 = boxes[o + 2] + oz;
      const bx1 = boxes[o + 3] + ox, by1 = boxes[o + 4] + oy, bz1 = boxes[o + 5] + oz;
      if (hasClip) {
        let allClippedBySomePlane = false;
        for (let p = 0; p < localClippingPlanes.length; p++) {
          const pl = localClippingPlanes[p];
          let anyKeep = false;
          for (let c = 0; c < 8; c++) {
            tmpV.set(c & 1 ? bx1 : bx0, c & 2 ? by1 : by0, c & 4 ? bz1 : bz0);
            if (pl.distanceToPoint(tmpV) >= 0) { anyKeep = true; break; }
          }
          if (!anyKeep) { allClippedBySomePlane = true; break; }
        }
        if (allClippedBySomePlane) continue;
      }
      let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
      let inFront = 0, insideAll = true;
      for (let c = 0; c < 8; c++) {
        const vx = c & 1 ? bx1 : bx0;
        const vy = c & 2 ? by1 : by0;
        const vz = c & 4 ? bz1 : bz0;
        const cw = e[3] * vx + e[7] * vy + e[11] * vz + e[15];
        if (cw <= 1e-6) { insideAll = false; continue; }
        inFront++;
        const nx = (e[0] * vx + e[4] * vy + e[8] * vz + e[12]) / cw;
        const ny = (e[1] * vx + e[5] * vy + e[9] * vz + e[13]) / cw;
        const nz = (e[2] * vx + e[6] * vy + e[10] * vz + e[14]) / cw;
        if (nx < pMinX) pMinX = nx; if (nx > pMaxX) pMaxX = nx;
        if (ny < pMinY) pMinY = ny; if (ny > pMaxY) pMaxY = ny;
        if (nz < -1 || nz > 1 || nx < x0 || nx > x1 || ny < y0 || ny > y1) insideAll = false;
      }
      if (!inFront) continue;
      if (insideAll && !hasClip) { out.push(id); continue; }
      if (!crossing && !insideAll) continue;
      if (pMaxX < x0 || pMinX > x1 || pMaxY < y0 || pMinY > y1) continue;
      // Kiểm tra chính xác xem có đỉnh nào (không bị cắt) lọt vào khung chọn không
      let hit = false;
      const parts = this.model.parts.get(id) ?? [];
      outer: for (const { batch, range } of parts) {
        if (batch.kind === 'glass' && batch.opacity === 0) continue;
        const wire = batch.kind === 'wire';
        const q = wire ? batch.edgeQ : batch.posQ;
        if (q && batch.box) {
          const b = batch.box, sx = b[3] / 32767, sy = b[4] / 32767, sz = b[5] / 32767;
          const start = (wire ? range.eStart : range.vStart) * 3;
          const end = start + (wire ? range.eCount : range.vCount) * 3;
          for (let i = start; i < end; i += 3) {
            const vx = q[i] * sx + b[0] + ox, vy = q[i + 1] * sy + b[1] + oy, vz = q[i + 2] * sz + b[2] + oz;
            if (hasClip && isVertClipped(vx, vy, vz)) continue;
            const cw = e[3] * vx + e[7] * vy + e[11] * vz + e[15];
            if (cw <= 1e-6) continue;
            const nx = (e[0] * vx + e[4] * vy + e[8] * vz + e[12]) / cw;
            const ny = (e[1] * vx + e[5] * vy + e[9] * vz + e[13]) / cw;
            const nz = (e[2] * vx + e[6] * vy + e[10] * vz + e[14]) / cw;
            if (nz >= -1 && nz <= 1 && nx >= x0 && nx <= x1 && ny >= y0 && ny <= y1) { hit = true; break outer; }
          }
        } else {
          const arr = wire ? batch.edgePositions : batch.positions;
          const start = (wire ? range.eStart : range.vStart) * 3;
          const end = start + (wire ? range.eCount : range.vCount) * 3;
          for (let i = start; i < end; i += 3) {
            const vx = arr[i] + ox, vy = arr[i + 1] + oy, vz = arr[i + 2] + oz;
            if (hasClip && isVertClipped(vx, vy, vz)) continue;
            const cw = e[3] * vx + e[7] * vy + e[11] * vz + e[15];
            if (cw <= 1e-6) continue;
            const nx = (e[0] * vx + e[4] * vy + e[8] * vz + e[12]) / cw;
            const ny = (e[1] * vx + e[5] * vy + e[9] * vz + e[13]) / cw;
            const nz = (e[2] * vx + e[6] * vy + e[10] * vz + e[14]) / cw;
            if (nz >= -1 && nz <= 1 && nx >= x0 && nx <= x1 && ny >= y0 && ny <= y1) { hit = true; break outer; }
          }
        }
      }
      if (hit) out.push(id);
    }
    return out;
  }

  hideSelected() {
    if (!this.selected.size) return;
    this.model.hide(this.selected);
    this.select(null);
    if (this.colored.size) this.rebuildColors();
    this.cb.onHiddenChange(this.model.hasHidden);
  }

  isolateSelected() {
    if (!this.selected.size) return;
    this.model.isolate(this.selected);
    if (this.colored.size) this.rebuildColors();
    this.cb.onHiddenChange(this.model.hasHidden);
    this.cb.invalidate();
  }

  showAll() {
    this.model.showAll();
    if (this.colored.size) this.rebuildColors();
    this.cb.onHiddenChange(false);
    this.cb.invalidate();
  }

  setSelectedColor(color: number | null) {
    if (!this.selected.size) return;
    for (const id of this.selected) {
      if (color == null) this.colored.delete(id);
      else this.colored.set(id, color);
    }
    this.rebuildColors();
    this.cb.invalidate();
  }

  clearAllColors() {
    if (!this.colored.size) return;
    this.colored.clear();
    this.rebuildColors();
    this.cb.invalidate();
  }

  getColors(): [number, number][] {
    return [...this.colored.entries()];
  }

  setColors(entries: [number, number][]) {
    if (!this.colored.size && !entries.length) return;
    this.colored.clear();
    for (const [id, col] of entries) this.colored.set(id, col);
    this.rebuildColors();
    this.cb.invalidate();
  }

  dispose() {
    this.clearHighlight();
    this.clearColors();
  }

  private clearColors() {
    for (const m of this.colorMeshes) {
      m.parent?.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.colorMeshes = [];
  }

  private rebuildColors() {
    this.clearColors();
    if (!this.colored.size) return;
    let vOpq = 0, vGlass = 0;
    for (const [id] of this.colored) {
      if (this.model.isHidden(id)) continue;
      for (const { batch, range } of this.model.parts.get(id) ?? []) {
        if (batch.kind === 'wire') continue;
        if (batch.kind === 'glass') vGlass += triVertCount(range);
        else vOpq += triVertCount(range);
      }
    }
    const buildLayer = (vN: number, isGlass: boolean) => {
      if (!vN) return;
      const pos = new Float32Array(vN * 3);
      const col = new Float32Array(vN * 3);
      const c = new THREE.Color();
      let vo = 0;
      for (const [id, hex] of this.colored) {
        if (this.model.isHidden(id)) continue;
        c.setHex(hex);
        for (const { batch, range } of this.model.parts.get(id) ?? []) {
          if (batch.kind === 'wire' || (batch.kind === 'glass') !== isGlass) continue;
          const vc = triVertCount(range);
          copyTriPosRange(batch, range, pos, vo);
          const off = this.model.explodeOffset(id);
          if (off) {
            for (let i = vo, end = vo + vc * 3; i < end; i += 3) {
              pos[i] += off[0]; pos[i + 1] += off[1]; pos[i + 2] += off[2];
            }
          }
          for (let i = vo, end = vo + vc * 3; i < end; i += 3) {
            col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
          }
          vo += vc * 3;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
        vertexColors: true, side: THREE.DoubleSide, flatShading: true,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        ...(isGlass ? { transparent: true, opacity: 0.35, depthWrite: false } : {}),
      }));
      mesh.raycast = () => {};
      mesh.renderOrder = isGlass ? 3 : 2;
      this.model.group.add(mesh);
      this.colorMeshes.push(mesh);
    };
    buildLayer(vOpq, false);
    buildLayer(vGlass, true);
  }

  /** Duyệt các entity (không ẩn) có hộp bao (đã cộng offset bung) giao với hình cầu world. */
  forEachEntityInSphere(worldCenter: THREE.Vector3, worldRadius: number, cb: (id: number, off: [number, number, number] | null) => void) {
    this.ensureEntityBoxes();
    const boxes = this.entityBoxes!;
    const valid = this.entityBoxValid!;
    this.model.group.updateMatrixWorld();
    const inv = new THREE.Matrix4().copy(this.model.group.matrixWorld).invert();
    const localCenter = worldCenter.clone().applyMatrix4(inv);
    const sc = new THREE.Vector3().setFromMatrixScale(this.model.group.matrixWorld);
    const minScale = Math.max(1e-6, Math.min(sc.x, sc.y, sc.z));
    const sphere = new THREE.Sphere(localCenter, worldRadius / minScale);
    const box = new THREE.Box3();
    for (let id = 0; id < valid.length; id++) {
      if (!valid[id] || this.model.isHidden(id)) continue;
      const off = this.model.explodeOffset(id);
      const ox = off ? off[0] : 0, oy = off ? off[1] : 0, oz = off ? off[2] : 0;
      const o = id * 6;
      box.min.set(boxes[o] + ox, boxes[o + 1] + oy, boxes[o + 2] + oz);
      box.max.set(boxes[o + 3] + ox, boxes[o + 4] + oy, boxes[o + 5] + oz);
      if (sphere.intersectsBox(box)) cb(id, off);
    }
  }

  /** Bounding box (toạ độ local của `model.group`) của các entity đang chọn, hoặc null nếu rỗng. */
  getSelectionBox(): THREE.Box3 | null {
    if (!this.selected.size) return null;
    this.ensureEntityBoxes();
    const boxes = this.entityBoxes!;
    const valid = this.entityBoxValid!;
    const mn = new THREE.Vector3(Infinity, Infinity, Infinity);
    const mx = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    let any = false;
    for (const id of this.selected) {
      if (!valid[id]) continue;
      const o = id * 6;
      if (boxes[o] < mn.x) mn.x = boxes[o];
      if (boxes[o + 1] < mn.y) mn.y = boxes[o + 1];
      if (boxes[o + 2] < mn.z) mn.z = boxes[o + 2];
      if (boxes[o + 3] > mx.x) mx.x = boxes[o + 3];
      if (boxes[o + 4] > mx.y) mx.y = boxes[o + 4];
      if (boxes[o + 5] > mx.z) mx.z = boxes[o + 5];
      any = true;
    }
    return any ? new THREE.Box3(mn, mx) : null;
  }

  private info(): SelectionInfo {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    let tris = 0, segs = 0;
    const boxes = this.entityBoxes, valid = this.entityBoxValid;
    for (const id of this.selected) {
      const hasBox = !!(boxes && valid?.[id]);
      if (hasBox) {
        const o = id * 6;
        if (boxes[o] < mn[0]) mn[0] = boxes[o]; if (boxes[o + 3] > mx[0]) mx[0] = boxes[o + 3];
        if (boxes[o + 1] < mn[1]) mn[1] = boxes[o + 1]; if (boxes[o + 4] > mx[1]) mx[1] = boxes[o + 4];
        if (boxes[o + 2] < mn[2]) mn[2] = boxes[o + 2]; if (boxes[o + 5] > mx[2]) mx[2] = boxes[o + 5];
      }
      for (const { batch, range } of this.model.parts.get(id) ?? []) {
        if (batch.kind === 'wire') {   // đường gấp khúc: bbox theo đoạn thẳng
          segs += range.eCount / 2;
          if (!hasBox) {
            const e = batch.edgePositions, eEnd = (range.eStart + range.eCount) * 3;
            for (let i = range.eStart * 3; i < eEnd; i += 3)
              for (let d = 0; d < 3; d++) { const x = e[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
          }
          continue;
        }
        tris += triVertCount(range) / 3;
        if (!hasBox) {
          const p = posRange(batch, range.vStart, range.vCount), end = p.length;
          for (let i = 0; i < end; i += 3)
            for (let d = 0; d < 3; d++) { const x = p[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
        }
      }
    }
    const count = this.selected.size;
    const firstId = this.selected.values().next().value!;
    const raw = this.model.entityNames[firstId] ?? '';
    return {
      id: firstId,
      handle: count > 1 ? `${count} đối tượng` : (this.model.entityHandles[firstId] ?? `#${firstId}`),
      name: count > 1 ? 'Nhiều đối tượng' : (raw.replace(/^Od\w+?::/, '') || `Entity #${firstId}`),
      triangles: tris,
      lines: segs,
      size: tris || segs ? [0, 1, 2].map(d => (mx[d] - mn[d]) * this.unitScale) as Vec3 : [0, 0, 0],
      ...(count > 1 ? { count } : {}),
    };
  }

  getSelectionInfo(): SelectionInfo | null {
    return this.selected.size ? this.info() : null;
  }

  private clearHighlight() {
    for (const o of this.highlights) {
      o.parent?.remove(o);
      const m = o as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.highlights = [];
  }

  private rebuildHighlight() {
    this.clearHighlight();
    if (!this.selected.size) return;
    let vN = 0, eN = 0;
    for (const id of this.selected) {
      for (const { range } of this.model.parts.get(id) ?? []) { vN += triVertCount(range); eN += range.eCount; }
    }
    const fill = new Float32Array(vN * 3), edge = new Float32Array(eN * 3);
    let vo = 0, eo = 0;
    for (const id of this.selected) {
      const off = this.model.explodeOffset(id);
      for (const { batch, range } of this.model.parts.get(id) ?? []) {
        const vc = triVertCount(range);
        copyTriPosRange(batch, range, fill, vo);
        copyEdgeRange(batch, range.eStart, range.eCount, edge, eo);
        if (off) {
          for (let i = vo, end = vo + vc * 3; i < end; i += 3) {
            fill[i] += off[0]; fill[i + 1] += off[1]; fill[i + 2] += off[2];
          }
          for (let i = eo, end = eo + range.eCount * 3; i < end; i += 3) {
            edge[i] += off[0]; edge[i + 1] += off[1]; edge[i + 2] += off[2];
          }
        }
        vo += vc * 3;
        eo += range.eCount * 3;
      }
    }
    // Khi chọn quá nhiều đối tượng (> 200 hoặc > 3M đỉnh), bỏ 5 pass stencil/outline và dùng LineSegments nhẹ để xoay mượt 60fps
    const heavy = this.selected.size > 200 || vN > 3_000_000;

    if (vN) {
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.BufferAttribute(fill, 3));

      if (!heavy) {
        // 1. Ghi stencil = 1 tại toàn bộ hình chiếu của đối tượng (kể cả khi bị model che khuất)
        const maskMesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({
          colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
          stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc,
          stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
        }));
        maskMesh.raycast = () => {};
        maskMesh.renderOrder = 997;
        this.highlights.push(maskMesh);

        // 2. Viền bao quanh (silhouette) 4 hướng ±1px trên màn hình ngoài vùng stencil = 1:
        //    không cần tính smoothNormal trên CPU (tránh đơ 2-3s với object hàng triệu đỉnh như 3042959).
        const outlineVS = `
          #include <clipping_planes_pars_vertex>
          uniform vec2 uResolution;
          uniform vec2 uOffset;
          void main() {
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            #include <clipping_planes_vertex>
            vec4 clipPos = projectionMatrix * mvPosition;
            clipPos.xy += uOffset * (2.0 / uResolution) * clipPos.w;
            gl_Position = clipPos;
          }
        `;
        const outlineFS = `
          #include <clipping_planes_pars_fragment>
          uniform vec3 uColor;
          void main() {
            #include <clipping_planes_fragment>
            gl_FragColor = vec4(uColor, 1.0);
            #include <colorspace_fragment>
          }
        `;
        const uColor = new THREE.Color(COLOR);
        const dirs: [number, number][] = [[OUTLINE_PX, 0], [-OUTLINE_PX, 0], [0, OUTLINE_PX], [0, -OUTLINE_PX]];
        for (const [dx, dy] of dirs) {
          const outlineMat = new THREE.ShaderMaterial({
            uniforms: {
              uColor: { value: uColor },
              uResolution: { value: this.resolution },
              uOffset: { value: new THREE.Vector2(dx, dy) },
            },
            vertexShader: outlineVS,
            fragmentShader: outlineFS,
            clipping: true,
            side: THREE.DoubleSide, depthTest: false, depthWrite: false,
            stencilWrite: true, stencilWriteMask: 0x00, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
            stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
          });
          const outlineMesh = new THREE.Mesh(fg, outlineMat);
          outlineMesh.raycast = () => {};
          outlineMesh.renderOrder = 998;
          this.highlights.push(outlineMesh);
        }
      }

      const mesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({
        color: COLOR, transparent: true, opacity: .35, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }));
      mesh.raycast = () => {};
      mesh.renderOrder = 999;
      this.highlights.push(mesh);
    }

    if (eN) {
      if (heavy || eN > 100_000) {
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.BufferAttribute(edge, 3));
        const line = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: COLOR, depthTest: false, depthWrite: false }));
        line.raycast = () => {};
        line.renderOrder = 1000;
        this.highlights.push(line);
      } else {
        const lg = new LineSegmentsGeometry();
        lg.setPositions(edge);
        // depthTest tắt: cạnh highlight luôn vẽ nổi trên model ở mọi góc nhìn (không bị che khuất).
        const mat = new LineMaterial({ color: COLOR, linewidth: vN ? 1 : 3, worldUnits: false, depthTest: false, depthWrite: false, transparent: true });
        mat.resolution.copy(this.resolution);
        const line = new LineSegments2(lg, mat);
        line.raycast = () => {};
        line.renderOrder = 1000;
        this.highlights.push(line);
      }
    }
    for (const o of this.highlights) this.model.group.add(o);
  }
}
