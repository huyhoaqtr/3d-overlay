/* Chọn entity bằng click: raycast (BVH) lên các batch gộp, tra bảng range để ra entity, rồi vẽ
 * highlight (mặt phủ cam mờ + viền) từ chính dữ liệu của các đoạn đó. Hỗ trợ ẩn / cô lập / hiện lại. */
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { edgeRange, posRange, type SceneModel } from './buildScene';
import type { Vec3 } from './types';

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
}

export interface SelectionCallbacks {
  onSelect: (info: SelectionInfo | null) => void;
  onHiddenChange: (hasHidden: boolean) => void;
  /** yêu cầu vẽ lại (viewer chỉ render khi có thay đổi) */
  invalidate: () => void;
}

export class SelectionController {
  private selected: number | null = null;
  private highlights: THREE.Object3D[] = [];
  private resolution = new THREE.Vector2(1, 1);

  /** @param unitScale số mét của 1 đơn vị file (để báo kích thước theo mét) */
  constructor(private model: SceneModel, private cb: SelectionCallbacks, private unitScale = 1) {}

  get selectedId(): number | null {
    return this.selected;
  }

  setResolution(w: number, h: number) {
    this.resolution.set(w, h);
    for (const o of this.highlights) if ((o as LineSegments2).isLineSegments2) ((o as LineSegments2).material as LineMaterial).resolution.set(w, h);
  }

