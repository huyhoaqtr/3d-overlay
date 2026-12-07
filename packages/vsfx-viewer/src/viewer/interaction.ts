import * as THREE from 'three';
import { CLICK_SLOP_PX } from './constants';
import { updatePanSpeed } from './cameraUtils';
import {
  resolveOrbitPivot,
  rotateAroundPivot,
} from './orbitPivot';
import { CUBE_PICK_TOLERANCE } from '../viewport/cubeNavigator';
import type { CubeControlHit } from '../viewport/viewCubeControls';
import type { SelectionApi } from './selectionApi';
import type { LayerState, ViewerContext } from './types';

/** chạm (cảm ứng / bút): bán kính vùng bắt quanh điểm chạm (px CSS) — sai số đầu ngón tay */
const TOUCH_PICK_RADIUS = 8;
/** các vòng tia mẫu: cách nhau 1px để vật chỉ rộng 1px (đố kính nhìn nghiêng) cũng không lọt khe */
const TOUCH_PICK_RINGS: { r: number; n: number }[] = Array.from({ length: TOUCH_PICK_RADIUS }, (_, i) => ({ r: i + 1, n: 16 }));
/** vật có hộp bao chiếu lên màn hình hẹp hơn chừng này (px, cạnh ngắn) coi là "mảnh": cột, đố cửa, thanh… */
const TOUCH_THIN_PX = 12;
/** vật mảnh chỉ thắng vật ở tâm khi không nằm sau nó quá tỉ lệ này (vật ở xa lấp ló sau mép không được chọn) */
const TOUCH_DEPTH_SLACK = 1.03;

export interface Interaction {
  /** đánh dấu đang tương tác (tạm dừng snap của Measure); `autoEndMs` = tự kết thúc sau ngần ấy ms không có thao tác mới */
  begin(autoEndMs?: number): void;
  dispose(): void;
}

/**
 * Tương tác chuột trên canvas: OrbitControls, click chọn / Ctrl+Shift chọn thêm /
 * Shift+kéo khoanh vùng, click ViewCube, di chuột + click khi đang đo (Measure).
 */
