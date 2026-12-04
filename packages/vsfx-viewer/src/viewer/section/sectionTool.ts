import * as THREE from 'three';
import type { SectionType } from '../../types/nav';
import type { ViewerContext } from '../types';

/**
 * Mặt phẳng cắt có tay nắm (kiểu Autodesk Viewer), dùng cho cả 3 trục:
 *  - khung chữ nhật mảnh thể hiện mặt phẳng;
 *  - MŨI TÊN dọc pháp tuyến: kéo để tịnh tiến mặt phẳng (về phía phần bị cắt bỏ);
 *  - hai CUNG (đỏ, xanh) quanh hai trục nằm trong mặt phẳng: kéo để xoay mặt phẳng quanh chúng; rê vào thì hiện cả vòng tròn vàng;
 *  - NHẤP ĐÚP vào KHUNG mặt phẳng (viền khung, hoặc chỗ trống bên trong khung) để lật hướng cắt (đổi phần bị cắt bỏ).
 * Gizmo vẽ ở một lượt riêng sau cảnh chính (không bị chính mặt phẳng cắt cắt mất, luôn nằm trên) và giữ kích thước cố định trên màn hình.
 * Chọn tay nắm theo KHOẢNG CÁCH PIXEL tới hình chiếu của chúng (không raycast mesh) nên không phụ thuộc kích thước model.
 * Trục theo toạ độ FILE: X = x, Y = y (mặt đứng kia), Z = độ cao (Z lên). Pháp tuyến hướng về phần được GIỮ LẠI (đúng quy ước clippingPlanes).
 */
export interface SectionState {
  type: Exclude<SectionType, null>;
  point: [number, number, number];
  normal: [number, number, number];
}

export interface SectionTool {
  /** bật mặt phẳng cắt theo trục (đặt lại vị trí về tâm mô hình) hoặc tắt (null) */
  setType(type: SectionType): void;
  getState(): SectionState | null;
  restore(state: SectionState | null): void;
  /** lật hướng cắt: phần đang bị cắt bỏ hiện lại, phần kia bị cắt */
  flip(): void;
  /**
   * Nhấp đúp tại (x, y) px của canvas: trúng viền khung mặt phẳng, hoặc trúng vùng bên trong khung mà không
   * trúng vật nào (`overModel` = false) thì lật hướng cắt và trả true; không thì false (để chọn vật như thường).
   */
  clickAt(x: number, y: number, overModel: boolean): boolean;
  /** vẽ gizmo (gọi sau khi dựng cảnh chính) */
  render(): void;
  dispose(): void;
}

type Handle = 'arrow' | 'rotU' | 'rotV';

// pháp tuyến (scene, Y lên) của từng trục file: world quay Z-lên -> Y-lên nên file Y = scene −Z, file Z = scene Y
const AXIS_NORMAL: Record<'x' | 'y' | 'z', [number, number, number]> = {
  x: [-1, 0, 0],
  y: [0, 0, -1],
  z: [0, -1, 0],
};

const GIZMO_PX = 50;
const ARM = 1.8;              // chiều dài tay (đơn vị gizmo): mũi tên từ tâm mặt phẳng tới chấm xanh; hai cung có bán kính này, tâm ở tâm mặt phẳng          // kích thước gizmo trên màn hình (px)
const PICK_PX = 10;           // bán kính chọn tay nắm (px)
const ARC_HALF = (55 * Math.PI) / 180;
const CAP_UPDATE_MS = 140;    // giãn cách cập nhật nắp mặt cắt khi đang kéo
const RED = 0xe03a3a, BLUE = 0x2a54ff, YELLOW = 0xffd400, WHITE = 0xffffff;

