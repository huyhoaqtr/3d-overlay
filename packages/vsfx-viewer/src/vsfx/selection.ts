/* Chọn entity bằng click: raycast (BVH) lên các batch gộp, tra bảng range để ra entity, rồi vẽ
 * highlight (mặt phủ cam mờ + viền) từ chính dữ liệu của các đoạn đó. Hỗ trợ ẩn / cô lập / hiện lại. */
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { copyPartEdges, copyPartTris, edgeRange, expandPartBox, partEdges, partTris, partVerts, triVertCount, type Batch, type SceneModel } from './buildScene';
import type { Vec3 } from './types';

/**
 * Màu highlight của đối tượng đang chọn. Màu nhận mọi dạng `THREE.ColorRepresentation`: '#ff9800', 'orange', 0xff9800…
 */
export interface SelectionStyle {
  /** màu phủ mặt (mặc định '#ff9800') */
  fillColor?: THREE.ColorRepresentation;
  /** độ đục lớp phủ mặt 0..1 (mặc định 0.35; 0 = không phủ, chỉ còn viền) */
  fillOpacity?: number;
  /** màu viền bao + cạnh của đối tượng (mặc định '#ff9800') */
  edgeColor?: THREE.ColorRepresentation;
}

export const DEFAULT_SELECTION_STYLE: Readonly<Required<SelectionStyle>> = {
  fillColor: 0xff9800, fillOpacity: 0.35, edgeColor: 0xff9800,
};