export function createInteraction(c: ViewerContext, selection: SelectionApi): Interaction {
  const { renderer, controls, cubeNav, measure } = c;
  const dom = renderer.domElement;

  // ---- trạng thái tương tác (để tạm dừng snap của Measure khi đang kéo)
  let interacting = false;
  let idleTimer: number | null = null;
  let measureCooldownUntil = 0;
  let measureResumeTimer: number | null = null;
  let lastHoverPos: { x: number; y: number } | null = null;

  const clearMeasureResumeTimer = () => {
    if (measureResumeTimer != null) {
      clearTimeout(measureResumeTimer);
      measureResumeTimer = null;
    }
  };

  const endInteraction = () => {
    idleTimer = null;
    if (!interacting) return;
    interacting = false;
    c.setInteractingDpr(false);
    const endOpts = { ...c.perf, viewportHeight: c.size[1], lastRenderMs: c.state.lastRenderMs };
    for (const l of c.layers.values()) l.model.setInteracting(false, c.camera, endOpts);   // hiện lại chunk chi tiết, cạnh và đối tượng nhỏ đã tạm ẩn
    measureCooldownUntil = performance.now() + 100;
    clearMeasureResumeTimer();
    measureResumeTimer = window.setTimeout(() => {
      measureResumeTimer = null;
      if (measure.isArmed && !interacting && !c.state.anim && !c.state.rollAnim && lastHoverPos) {
        measure.handleMove(lastHoverPos.x, lastHoverPos.y);
      }
    }, 100);
    c.invalidate();
  };

  const begin = (autoEndMs?: number) => {
    if (idleTimer != null) { clearTimeout(idleTimer); idleTimer = null; }
    clearMeasureResumeTimer();
    const detailOpts = { ...c.perf, viewportHeight: c.size[1], lastRenderMs: c.state.lastRenderMs };
    if (!interacting) {
      interacting = true;
      c.setInteractingDpr(true);
      for (const l of c.layers.values()) l.model.setInteracting(true, c.camera, detailOpts);
      if (measure.isArmed) measure.handleLeave();
    } else for (const l of c.layers.values()) l.model.updateDetail(c.camera, detailOpts);   // zoom bằng con lăn gọi begin liên tục
    if (autoEndMs != null) {
      idleTimer = window.setTimeout(endInteraction, autoEndMs);
    }
  };

  // ---- OrbitControls
  let pendingBegin = false;
  let controlsDragKind: 'orbit' | 'pan' | 'zoom' | null = null;
  let controlsLastY = 0;
  const onControlsStart = () => {
    updatePanSpeed(c);
    // Chưa xử lý ngay: click đơn (không kéo) không được reset camera.up hay resize canvas.
    pendingBegin = true;
  };
  const onControlsChange = () => {
    if (pendingBegin) {
      pendingBegin = false;
      // KHÔNG chuẩn hoá camera.up về +Y ở đây: orbit (rotateAroundPivot) xoay quanh camera.up hiện tại nên giữ được hướng đã roll bằng ViewCube;
      // reset ở đây làm pan/zoom/orbit sau khi roll nhảy về hướng trước khi roll.
      if (controlsDragKind && !orbitDrag) c.cursors.setActiveDrag(controlsDragKind);
      begin();
    } else if (interacting) for (const l of c.layers.values()) l.model.updateDetail(c.camera);   // camera đổi -> tính lại phần chi tiết cần ẩn (tự giới hạn tần suất)
    c.invalidate();
  };
  const onControlsEnd = () => {
    controlsDragKind = null;
    if (!orbitDrag?.active) c.cursors.setActiveDrag(null);
    if (pendingBegin) { pendingBegin = false; return; }
    if (idleTimer != null) clearTimeout(idleTimer);
    idleTimer = window.setTimeout(endInteraction, 150);
  };
  controls.addEventListener('start', onControlsStart);
  controls.addEventListener('end', onControlsEnd);
  controls.addEventListener('change', onControlsChange);

  // ---- Click (không kéo) -> chọn; Ctrl/Shift+Click -> chọn thêm / bỏ chọn; Shift+Drag -> khoanh vùng chọn.
  const boxEl = document.createElement('div');
  boxEl.style.cssText = 'position:absolute;pointer-events:none;display:none;z-index:20;border:1.5px solid #ff9800;background:rgba(255,152,0,0.12);';
  c.el.appendChild(boxEl);

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const tmpBox = new THREE.Box3();
  const tmpMat = new THREE.Matrix4();
  const tmpV = new THREE.Vector3();
  (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;   // BVH dừng ở giao điểm đầu
  let down: { x: number; y: number; pointerId: number } | null = null;
  let boxSelecting = false;
  /** bán kính bắt góc / cạnh ViewCube: ngón tay cần vùng rộng hơn chuột */
  const cubeTolerance = (e: PointerEvent) => (e.pointerType === 'mouse' ? CUBE_PICK_TOLERANCE.mouse : CUBE_PICK_TOLERANCE.touch);
  /** nút quanh ViewCube đang được nhấn (thực hiện khi nhả trên cùng nút) */
  let cubeCtlDown: CubeControlHit | null = null;
  /** cảm ứng không có hover: tô sáng phần cube / nút đang chạm, nhả tay thì giữ thêm chút cho thấy rồi mới tắt */
  let touchFlashTimer: number | null = null;
  const touchHighlight = (x: number, y: number) => {
    if (touchFlashTimer != null) { clearTimeout(touchFlashTimer); touchFlashTimer = null; }
    const ctl = cubeNav.pickControl(x, y);
    cubeNav.setHover(ctl ? null : cubeNav.pick(x, y, CUBE_PICK_TOLERANCE.touch));
    cubeNav.setControlHover(ctl);
    c.invalidate();
  };
  const endTouchHighlight = () => {
    if (!cubeNav.isHovering) return;
    if (touchFlashTimer != null) clearTimeout(touchFlashTimer);
    touchFlashTimer = window.setTimeout(() => {
      touchFlashTimer = null;
      cubeNav.setHover(null);
      c.invalidate();
    }, 200);
  };
  const activePointers = new Set<number>();
  let orbitDrag: {
    pointerId: number;
    pivot: THREE.Vector3;
    lastX: number;
    lastY: number;
    active: boolean;
  } | null = null;
  let restoreRotate = false;

  // ---- Pan "cầm kéo": điểm mô hình dưới con trỏ lúc nhấn luôn nằm đúng dưới con trỏ khi kéo (thay cho pan của
  // OrbitControls vốn dịch theo độ sâu của target và nhân panSpeed nên lệch so với chuột)
  let panDrag: {
    pointerId: number;
    startX: number;
    startY: number;
    /** điểm được "cầm" (thế giới) */
    anchor: THREE.Vector3;
    /** mặt phẳng qua anchor, vuông góc hướng nhìn */
    plane: THREE.Plane;
    active: boolean;
  } | null = null;
  let restorePan = false;
  const panRay = new THREE.Raycaster();
  const panHit = new THREE.Vector3();
  const panDelta = new THREE.Vector3();
  const viewDir = new THREE.Vector3();

  /** đặt tia từ camera qua điểm màn hình (client px) */
  const setRayAt = (ray: THREE.Raycaster, clientX: number, clientY: number): boolean => {
    const rect = dom.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    c.camera.updateMatrixWorld();
    ray.setFromCamera(ndc, c.camera);
    return true;
  };

  /** điểm mô hình dưới con trỏ; trượt ra ngoài mô hình thì lấy điểm trên mặt phẳng qua target */
  const pickPanAnchor = (clientX: number, clientY: number): { anchor: THREE.Vector3; plane: THREE.Plane } | null => {
    if (!setRayAt(raycaster, clientX, clientY)) return null;
    c.camera.getWorldDirection(viewDir);
    const clipPlanes = c.renderer.clippingPlanes;
    let best: { distance: number; point: THREE.Vector3 } | null = null;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(raycaster, clipPlanes, false);
      if (h?.point && (!best || h.distance < best.distance)) best = { distance: h.distance, point: h.point };
    }
    const plane = new THREE.Plane();
    if (best) {
      plane.setFromNormalAndCoplanarPoint(viewDir, best.point);
      return { anchor: best.point.clone(), plane };
    }
    plane.setFromNormalAndCoplanarPoint(viewDir, controls.target);
    const p = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return p ? { anchor: p, plane } : null;
  };

  /** nút / ngón đang nhấn ứng với thao tác pan của OrbitControls */
  const isPanPress = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return controls.touches.ONE === THREE.TOUCH.PAN;
    const act = e.button === 0 ? controls.mouseButtons.LEFT
      : e.button === 1 ? controls.mouseButtons.MIDDLE : e.button === 2 ? controls.mouseButtons.RIGHT : null;
    return act === THREE.MOUSE.PAN;
  };

  const cancelPanDrag = () => {
    if (!panDrag) return;
    const wasActive = panDrag.active;
    panDrag = null;
    if (restorePan) {
      controls.enablePan = true;
      restorePan = false;
    }
    if (wasActive) {
      c.cursors.setActiveDrag(null);
      if (idleTimer != null) clearTimeout(idleTimer);
      idleTimer = window.setTimeout(endInteraction, 150);
    }
  };

  const cancelOrbitDrag = () => {
    if (!orbitDrag) return;
    const wasActive = orbitDrag.active;
    orbitDrag = null;
    if (wasActive) c.cursors.setActiveDrag(null);
    if (restoreRotate) {
      controls.enableRotate = true;
      restoreRotate = false;
    }
    if (wasActive) {
      if (idleTimer != null) clearTimeout(idleTimer);
      idleTimer = window.setTimeout(endInteraction, 150);
    }
  };

  const onDown = (e: PointerEvent) => {
    if (c.modify.isDragging()) { down = null; return; }
    // Chuột chỉ có 1 con trỏ: dọn pointerId cũ nếu bị kẹt do pointerup ở ngoài canvas
    if (e.pointerType === 'mouse') activePointers.clear();
    activePointers.add(e.pointerId);
    controlsLastY = e.clientY;
    if (activePointers.size > 1) {
      // Multi-touch (zoom/pan 2 ngón trên iPad/mobile): nhường hoàn toàn cho OrbitControls
      down = null;
      cancelOrbitDrag();
      cancelPanDrag();
      controlsDragKind = 'pan';
      if (boxSelecting) {
      boxSelecting = false;
      c.cursors.setBoxSelecting(false);
      controls.enabled = !c.state.fpActive;
      boxEl.style.display = 'none';
      try { if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
      return;
    }
    if (!c.state.fpActive && controls.enabled) {
      if (e.pointerType !== 'mouse') {
        controlsDragKind = controls.touches.ONE === THREE.TOUCH.PAN
          ? 'pan'
          : controls.touches.ONE === THREE.TOUCH.DOLLY_PAN ? 'zoom' : 'orbit';
      } else {
        const act = e.button === 0
          ? controls.mouseButtons.LEFT
          : e.button === 1 ? controls.mouseButtons.MIDDLE : e.button === 2 ? controls.mouseButtons.RIGHT : null;
        controlsDragKind = act === THREE.MOUSE.PAN ? 'pan' : act === THREE.MOUSE.DOLLY ? 'zoom' : act === THREE.MOUSE.ROTATE ? 'orbit' : null;
      }
    } else {
      controlsDragKind = null;
    }
    if (e.pointerType !== 'mouse') {
      const rect = dom.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      if (cubeNav.isOver(x, y)) touchHighlight(x, y);
    }
    // Nút quanh ViewCube (mũi tên sang mặt kề, xoay 90°): bấm luôn được kể cả đang chạy hoạt ảnh, không orbit / chọn
    {
      const rect = dom.getBoundingClientRect();
      const ctl = (e.pointerType !== 'mouse' || e.button === 0) ? cubeNav.pickControl(e.clientX - rect.left, e.clientY - rect.top) : null;
      if (ctl) {
        cubeCtlDown = ctl;
        down = null;
        e.stopImmediatePropagation();   // OrbitControls không bắt đầu xoay
        return;
      }
    }
    if (performance.now() - c.state.lastUIActionTime < 500) {
      down = null;
      return;
    }
    // Huỷ animation nếu người dùng tương tác chuột; camera.up nhảy luôn về hướng đích để orbit không bắt đầu từ trục "lên" lệch giữa chừng
    const cut = c.state.anim ?? c.state.rollAnim;
    if (cut) {
      c.camera.up.copy(cut.targetUp);
      c.camera.lookAt(controls.target);
      c.state.anim = null;
      c.state.rollAnim = null;
    }
    down = (e.pointerType !== 'mouse' || e.button === 0) ? { x: e.clientX, y: e.clientY, pointerId: e.pointerId } : null;
    if (down) {
      const rect = dom.getBoundingClientRect();
      const overCube = cubeNav.isOver(e.clientX - rect.left, e.clientY - rect.top);
      if (e.shiftKey && !overCube) {
        boxSelecting = true;
        c.cursors.setBoxSelecting(true);
        controls.enabled = false;
        e.stopPropagation();
        e.stopImmediatePropagation();
        try { dom.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      } else if (
        !e.shiftKey &&
        !overCube &&
        !c.state.fpActive &&
        controls.enableRotate &&
        controls.mouseButtons.LEFT === THREE.MOUSE.ROTATE
      ) {
        const { pivot } = resolveOrbitPivot(c, e.clientX, e.clientY, raycaster);
        orbitDrag = {
          pointerId: e.pointerId,
          pivot,
          lastX: e.clientX,
          lastY: e.clientY,
          active: false,
        };
        controls.enableRotate = false;
        restoreRotate = true;
      }
    }

    if (!boxSelecting && !orbitDrag && !c.state.fpActive && controls.enabled && controls.enablePan && !e.shiftKey && isPanPress(e)) {
      const rect = dom.getBoundingClientRect();
      if (!cubeNav.isOver(e.clientX - rect.left, e.clientY - rect.top)) {
        const a = pickPanAnchor(e.clientX, e.clientY);
        if (a) {
          panDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, anchor: a.anchor, plane: a.plane, active: false };
          controls.enablePan = false;   // OrbitControls không pan song song
          restorePan = true;
        }
      }
    }

    // Thích ứng tốc độ pan khi camera ở rất gần mô hình
    updatePanSpeed(c);
  };

  const onMove = (e: PointerEvent) => {
    if (!boxSelecting && c.modify.isDragging()) return;
    const rect = dom.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (boxSelecting && down) {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP_PX) {
        const x0 = down.x - rect.left, y0 = down.y - rect.top;
        boxEl.style.display = 'block';
        boxEl.style.left = `${Math.min(x0, x)}px`;
        boxEl.style.top = `${Math.min(y0, y)}px`;
        boxEl.style.width = `${Math.abs(x - x0)}px`;
        boxEl.style.height = `${Math.abs(y - y0)}px`;
        boxEl.style.borderStyle = e.clientX >= down.x ? 'solid' : 'dashed';
      }
      return;
    }

    if (orbitDrag && down && e.pointerId === orbitDrag.pointerId && activePointers.size === 1) {
      if (!orbitDrag.active) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= CLICK_SLOP_PX) return;
        orbitDrag.active = true;
        c.cursors.setActiveDrag('orbit');
        begin();
      }
      const dx = e.clientX - orbitDrag.lastX;
      const dy = e.clientY - orbitDrag.lastY;
      orbitDrag.lastX = e.clientX;
      orbitDrag.lastY = e.clientY;
      const h = Math.max(1, c.size[1]);
      const dTheta = -2 * Math.PI * (dx / h) * controls.rotateSpeed;
      const dPhi = -2 * Math.PI * (dy / h) * controls.rotateSpeed;
      rotateAroundPivot(c, orbitDrag.pivot, dTheta, dPhi);
      c.invalidate();
      return;
    }

    if (panDrag && e.pointerId === panDrag.pointerId && activePointers.size === 1) {
      if (!panDrag.active) {
        if (Math.hypot(e.clientX - panDrag.startX, e.clientY - panDrag.startY) <= CLICK_SLOP_PX) return;
        panDrag.active = true;
        c.cursors.setActiveDrag('pan');
        begin();
      }
      if (setRayAt(panRay, e.clientX, e.clientY) && panRay.ray.intersectPlane(panDrag.plane, panHit)) {
        // dời camera + target đúng bằng độ lệch -> tia qua con trỏ lại đi qua anchor
        panDelta.subVectors(panDrag.anchor, panHit);
        c.camera.position.add(panDelta);
        controls.target.add(panDelta);
        c.camera.updateMatrixWorld();
        for (const l of c.layers.values()) l.model.updateDetail(c.camera);
        c.invalidate();
      }
      return;
    }

    if (controlsDragKind === 'zoom' && interacting && e.buttons !== 0) {
      const dy = e.clientY - controlsLastY;
      if (Math.abs(dy) > 1.5) {
        controlsLastY = e.clientY;
        c.cursors.setActiveDrag(dy < 0 ? 'zoom-in' : 'zoom-out');
      }
    }

    if (cubeNav.isOver(x, y)) {
      const ctl = cubeNav.pickControl(x, y);
      cubeNav.setHover(ctl ? null : cubeNav.pick(x, y, cubeTolerance(e)));
      cubeNav.setControlHover(ctl);
      c.invalidate();
      c.cursors.setCubeHover(true);
      return;
    } else {
      c.cursors.setCubeHover(false);
      if (cubeNav.isHovering) {
        cubeNav.setHover(null);
        c.invalidate();
      }
    }

    lastHoverPos = { x, y };
    if (
      measure.isArmed &&
      !interacting &&
      e.buttons === 0 &&
      !c.state.anim &&
      !c.state.rollAnim &&
      performance.now() >= measureCooldownUntil
    ) {
      measure.handleMove(x, y);
    }
  };

  const onLeave = () => {
    lastHoverPos = null;
    c.cursors.setCubeHover(false);
    clearMeasureResumeTimer();
    if (measure.isArmed) measure.handleLeave();
  };

  /** khoanh vùng chọn (Shift+kéo): trái→phải = chọn vật nằm trọn trong khung, phải→trái = chạm khung */
  const boxSelect = (e: PointerEvent, d: { x: number; y: number }, rect: DOMRect) => {
    const x0 = Math.min(d.x, e.clientX) - rect.left, x1 = Math.max(d.x, e.clientX) - rect.left;
    const y0 = Math.min(d.y, e.clientY) - rect.top, y1 = Math.max(d.y, e.clientY) - rect.top;
    const ndcX0 = (x0 / rect.width) * 2 - 1, ndcX1 = (x1 / rect.width) * 2 - 1;
    const ndcY0 = -(y1 / rect.height) * 2 + 1, ndcY1 = -(y0 / rect.height) * 2 + 1;
    const crossing = e.clientX < d.x;
    const additive = e.ctrlKey || e.metaKey;
    c.world.updateMatrixWorld(true);
    const projScreen = new THREE.Matrix4().multiplyMatrices(c.camera.projectionMatrix, c.camera.matrixWorldInverse);
    const mvp = new THREE.Matrix4();
    const invM = new THREE.Matrix4();
    const clipPlanes = renderer.clippingPlanes;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) { if (!additive) l.selection.select(null); continue; }
      mvp.multiplyMatrices(projScreen, l.model.group.matrixWorld);
      const localPlanes = clipPlanes.length
        ? (invM.copy(l.model.group.matrixWorld).invert(), clipPlanes.map(p => p.clone().applyMatrix4(invM)))
        : [];
      const ids = l.selection.boxSelect(ndcX0, ndcY0, ndcX1, ndcY1, mvp, crossing, localPlanes);
      l.selection.selectMany(ids, additive);
    }
    c.modify.boxSelect(ndcX0, ndcY0, ndcX1, ndcY1, projScreen, crossing, additive, clipPlanes);
    selection.reportSelection();
  };

  const onUp = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      controlsDragKind = null;
      if (!orbitDrag?.active) c.cursors.setActiveDrag(null);
    }
    if (e.pointerType !== 'mouse') endTouchHighlight();
    const wasOrbit = !!orbitDrag?.active || !!panDrag?.active;
    cancelOrbitDrag();
    cancelPanDrag();
    if (cubeCtlDown) {
      const pressed = cubeCtlDown;
      cubeCtlDown = null;
      const rect = dom.getBoundingClientRect();
      const ctl = cubeNav.pickControl(e.clientX - rect.left, e.clientY - rect.top);
      if (ctl && ctl.kind === pressed.kind && ctl.dir === pressed.dir) {
        if (ctl.kind === 'step') c.stepView(ctl.dir); else c.rollView(ctl.dir);
      }
      return;
    }
    if (performance.now() - c.state.lastUIActionTime < 500 || c.state.anim || c.state.rollAnim) {
      down = null;
      if (boxSelecting) {
      boxSelecting = false;
      c.cursors.setBoxSelecting(false);
      controls.enabled = !c.state.fpActive;
      boxEl.style.display = 'none';
      try { if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
      return;
    }
    const d = down;
    down = null;
    const wasBox = boxSelecting;
    if (wasBox) {
      boxSelecting = false;
      c.cursors.setBoxSelecting(false);
      controls.enabled = !c.state.fpActive;
      boxEl.style.display = 'none';
      try { if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (c.modify.isDragging()) { down = null; return; }
    if (wasOrbit) return;
    if (!d || e.button !== 0) return;

    const rect = dom.getBoundingClientRect();
    const dragDist = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (wasBox && dragDist > CLICK_SLOP_PX) {
      boxSelect(e, d, rect);
      return;
    }
    if (dragDist > CLICK_SLOP_PX) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const touch = e.pointerType !== 'mouse';

    // Click vào ViewCube để xoay camera mượt mà
    if (cubeNav.isOver(x, y)) {
      const hit = cubeNav.pick(x, y, cubeTolerance(e));
      if (hit) {
        c.snapView(hit.userData.dir);
      }
      return;
    }

    if (measure.isArmed) {
      clearMeasureResumeTimer();
      measure.handleClick(x, y, 1);
      return;
    }
    measure.clearSelection();

    const modHit = !touch ? c.modify.pickModified(e.clientX, e.clientY) : null;
    const best = touch ? pickTouch(x, y, rect) : pickAt(x, y, rect);
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    if (modHit && (!best || modHit.distance <= best.distance)) {
      if (!additive) {
        for (const l of c.layers.values()) l.selection.select(null);
      }
      c.modify.selectModified(modHit.item, additive);
      selection.reportSelection();
      return;
    }
    if (additive) {
      if (best) selection.toggleIn(best.l, best.id);
    } else {
      selection.selectIn(best?.l ?? null, best?.id ?? null);
    }
  };

  /** vật gần nhất (qua mọi layer đang hiện) dưới điểm (x, y) px của khung nhìn */
  const pickAt = (x: number, y: number, rect: DOMRect): { l: LayerState; id: number; distance: number } | null => {
    ndc.set((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, c.camera);
    const clipPlanes = renderer.clippingPlanes;
    const rc = raycaster as THREE.Raycaster & { firstHitOnly: boolean };
    // Tắt firstHitOnly khi pick để BVH không dừng ở tam giác ẩn/superseded/unselectable nằm phía trước trong cùng batch rồi bỏ qua luôn vật hiện phía sau
    rc.firstHitOnly = false;
    let best: { l: LayerState; id: number; distance: number } | null = null;
    try {
      for (const l of c.layers.values()) {
        if (!l.holder.visible) continue;
        const h = l.selection.hitTest(raycaster, clipPlanes);
        if (h && (!best || h.distance < best.distance)) best = { l, id: h.id, distance: h.distance };
      }
    } finally {
      rc.firstHitOnly = true;
    }
    return best;
  };

  /** cạnh ngắn (px) của hộp bao một vật chiếu lên màn hình */
  const screenThickness = (l: LayerState, id: number, rect: DOMRect): number => {
    const box = l.selection.getEntityBox(id, tmpBox);
    if (!box) return Infinity;
    tmpMat.multiplyMatrices(c.camera.projectionMatrix, c.camera.matrixWorldInverse).multiply(l.model.group.matrixWorld);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < 8; k++) {
      tmpV.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).applyMatrix4(tmpMat);
      const sx = ((tmpV.x + 1) / 2) * rect.width, sy = ((1 - tmpV.y) / 2) * rect.height;
      if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
    }
    return Math.min(x1 - x0, y1 - y0);
  };

  /**
   * Chọn khi chạm: đầu ngón tay lệch vài px là tia ở tâm trượt khỏi vật mảnh (cột, đố cửa) và trúng tường phía sau.
   * Bắn thêm các vòng tia quanh điểm chạm; nếu vật ở tâm không mảnh mà gần đó có vật mảnh (hộp bao trên màn hình hẹp,
   * không nằm sau vật ở tâm) thì chọn vật mảnh gần điểm chạm nhất. Vật to (tường, tấm kính) chạm vào giữa vẫn chọn như cũ.
   */
  const pickTouch = (x: number, y: number, rect: DOMRect): { l: LayerState; id: number; distance: number } | null => {
    const center = pickAt(x, y, rect);
    if (center && screenThickness(center.l, center.id, rect) <= TOUCH_THIN_PX) return center;
    const cand = new Map<string, { hit: { l: LayerState; id: number; distance: number }; r: number }>();
    for (const { r, n } of TOUCH_PICK_RINGS) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const h = pickAt(x + Math.cos(a) * r, y + Math.sin(a) * r, rect);
        if (!h || (center && h.l === center.l && h.id === center.id)) continue;
        const k = `${h.l.key}:${h.id}`;
        const f = cand.get(k);
        if (!f || r < f.r || (r === f.r && h.distance < f.hit.distance)) cand.set(k, { hit: h, r });
      }
    }
    const maxDist = center ? center.distance * TOUCH_DEPTH_SLACK : Infinity;
    let best: { hit: { l: LayerState; id: number; distance: number }; r: number } | null = null;
    for (const f of cand.values()) {
      if (f.hit.distance > maxDist || screenThickness(f.hit.l, f.hit.id, rect) > TOUCH_THIN_PX) continue;
      if (!best || f.r < best.r || (f.r === best.r && f.hit.distance < best.hit.distance)) best = f;
    }
    if (best) return best.hit;
    if (center) return center;
    // chạm vào khoảng trống sát cạnh vật: lấy vật gần điểm chạm nhất
    let near: { hit: { l: LayerState; id: number; distance: number }; r: number } | null = null;
    for (const f of cand.values()) if (!near || f.r < near.r) near = f;
    return near?.hit ?? null;
  };

  const onDblClick = (e: MouseEvent) => {
    const rect = dom.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (cubeNav.isOver(x, y)) return;
    if (measure.isArmed) {
      measure.handleClick(x, y, 2);
      return;
    }
    // nhấp đúp trong khung mặt phẳng cắt (kể cả trên vật — nhấp đúp không có việc khác): lật hướng cắt
    if (c.state.anim || c.state.rollAnim) return;
    c.section.clickAt(x, y, false);
  };

  const onCancel = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      controlsDragKind = null;
      c.cursors.setActiveDrag(null);
    }
    down = null;
    cubeCtlDown = null;
    if (e.pointerType !== 'mouse') endTouchHighlight();
    cancelOrbitDrag();
    cancelPanDrag();
    if (boxSelecting) {
      boxSelecting = false;
      c.cursors.setBoxSelecting(false);
      controls.enabled = !c.state.fpActive;
      boxEl.style.display = 'none';
      try { if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
  };

  const onWindowPointerEnd = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      controlsDragKind = null;
      if (!orbitDrag?.active && !panDrag?.active) c.cursors.setActiveDrag(null);
    }
  };
  const onWindowBlur = () => {
    activePointers.clear();
    down = null;
    cubeCtlDown = null;
    controlsDragKind = null;
    cancelOrbitDrag();
    cancelPanDrag();
    c.cursors.setActiveDrag(null);
  };

  dom.addEventListener('pointerdown', onDown, { capture: true });
  dom.addEventListener('pointerup', onUp);
  dom.addEventListener('pointercancel', onCancel);
  dom.addEventListener('dblclick', onDblClick);
  dom.addEventListener('pointermove', onMove, { capture: true });
  dom.addEventListener('pointerleave', onLeave);
  window.addEventListener('pointerup', onWindowPointerEnd);
  window.addEventListener('pointercancel', onWindowPointerEnd);
  window.addEventListener('blur', onWindowBlur);

  return {
    begin,
    dispose() {
      if (idleTimer != null) clearTimeout(idleTimer);
      if (touchFlashTimer != null) clearTimeout(touchFlashTimer);
      clearMeasureResumeTimer();
      cancelOrbitDrag();
      cancelPanDrag();
      dom.removeEventListener('pointerdown', onDown, { capture: true } as EventListenerOptions);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('pointercancel', onCancel);
      dom.removeEventListener('dblclick', onDblClick);
      dom.removeEventListener('pointermove', onMove, { capture: true } as EventListenerOptions);
      dom.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      window.removeEventListener('blur', onWindowBlur);
      if (boxEl.parentNode) boxEl.parentNode.removeChild(boxEl);
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('end', onControlsEnd);
      controls.removeEventListener('change', onControlsChange);
    },
  };
}