export function createSectionTool(c: ViewerContext): SectionTool {
  const dom = c.renderer.domElement;

  // ---- trạng thái mặt phẳng: tâm P và khung trực chuẩn (u, v nằm trong mặt phẳng, n = pháp tuyến)
  const P = new THREE.Vector3();
  const u = new THREE.Vector3(1, 0, 0), v = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3(0, 0, 1);
  const plane = new THREE.Plane();
  let type: SectionType = null;
  let hovered: Handle | null = null;
  let drag: null | { handle: Handle; start: ReturnType<typeof snapshot>; ref: number; pointerId: number } = null;

  const snapshot = () => ({ P: P.clone(), u: u.clone(), v: v.clone(), n: n.clone() });

  // ---- gizmo (đơn vị: bán kính 1 = GIZMO_PX pixel)
  const scene = new THREE.Scene();
  const outlineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-1, -1, 0), new THREE.Vector3(1, -1, 0), new THREE.Vector3(1, 1, 0), new THREE.Vector3(-1, 1, 0),
  ]);
  const outlineMat = new THREE.LineBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.9, depthTest: false });
  const outline = new THREE.LineLoop(outlineGeo, outlineMat);
  outline.matrixAutoUpdate = false;
  outline.renderOrder = 1;
  scene.add(outline);

  const gizmo = new THREE.Group();
  gizmo.matrixAutoUpdate = false;
  scene.add(gizmo);

  const mat = (color: number) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
  const outlineBack = () => new THREE.MeshBasicMaterial({ color: 0x20242c, side: THREE.BackSide, depthTest: false });

  // mũi tên (hướng −n, tức về phía phần bị cắt bỏ) từ tâm mặt phẳng, dừng cách chấm xanh một khoảng GAP; trắng có viền tối
  const GAP = 0.45;                       // khoảng hở giữa đầu mũi tên và chấm xanh / hai cung
  const HEAD = 0.24, SHAFT = ARM - GAP - HEAD;
  const shaftGeo = new THREE.CylinderGeometry(0.02, 0.02, SHAFT, 12).rotateX(Math.PI / 2).translate(0, 0, -SHAFT / 2);
  const coneGeo = new THREE.ConeGeometry(0.065, HEAD, 20).rotateX(-Math.PI / 2).translate(0, 0, -(SHAFT + HEAD / 2));
  const arrowFill = [new THREE.Mesh(shaftGeo, mat(WHITE)), new THREE.Mesh(coneGeo, mat(WHITE))];
  // viền tối: bản lớn hơn một chút CÙNG TÂM (không scale quanh gốc, vì hình học đã dời khỏi gốc)
  const shaftEdgeGeo = new THREE.CylinderGeometry(0.034, 0.034, SHAFT + 0.04, 12).rotateX(Math.PI / 2).translate(0, 0, -SHAFT / 2);
  const coneEdgeGeo = new THREE.ConeGeometry(0.095, HEAD + 0.06, 20).rotateX(-Math.PI / 2).translate(0, 0, -(SHAFT + HEAD / 2));
  const arrowEdge = [new THREE.Mesh(shaftEdgeGeo, outlineBack()), new THREE.Mesh(coneEdgeGeo, outlineBack())];
  for (const m of arrowEdge) m.renderOrder = 2;
  for (const m of arrowFill) m.renderOrder = 3;
  gizmo.add(...arrowEdge, ...arrowFill);

  // chấm xanh ở đầu mũi tên = nơi hai cung giao nhau (điểm kéo xoay)
  const pivot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), mat(BLUE));
  pivot.position.set(0, 0, -ARM);
  pivot.renderOrder = 4;
  gizmo.add(pivot);

  // cung xoay: quanh trục u (nằm trong mặt phẳng yz của khung) và quanh trục v (mặt phẳng xz); vòng đầy đủ chỉ hiện khi rê vào
  const arcPoints = (axis: 'u' | 'v', a0: number, a1: number, steps: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      // cung tròn tâm ở tâm mặt phẳng, bán kính ARM, quanh hướng mũi tên (−z cục bộ = −n): giao nhau đúng tại chấm xanh ở đầu mũi tên
      pts.push(axis === 'u' ? new THREE.Vector3(0, Math.sin(a) * ARM, -Math.cos(a) * ARM) : new THREE.Vector3(Math.sin(a) * ARM, 0, -Math.cos(a) * ARM));
    }
    return pts;
  };
  const mkArc = (axis: 'u' | 'v', color: number) => {
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arcPoints(axis, -ARC_HALF, ARC_HALF, 24)), 32, 0.02, 8, false);
    const m = new THREE.Mesh(g, mat(color));
    m.renderOrder = 5;
    return m;
  };
  const mkRing = (axis: 'u' | 'v') => {
    const g = new THREE.TorusGeometry(ARM, 0.016, 8, 96);
    if (axis === 'u') g.rotateY(Math.PI / 2); else g.rotateX(Math.PI / 2);   // vòng nằm trong mặt phẳng vuông góc với trục quay
    const m = new THREE.Mesh(g, mat(YELLOW));
    m.visible = false;
    m.renderOrder = 6;
    return m;
  };
  const arcU = mkArc('u', RED), arcV = mkArc('v', BLUE), ringU = mkRing('u'), ringV = mkRing('v');
  gizmo.add(arcU, arcV, ringU, ringV);

  const setColors = () => {
    const act = drag?.handle ?? hovered;
    (arcU.material as THREE.MeshBasicMaterial).color.setHex(act === 'rotU' ? YELLOW : RED);
    (arcV.material as THREE.MeshBasicMaterial).color.setHex(act === 'rotV' ? YELLOW : BLUE);
    ringU.visible = act === 'rotU';
    ringV.visible = act === 'rotV';
    for (const m of arrowFill) (m.material as THREE.MeshBasicMaterial).color.setHex(act === 'arrow' ? YELLOW : WHITE);
  };

  // ---- đồng bộ mặt phẳng cắt của renderer + nắp mặt cắt
  let lastCaps = 0;
  const applyPlane = (final: boolean) => {
    plane.setFromNormalAndCoplanarPoint(n, P);
    const now = performance.now();
    if (final || now - lastCaps > CAP_UPDATE_MS) { lastCaps = now; c.updateSectionCaps(final ? undefined : { interactive: true }); }
    c.invalidate();
  };

  const setFrame = (nx: number, ny: number, nz: number) => {
    n.set(nx, ny, nz).normalize();
    const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    u.crossVectors(ref, n).normalize();
    v.crossVectors(n, u).normalize();
  };

  const setType = (next: SectionType) => {
    if (next === type) return;
    type = next;
    hovered = null;
    drag = null;
    if (!next) {
      c.renderer.clippingPlanes = [];
      c.updateSectionCaps();
      dom.style.cursor = prevCursor ?? dom.style.cursor;
      prevCursor = null;
      c.invalidate();
      return;
    }
    const a = AXIS_NORMAL[next];
    P.set(0, 0, 0);                                       // tâm mô hình (gốc `world` đặt theo tâm layer đầu tiên)
    setFrame(a[0], a[1], a[2]);
    plane.setFromNormalAndCoplanarPoint(n, P);
    c.renderer.clippingPlanes = [plane];
    setColors();
    c.updateSectionCaps();
    c.invalidate();
  };

  // ---- hình học theo khung hiện tại
  const wppAt = (p: THREE.Vector3) => {         // mét thế giới trên mỗi pixel màn hình tại điểm p
    const cam = c.camera, h = Math.max(1, c.size[1]);
    if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
      const o = cam as THREE.OrthographicCamera;
      return (o.top - o.bottom) / o.zoom / h;
    }
    const pc = cam as THREE.PerspectiveCamera;
    return (2 * cam.position.distanceTo(p) * Math.tan(THREE.MathUtils.degToRad(pc.fov) / 2)) / h;
  };
  const gizmoScale = () => GIZMO_PX * wppAt(P);
  const placeGizmo = () => {
    const s = gizmoScale();
    gizmo.matrix.makeBasis(u, v, n).scale(new THREE.Vector3(s, s, s)).setPosition(P);
    gizmo.matrixWorld.copy(gizmo.matrix);
    const half = Math.max(1, c.modelRadius) * 0.9;
    outline.matrix.makeBasis(u, v, n).scale(new THREE.Vector3(half, half, half)).setPosition(P);
    outline.matrixWorld.copy(outline.matrix);
  };

  const toScreen = (p: THREE.Vector3): [number, number] | null => {
    const q = p.clone().project(c.camera);
    if (!Number.isFinite(q.x) || q.z > 1) return null;
    return [(q.x * 0.5 + 0.5) * c.size[0], (-q.y * 0.5 + 0.5) * c.size[1]];
  };
  const segDist = (px: number, py: number, a: [number, number], b: [number, number]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? THREE.MathUtils.clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l2, 0, 1) : 0;
    return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
  };
  const polyDist = (px: number, py: number, pts: THREE.Vector3[]) => {
    let best = Infinity, prev: [number, number] | null = null;
    for (const p of pts) {
      const s = toScreen(p);
      if (s && prev) best = Math.min(best, segDist(px, py, prev, s));
      prev = s;
    }
    return best;
  };

  /** tay nắm gần con trỏ nhất (trong PICK_PX), hoặc null. (px, py) theo toạ độ canvas */
  const pick = (px: number, py: number): Handle | null => {
    placeGizmo();
    const m = gizmo.matrix;
    const toWorld = (pts: THREE.Vector3[]) => pts.map(p => p.clone().applyMatrix4(m));
    const arrow = toWorld([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -(ARM - GAP))]);
    const dA = polyDist(px, py, arrow);
    const dU = polyDist(px, py, toWorld(arcPoints('u', -ARC_HALF, ARC_HALF, 16)));
    const dV = polyDist(px, py, toWorld(arcPoints('v', -ARC_HALF, ARC_HALF, 16)));
    const best = Math.min(dA, dU, dV);
    if (best > PICK_PX) return null;
    return best === dA ? 'arrow' : best === dU ? 'rotU' : 'rotV';
  };

  // ---- kéo
  const raycaster = new THREE.Raycaster();
  const rayAt = (clientX: number, clientY: number) => {
    const r = dom.getBoundingClientRect();
    c.camera.updateMatrixWorld();            // camera có thể vừa đổi mà chưa vẽ khung nào (ma trận cũ)
    raycaster.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), c.camera);
    return raycaster.ray;
  };

  /** tham số t của điểm trên đường (O + t·d) gần nhất với tia chuột */
  const lineParam = (O: THREE.Vector3, d: THREE.Vector3, ray: THREE.Ray): number | null => {
    const e = ray.direction, w0 = O.clone().sub(ray.origin);
    const b = d.dot(e), den = 1 - b * b;
    if (Math.abs(den) < 1e-6) return null;      // nhìn dọc theo trục kéo: không xác định
    return (b * e.dot(w0) - d.dot(w0)) / den;
  };
  /** góc của giao điểm tia chuột với mặt phẳng (qua pivot, pháp tuyến axis) trong hệ (e1, e2) */
  const ringAngle = (pivotPt: THREE.Vector3, axis: THREE.Vector3, e1: THREE.Vector3, ray: THREE.Ray): number | null => {
    const dn = ray.direction.dot(axis);
    if (Math.abs(dn) < 1e-4) return null;
    const t = pivotPt.clone().sub(ray.origin).dot(axis) / dn;
    const h = ray.origin.clone().addScaledVector(ray.direction, t).sub(pivotPt);
    const e2 = new THREE.Vector3().crossVectors(axis, e1);
    return Math.atan2(h.dot(e2), h.dot(e1));
  };
  const refValue = (handle: Handle, snap: ReturnType<typeof snapshot>, ray: THREE.Ray): number | null =>
    handle === 'arrow'
      ? lineParam(snap.P, snap.n.clone().negate(), ray)
      : ringAngle(snap.P, handle === 'rotU' ? snap.u : snap.v, snap.n, ray);

  const onDown = (e: PointerEvent) => {
    if (!type || e.button !== 0) return;
    const r = dom.getBoundingClientRect();
    const h = pick(e.clientX - r.left, e.clientY - r.top);
    if (!h) return;
    e.stopImmediatePropagation();   // không để orbit / chọn / khoanh vùng nhận cú nhấn này
    e.preventDefault();
    const snap = snapshot();
    const ref = refValue(h, snap, rayAt(e.clientX, e.clientY));
    if (ref === null) return;
    drag = { handle: h, start: snap, ref, pointerId: e.pointerId };
    c.controls.enabled = false;
    dom.setPointerCapture(e.pointerId);
    setColors();
    c.invalidate();
  };

  const onMove = (e: PointerEvent) => {
    if (!type) return;
    if (drag) {
      e.stopImmediatePropagation();
      const { handle, start, ref } = drag;
      const val = refValue(handle, start, rayAt(e.clientX, e.clientY));
      if (val === null) return;
      if (handle === 'arrow') {
        P.copy(start.P).addScaledVector(start.n, -(val - ref));    // kéo theo hướng mũi tên (−n)
      } else {
        const axis = handle === 'rotU' ? start.u : start.v;
        const q = new THREE.Quaternion().setFromAxisAngle(axis, val - ref);
        n.copy(start.n).applyQuaternion(q).normalize();
        u.copy(start.u).applyQuaternion(q).normalize();
        v.copy(start.v).applyQuaternion(q).normalize();
        P.copy(start.P);
      }
      applyPlane(false);
      return;
    }
    // rê chuột: tô sáng tay nắm + đổi con trỏ (không chặn sự kiện của các công cụ khác)
    if (e.buttons !== 0) return;
    const r = dom.getBoundingClientRect();
    const h = pick(e.clientX - r.left, e.clientY - r.top);
    if (h !== hovered) {
      hovered = h;
      if (h) { if (prevCursor === null) prevCursor = dom.style.cursor; dom.style.cursor = 'pointer'; }
      else if (prevCursor !== null) { dom.style.cursor = prevCursor; prevCursor = null; }
      setColors();
      c.invalidate();
    }
  };

  const endDrag = (e: PointerEvent) => {
    if (!drag) return;
    if (e.pointerId === drag.pointerId && dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
    drag = null;
    c.controls.enabled = !c.state.fpActive;
    applyPlane(true);
    setColors();
  };

  let prevCursor: string | null = null;
  dom.addEventListener('pointerdown', onDown, { capture: true });
  dom.addEventListener('pointermove', onMove, { capture: true });
  dom.addEventListener('pointerup', endDrag);
  dom.addEventListener('pointercancel', endDrag);

  const render = () => {
    if (!type) return;
    placeGizmo();
    // khung mặt phẳng: màu theo nền để luôn nhìn thấy
    const bg = c.scene.background as THREE.Color | null;
    const lum = bg ? 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b : 1;
    outlineMat.color.setHex(lum < 0.4 ? 0xdde3ea : 0x222222);
    const r = c.renderer;
    const prevClips = r.clippingPlanes, prevAuto = r.autoClear;
    r.clippingPlanes = [];
    r.autoClear = false;
    r.clearDepth();
    r.render(scene, c.camera);
    r.autoClear = prevAuto;
    r.clippingPlanes = prevClips;
  };

  const flip = () => {
    if (!type) return;
    n.negate();
    v.negate();                                    // giữ hệ (u, v, n) thuận tay phải: v = n × u
    applyPlane(true);
    setColors();
  };

  const clickAt = (x: number, y: number, overModel: boolean): boolean => {
    if (!type || drag) return false;
    placeGizmo();
    if (pick(x, y)) return false;                  // trúng tay nắm: để phần kéo xử lý
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, b]) =>
      new THREE.Vector3(a, b, 0).applyMatrix4(outline.matrix));
    let hit = polyDist(x, y, corners) <= PICK_PX;
    if (!hit && !overModel) {
      const r = dom.getBoundingClientRect();
      const ray = rayAt(r.left + x, r.top + y);
      const q = ray.intersectPlane(plane, new THREE.Vector3());
      if (q) {
        const half = Math.max(1, c.modelRadius) * 0.9;
        q.sub(P);
        hit = Math.abs(q.dot(u)) <= half && Math.abs(q.dot(v)) <= half;
      }
    }
    if (hit) flip();
    return hit;
  };

  const getState = (): SectionState | null =>
    type ? { type, point: [P.x, P.y, P.z], normal: [n.x, n.y, n.z] } : null;

  const restore = (st: SectionState | null) => {
    if (!st) { setType(null); return; }
    type = st.type;
    hovered = null;
    drag = null;
    P.set(...st.point);
    setFrame(...st.normal);
    plane.setFromNormalAndCoplanarPoint(n, P);
    c.renderer.clippingPlanes = [plane];
    setColors();
    c.updateSectionCaps();
    c.invalidate();
  };

  return {
    setType,
    getState,
    restore,
    flip,
    clickAt,
    render,
    dispose() {
      dom.removeEventListener('pointerdown', onDown, { capture: true } as EventListenerOptions);
      dom.removeEventListener('pointermove', onMove, { capture: true } as EventListenerOptions);
      dom.removeEventListener('pointerup', endDrag);
      dom.removeEventListener('pointercancel', endDrag);
      for (const o of [outline, ...gizmo.children]) {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        (m.material as THREE.Material | undefined)?.dispose?.();
      }
    },
  };
}