  /** Giao điểm gần nhất của tia với model này (bỏ đối tượng đang ẩn và mặt trong suốt 100%, vd khối 延焼ライン ở
   *  file_2.vsfx, để còn chọn được vật phía sau). Viewer gọi cho mọi model rồi chọn cái gần nhất (overlay). */
  hitTest(raycaster: THREE.Raycaster): { id: number; distance: number; point?: THREE.Vector3 } | null {
    this.model.ensureBvh();
    let best: { id: number; distance: number; point?: THREE.Vector3 } | null = null;
    const pickable = this.model.batches.filter(b => b.kind !== 'wire' && !(b.kind === 'glass' && b.opacity === 0)).map(b => b.mesh);
    for (const h of raycaster.intersectObjects(pickable, false)) {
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
        const batch = wires.find(b => b.lines === h.object);
        if (!batch || h.index == null) continue;
        if (raycaster.ray.distanceToPoint(h.point) > WIRE_PICK_PX * perPx * h.distance) continue;
        const id = this.model.entityAtEdge(batch, h.index);
        if (id == null || this.model.isHidden(id) || this.model.isUnselectable(id)) continue;
        best = { id, distance: h.distance, point: h.point.clone() };
        break;
      }
      raycaster.params.Line.threshold = prev;
    }
    return best;
  }

  select(id: number | null) {
    if (id != null && this.model.isUnselectable(id)) return;
    if (id === this.selected) return;
    this.selected = id;
    this.rebuildHighlight();
    this.cb.onSelect(id == null ? null : this.info(id));
    this.cb.invalidate();
  }

  hideSelected() {
    if (this.selected == null) return;
    this.model.hide([this.selected]);
    this.select(null);
    this.cb.onHiddenChange(this.model.hasHidden);
  }

  isolateSelected() {
    if (this.selected == null) return;
    this.model.isolate(new Set([this.selected]));
    this.cb.onHiddenChange(this.model.hasHidden);
    this.cb.invalidate();
  }

  showAll() {
    this.model.showAll();
    this.cb.onHiddenChange(false);
    this.cb.invalidate();
  }

  dispose() {
    this.clearHighlight();
  }

  private info(id: number): SelectionInfo {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    let tris = 0, segs = 0;
    for (const { batch, range } of this.model.parts.get(id) ?? []) {
      if (batch.kind === 'wire') {   // đường gấp khúc: bbox theo đoạn thẳng
        const e = batch.edgePositions, eEnd = (range.eStart + range.eCount) * 3;
        segs += range.eCount / 2;
        for (let i = range.eStart * 3; i < eEnd; i += 3)
          for (let d = 0; d < 3; d++) { const x = e[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
        continue;
      }
      const p = posRange(batch, range.vStart, range.vCount), end = p.length;
      tris += range.vCount / 3;
      for (let i = 0; i < end; i += 3)
        for (let d = 0; d < 3; d++) { const x = p[i + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
    }
    const raw = this.model.entityNames[id] ?? '';
    return {
      id,
      handle: this.model.entityHandles[id] ?? `#${id}`,
      name: raw.replace(/^Od\w+?::/, '') || `Entity #${id}`,
      triangles: tris,
      lines: segs,
      size: tris || segs ? [0, 1, 2].map(d => (mx[d] - mn[d]) * this.unitScale) as Vec3 : [0, 0, 0],
    };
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
    if (this.selected == null) return;
    const parts = this.model.parts.get(this.selected) ?? [];
    let vN = 0, eN = 0;
    for (const { range } of parts) { vN += range.vCount; eN += range.eCount; }
    const fill = new Float32Array(vN * 3), edge = new Float32Array(eN * 3);
    let vo = 0, eo = 0;
    for (const { batch, range } of parts) {
      fill.set(posRange(batch, range.vStart, range.vCount), vo);
      edge.set(edgeRange(batch, range.eStart, range.eCount), eo);
      vo += range.vCount * 3;
      eo += range.eCount * 3;
    }

    if (vN) {
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.BufferAttribute(fill, 3));

      // 1. Ghi stencil = 1 tại toàn bộ hình chiếu của đối tượng (kể cả khi bị model che khuất)
      const maskMesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({
        colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
      }));
      maskMesh.raycast = () => {};
      maskMesh.renderOrder = 997;
      this.highlights.push(maskMesh);

      // 2. Viền bao quanh (silhouette) đẩy theo pháp tuyến mượt: vẽ ngoài vùng stencil = 1 để ống tròn/mặt cong luôn có viền
      const og = new THREE.BufferGeometry();
      og.setAttribute('position', new THREE.BufferAttribute(fill, 3));
      og.setAttribute('smoothNormal', new THREE.BufferAttribute(computeSmoothNormals(fill), 3));
      const outlineMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(COLOR) },
          uResolution: { value: this.resolution },
          uWidth: { value: OUTLINE_PX },
        },
        vertexShader: `
          attribute vec3 smoothNormal;
          uniform vec2 uResolution;
          uniform float uWidth;
          void main() {
            vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            vec3 viewNormal = normalMatrix * smoothNormal;
            vec2 screenN = vec2(projectionMatrix[0][0] * viewNormal.x, projectionMatrix[1][1] * viewNormal.y);
            float len = length(screenN);
            if (len > 1e-5) {
              clipPos.xy += (screenN / len) * (uWidth * 2.0 / uResolution) * clipPos.w;
            }
            gl_Position = clipPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          void main() {
            gl_FragColor = vec4(uColor, 1.0);
            #include <colorspace_fragment>
          }
        `,
        side: THREE.DoubleSide, depthTest: false, depthWrite: false,
        stencilWrite: true, stencilWriteMask: 0x00, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
      });
      const outlineMesh = new THREE.Mesh(og, outlineMat);
      outlineMesh.raycast = () => {};
      outlineMesh.renderOrder = 998;
      this.highlights.push(outlineMesh);

      const mesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({
        color: COLOR, transparent: true, opacity: .35, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }));
      mesh.raycast = () => {};
      mesh.renderOrder = 999;
      this.highlights.push(mesh);
    }

    if (eN) {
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
    for (const o of this.highlights) this.model.group.add(o);
  }
}

/** Tính pháp tuyến mượt theo từng vị trí đỉnh (cộng dồn pháp tuyến tam giác có trọng số diện tích). */
function computeSmoothNormals(pos: Float32Array): Float32Array {
  const out = new Float32Array(pos.length);
  const acc = new Map<string, [number, number, number]>();
  const u32 = new Uint32Array(pos.buffer, pos.byteOffset, pos.length);
  const key = (i: number) => `${u32[i]},${u32[i + 1]},${u32[i + 2]}`;
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2];
    const bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    for (let v = 0; v < 9; v += 3) {
      const k = key(i + v);
      const s = acc.get(k);
      if (s) { s[0] += nx; s[1] += ny; s[2] += nz; }
      else acc.set(k, [nx, ny, nz]);
    }
  }
  for (let i = 0; i + 2 < pos.length; i += 3) {
    const s = acc.get(key(i));
    if (!s) continue;
    const len = Math.hypot(s[0], s[1], s[2]);
    if (len > 1e-12) { out[i] = s[0] / len; out[i + 1] = s[1] / len; out[i + 2] = s[2] / len; }
  }
  return out;
}