/** ghép kiểu người dùng truyền với mặc định (độ đục kẹp về 0..1) */
export function resolveSelectionStyle(s?: SelectionStyle | null): Required<SelectionStyle> {
  const op = s?.fillOpacity;
  return {
    fillColor: s?.fillColor ?? DEFAULT_SELECTION_STYLE.fillColor,
    fillOpacity: typeof op === 'number' && Number.isFinite(op) ? Math.min(1, Math.max(0, op)) : DEFAULT_SELECTION_STYLE.fillOpacity,
    edgeColor: s?.edgeColor ?? DEFAULT_SELECTION_STYLE.edgeColor,
  };
}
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
  /** danh sách handle của tất cả đối tượng đang chọn */
  handles?: string[];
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
  private style: Required<SelectionStyle> = { ...DEFAULT_SELECTION_STYLE };

  /** @param unitScale số mét của 1 đơn vị file (để báo kích thước theo mét) */
  constructor(private model: SceneModel, private cb: SelectionCallbacks, private unitScale = 1) {}

  get selectedId(): number | null {
    return this.selected.values().next().value ?? null;
  }

  get selectedIds(): ReadonlySet<number> {
    return this.selected;
  }

  /** đổi màu highlight (vẽ lại ngay nếu đang chọn) */
  setStyle(style?: SelectionStyle | null) {
    this.style = resolveSelectionStyle(style);
    if (this.selected.size) { this.rebuildHighlight(); this.cb.invalidate(); }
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
    let best: { id: number; distance: number; point?: THREE.Vector3 } | null = null;
    const isClipped = (pt: THREE.Vector3) => clippingPlanes.some(p => p.distanceToPoint(pt) < 0);
    /** giao điểm đầu tiên hợp lệ (không bị cắt / ẩn / không chọn được) trong danh sách đã xếp theo khoảng cách */
    const firstValid = (hits: THREE.Intersection[], batch: Batch | null) => {
      for (const h of hits) {
        if (clippingPlanes.length && isClipped(h.point)) continue;
        let id: number | null = null;
        if (!batch) { const ig = this.model.instMeshOf.get(h.object); if (ig && h.instanceId != null) id = ig.entityIds[h.instanceId]; }
        else if (h.faceIndex != null) id = this.model.entityAt(batch, h.faceIndex);
        if (id == null || this.model.isHidden(id) || this.model.isUnselectable(id)) continue;
        return { id, distance: h.distance, point: h.point.clone() };
      }
      return null;
    };
    // mẫu lặp: InstancedMesh.raycast thử từng instance (BVH của hình học mẫu, nhỏ: dựng hết một lần), trả instanceId
    const inst: THREE.Object3D[] = [];
    for (const g of this.model.instGroups) {
      if (g.empty) continue;
      g.meshes.forEach((m, k) => { if (!(g.parts[k].kind === 'glass' && g.parts[k].opacity === 0)) inst.push(m); });
    }
    if (inst.length) {
      if (buildBvh) this.model.ensureProtoBvh();
      best = firstValid(raycaster.intersectObjects(inst, false), null);
    }
    const dbgBatches: unknown[] = [];
    const instBest = best ? { id: best.id, handle: this.model.entityHandles[best.id], name: this.model.entityNames[best.id], d: +best.distance.toFixed(3) } : null;
    // phần nướng: batch gần trước (theo điểm vào hộp bao); hết khi batch kế tiếp bắt đầu xa hơn giao điểm tốt nhất -> chỉ dựng BVH cho batch cần
    const along = this.model.batchesAlongRay(raycaster.ray, buildBvh);
    for (const { b, t } of along) {
      if (best && t > best.distance) {
        dbgBatches.push({ kind: b.kind, t: +t.toFixed(3), breakBestD: +best.distance.toFixed(3) });
        break;
      }
      this.model.ensureBatchBvh(b);
      const rawHits = raycaster.intersectObject(b.mesh, false);
      const r = firstValid(rawHits, b);
      dbgBatches.push({
        kind: b.kind,
        t: +t.toFixed(3),
        rawHits: rawHits.slice(0, 3).map(h => {
          const eid = h.faceIndex != null ? this.model.entityAt(b, h.faceIndex) : null;
          return {
            d: +h.distance.toFixed(3),
            fi: h.faceIndex,
            eid,
            h: eid != null ? this.model.entityHandles[eid] : null,
            hid: eid != null ? this.model.isHidden(eid) : null,
            unsel: eid != null ? this.model.isUnselectable(eid) : null,
          };
        }),
        picked: r ? { id: r.id, h: this.model.entityHandles[r.id], d: +r.distance.toFixed(3) } : null,
      });
      if (r && (!best || r.distance < best.distance)) best = r;
    }
    if (buildBvh) {
      console.log('[pick-debug]', {
        firstHitOnly: (raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly,
        ray: { o: raycaster.ray.origin.toArray().map(n => +n.toFixed(3)), dir: raycaster.ray.direction.toArray().map(n => +n.toFixed(4)) },
        instBest,
        alongCount: along.length,
        batches: dbgBatches,
        final: best ? { id: best.id, h: this.model.entityHandles[best.id], name: this.model.entityNames[best.id], d: +best.distance.toFixed(3) } : null,
      });
    }
    // Đường gấp khúc (kiểu 05) mỏng nên bắt bằng dung sai theo PIXEL: Three chỉ nhận ngưỡng theo đơn vị world, nên lấy ngưỡng
    // rộng rồi lọc lại theo khoảng cách từ điểm trúng tới tia so với kích thước 1 pixel tại khoảng cách đó.
    const cam = (raycaster as THREE.Raycaster & { camera?: THREE.Camera }).camera as THREE.PerspectiveCamera | undefined;
    if (cam?.isPerspectiveCamera && this.model.batches.some(b => b.kind === 'wire')) {
      const perPx = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / Math.max(1, this.resolution.y);
      for (const h of this.wireHits(raycaster.ray, best ? best.distance : Infinity)) {
        if (best && h.distance >= best.distance) break;
        if (clippingPlanes.length && isClipped(h.point)) continue;
        if (raycaster.ray.distanceToPoint(h.point) > WIRE_PICK_PX * perPx * h.distance) continue;
        if (this.model.isHidden(h.id) || this.model.isUnselectable(h.id)) continue;
        best = h;
        break;
      }
    }
    return best;
  }

  /** hộp bao (hệ `model.group`) các đoạn của từng range trong batch đường 'wire' — tính lười một lần */
  private wireBoxes = new Map<Batch, Float32Array>();
  /** Giao điểm (gần đúng theo ngưỡng WIRE_THRESHOLD m) của tia với các đường kiểu 05, xếp theo khoảng cách. Lọc trước theo hộp bao từng đối tượng:
   *  trước đây Line.raycast của three duyệt thô MỌI đoạn của mọi batch đường có cầu bao chạm tia — MP14: 738 079 đoạn cho MỖI tia,
   *  mỗi lần rê chuột đo bắn 6–30 tia. */
  private wireHits(ray: THREE.Ray, maxDist: number): { id: number; distance: number; point: THREE.Vector3 }[] {
    const gm = this.model.group.matrixWorld;
    const gs = new THREE.Vector3().setFromMatrixScale(gm);
    const s = (gs.x + gs.y + gs.z) / 3 || 1;   // group: tỉ lệ đều (holder) + quay
    const inv = new THREE.Matrix4().copy(gm).invert();
    const lr = ray.clone().applyMatrix4(inv);   // tia trong hệ group (hướng đã chuẩn hoá lại)
    const thr = WIRE_THRESHOLD / s, thr2 = thr * thr, lMax = maxDist / s;
    const box = new THREE.Box3(), v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), onRay = new THREE.Vector3(), onSeg = new THREE.Vector3();
    const out: { id: number; distance: number; point: THREE.Vector3 }[] = [];
    for (const b of this.model.batches) {
      if (b.kind !== 'wire') continue;
      let boxes = this.wireBoxes.get(b);
      if (!boxes) {
        boxes = new Float32Array(b.ranges.length * 6);
        const mn = [0, 0, 0], mx = [0, 0, 0];
        b.ranges.forEach((r, k) => {
          mn[0] = mn[1] = mn[2] = Infinity; mx[0] = mx[1] = mx[2] = -Infinity;
          expandPartBox({ batch: b, range: r }, mn, mx);
          boxes!.set([mn[0], mn[1], mn[2], mx[0], mx[1], mx[2]], k * 6);
        });
        this.wireBoxes.set(b, boxes);
      }
      for (let k = 0; k < b.ranges.length; k++) {
        const r = b.ranges[k];
        if (!r.eCount || this.model.isHidden(r.entity)) continue;
        const o = k * 6;
        if (!(boxes[o] <= boxes[o + 3])) continue;
        box.min.set(boxes[o] - thr, boxes[o + 1] - thr, boxes[o + 2] - thr);
        box.max.set(boxes[o + 3] + thr, boxes[o + 4] + thr, boxes[o + 5] + thr);
        if (!box.containsPoint(lr.origin) && (!lr.intersectBox(box, onRay) || onRay.distanceTo(lr.origin) > lMax)) continue;
        const pts = edgeRange(b, r.eStart, r.eCount);
        let bestD = Infinity;
        const pBest = new THREE.Vector3();
        for (let i = 0; i + 5 < pts.length; i += 6) {
          v0.set(pts[i], pts[i + 1], pts[i + 2]); v1.set(pts[i + 3], pts[i + 4], pts[i + 5]);
          if (lr.distanceSqToSegment(v0, v1, onRay, onSeg) > thr2) continue;
          const d = onRay.distanceTo(lr.origin);
          if (d < bestD && onRay.clone().sub(lr.origin).dot(lr.direction) >= 0) { bestD = d; pBest.copy(onSeg); }
        }
        if (bestD < Infinity) out.push({ id: r.entity, distance: bestD * s, point: pBest.applyMatrix4(gm) });
      }
    }
    return out.sort((p, q) => p.distance - q.distance);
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

      for (const part of this.model.parts.get(id) ?? []) {
        const { batch, range } = part;
        if (batch.kind === 'glass' && batch.opacity === 0) continue;
        if (batch.kind === 'wire') {
          if (!range.eCount || (!perspCam && !orthoCam)) continue;
          const pts = partEdges(part);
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
        const t = partTris(part);
        for (let k = 0; k + 8 < t.length; k += 9) {
          a.set(t[k], t[k + 1], t[k + 2]); b.set(t[k + 3], t[k + 4], t[k + 5]); c.set(t[k + 6], t[k + 7], t[k + 8]);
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
    const mn = [0, 0, 0], mx = [0, 0, 0];
    for (const [id, parts] of this.model.parts) {
      mn[0] = mn[1] = mn[2] = Infinity; mx[0] = mx[1] = mx[2] = -Infinity;
      for (const p of parts) expandPartBox(p, mn, mx);
      if (mn[0] <= mx[0]) {
        const o = id * 6;
        boxes[o] = mn[0]; boxes[o + 1] = mn[1]; boxes[o + 2] = mn[2];
        boxes[o + 3] = mx[0]; boxes[o + 4] = mx[1]; boxes[o + 5] = mx[2];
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
      outer: for (const part of parts) {
        const { batch } = part;
        if (batch.kind === 'glass' && batch.opacity === 0) continue;
        const arr = batch.kind === 'wire' ? partEdges(part) : partVerts(part);
        for (let i = 0; i < arr.length; i += 3) {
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
        for (const part of this.model.parts.get(id) ?? []) {
          const { batch, range } = part;
          if (batch.kind === 'wire' || (batch.kind === 'glass') !== isGlass) continue;
          const vc = triVertCount(range);
          copyPartTris(part, pos, vo);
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

  /** Bounding box (toạ độ local của `model.group`, đã cộng offset bung) của một entity, hoặc null nếu không có hình. */
  getEntityBox(id: number, target = new THREE.Box3()): THREE.Box3 | null {
    this.ensureEntityBoxes();
    if (!this.entityBoxValid![id]) return null;
    const b = this.entityBoxes!, o = id * 6;
    target.min.set(b[o], b[o + 1], b[o + 2]);
    target.max.set(b[o + 3], b[o + 4], b[o + 5]);
    const off = this.model.explodeOffset(id);
    if (off) target.translate(new THREE.Vector3(off[0], off[1], off[2]));
    return target;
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
      for (const part of this.model.parts.get(id) ?? []) {
        const { batch, range } = part;
        if (batch.kind === 'wire') {   // đường gấp khúc: bbox theo đoạn thẳng
          segs += range.eCount / 2;
          if (!hasBox) {
            const e = partEdges(part);
            for (let i = 0; i < e.length; i += 3)
              for (let d = 0; d < 3; d++) { const x = e[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
          }
          continue;
        }
        tris += triVertCount(range) / 3;
        if (!hasBox) {
          const p = partVerts(part), end = p.length;
          for (let i = 0; i < end; i += 3)
            for (let d = 0; d < 3; d++) { const x = p[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
        }
      }
    }
    const count = this.selected.size;
    const firstId = this.selected.values().next().value!;
    const raw = this.model.entityNames[firstId] ?? '';
    const handles = [...this.selected].map(id => this.model.entityHandles[id] ?? `#${id}`);
    return {
      id: firstId,
      handle: count > 1 ? `${count} đối tượng` : (this.model.entityHandles[firstId] ?? `#${firstId}`),
      name: count > 1 ? 'Nhiều đối tượng' : (raw.replace(/^Od\w+?::/, '') || `Entity #${firstId}`),
      triangles: tris,
      lines: segs,
      size: tris || segs ? [0, 1, 2].map(d => (mx[d] - mn[d]) * this.unitScale) as Vec3 : [0, 0, 0],
      handles,
      ...(count > 1 ? { count } : {}),
    };
  }

  getSelectionInfo(): SelectionInfo | null {
    return this.selected.size ? this.info() : null;
  }

  getSelectedIds(): number[] {
    return [...this.selected];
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
      for (const part of this.model.parts.get(id) ?? []) {
        const { range } = part;
        const vc = triVertCount(range);
        copyPartTris(part, fill, vo);
        copyPartEdges(part, edge, eo);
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

    // nặng + không phủ mặt: không cần lưới mặt (không có pass stencil / viền bao)
    if (vN && (!heavy || this.style.fillOpacity > 0)) {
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
        const uColor = new THREE.Color(this.style.edgeColor);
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

      if (this.style.fillOpacity > 0) {
        const mesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({
          color: this.style.fillColor, transparent: true, opacity: this.style.fillOpacity, depthWrite: false, side: THREE.DoubleSide,
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        }));
        mesh.raycast = () => {};
        mesh.renderOrder = 999;
        this.highlights.push(mesh);
      }
    }

    if (eN) {
      if (heavy || eN > 100_000) {
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.BufferAttribute(edge, 3));
        const line = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: this.style.edgeColor, depthTest: false, depthWrite: false }));
        line.raycast = () => {};
        line.renderOrder = 1000;
        this.highlights.push(line);
      } else {
        const lg = new LineSegmentsGeometry();
        lg.setPositions(edge);
        // depthTest tắt: cạnh highlight luôn vẽ nổi trên model ở mọi góc nhìn (không bị che khuất).
        const mat = new LineMaterial({ color: new THREE.Color(this.style.edgeColor).getHex(), linewidth: vN ? 1 : 3, worldUnits: false, depthTest: false, depthWrite: false, transparent: true });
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
