import * as THREE from 'three';
import { CLICK_SLOP_PX } from './constants';
import { updatePanSpeed } from './cameraUtils';
import type { SelectionApi } from './selectionApi';
import type { LayerState, ViewerContext } from './types';

export interface Interaction {
  /** đánh dấu đang tương tác (hạ pixel ratio cho mượt); `autoEndMs` = tự kết thúc sau ngần ấy ms không có thao tác mới */
  begin(autoEndMs?: number): void;
  dispose(): void;
}

/**
 * Tương tác chuột trên canvas: OrbitControls (hạ độ phân giải khi đang kéo), click chọn / Ctrl+Shift chọn thêm /
 * Shift+kéo khoanh vùng, click ViewCube, di chuột + click khi đang đo (Measure).
 */
export function createInteraction(c: ViewerContext, selection: SelectionApi): Interaction {
  const { renderer, controls, cubeNav, measure } = c;
  const dom = renderer.domElement;

  // ---- trạng thái tương tác (để hạ pixel ratio khi kéo và tạm dừng snap của Measure)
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
    measureCooldownUntil = performance.now() + 100;
    clearMeasureResumeTimer();
    measureResumeTimer = window.setTimeout(() => {
      measureResumeTimer = null;
      if (measure.isArmed && !interacting && !c.state.anim && !c.state.rollAnim && lastHoverPos) {
        measure.handleMove(lastHoverPos.x, lastHoverPos.y);
      }
    }, 100);
    const dpr = Math.min(window.devicePixelRatio, 2);
    if (renderer.getPixelRatio() !== dpr) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(c.size[0], c.size[1], false);
    }
    c.invalidate();
  };

  const begin = (autoEndMs?: number) => {
    if (idleTimer != null) { clearTimeout(idleTimer); idleTimer = null; }
    clearMeasureResumeTimer();
    if (!interacting) {
      interacting = true;
      if (measure.isArmed) measure.handleLeave();
      if (renderer.getPixelRatio() !== 1) {
        const dpr = Math.min(window.devicePixelRatio, 1.5);
        renderer.setPixelRatio(dpr);
        renderer.setSize(c.size[0], c.size[1], false);
      }
    }
    if (autoEndMs != null) {
      idleTimer = window.setTimeout(endInteraction, autoEndMs);
    }
  };

  // ---- OrbitControls
  let pendingBegin = false;
  const onControlsStart = () => {
    // Khi người dùng tương tác kéo chuột orbit tự do:
    // Chuẩn hoá camera.up về (0, 1, 0) nếu đang bị lệch (ví dụ do roll trước đó),
    // giúp chuyển động orbit luôn xoay quanh trục đứng tự nhiên của toà nhà.
    if (Math.abs(c.camera.up.y - 1) > 0.01) {
      c.camera.up.set(0, 1, 0);
    }
    updatePanSpeed(c);
    // Chưa đổi pixel ratio ngay: click đơn (không kéo) không được resize canvas → tránh chớp khi click liên tục.
    pendingBegin = true;
  };
  const onControlsChange = () => {
    if (pendingBegin) { pendingBegin = false; begin(); }
    c.invalidate();
  };
  const onControlsEnd = () => {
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
  (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;   // BVH dừng ở giao điểm đầu
  let down: { x: number; y: number } | null = null;
  let boxSelecting = false;

  const onDown = (e: PointerEvent) => {
    if (performance.now() - c.state.lastUIActionTime < 500) {
      down = null;
      return;
    }
    if (c.state.anim) c.state.anim = null; // Huỷ animation nếu người dùng tương tác chuột
    if (c.state.rollAnim) c.state.rollAnim = null;
    down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    if (down && e.shiftKey) {
      const rect = dom.getBoundingClientRect();
      if (!cubeNav.isOver(e.clientX - rect.left, e.clientY - rect.top)) {
        boxSelecting = true;
        controls.enabled = false;
        e.stopPropagation();
      }
    }

    // Thích ứng tốc độ pan khi camera ở rất gần mô hình
    updatePanSpeed(c);
  };

  const onMove = (e: PointerEvent) => {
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

    if (cubeNav.isOver(x, y)) {
      cubeNav.setHover(cubeNav.pick(x, y));
      c.invalidate();
      dom.style.cursor = 'pointer';
      return;
    } else if (cubeNav.isHovering) {
      cubeNav.setHover(null);
      c.invalidate();
      dom.style.cursor = measure.isArmed ? 'crosshair' : '';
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
    selection.reportSelection();
  };

  const onUp = (e: PointerEvent) => {
    if (performance.now() - c.state.lastUIActionTime < 500 || c.state.anim || c.state.rollAnim) {
      down = null;
      if (boxSelecting) { boxSelecting = false; controls.enabled = true; boxEl.style.display = 'none'; }
      return;
    }
    const d = down;
    down = null;
    const wasBox = boxSelecting;
    if (wasBox) {
      boxSelecting = false;
      controls.enabled = true;
      boxEl.style.display = 'none';
    }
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

    // Click vào ViewCube để xoay camera mượt mà
    if (cubeNav.isOver(x, y)) {
      const elemUnder = document.elementFromPoint(e.clientX, e.clientY);
      if (elemUnder && elemUnder.closest('.viewcube-overlay-container')) {
        return;
      }
      const hit = cubeNav.pick(x, y);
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

    raycaster.setFromCamera(new THREE.Vector2(
      ((x) / rect.width) * 2 - 1, -((y) / rect.height) * 2 + 1), c.camera);
    const clipPlanes = renderer.clippingPlanes;
    (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = !clipPlanes.length;
    let best: { l: LayerState; id: number; distance: number } | null = null;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(raycaster, clipPlanes);
      if (h && (!best || h.distance < best.distance)) best = { l, ...h };
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      if (best) selection.toggleIn(best.l, best.id);
    } else {
      selection.selectIn(best?.l ?? null, best?.id ?? null);
    }
  };

  const onDblClick = (e: MouseEvent) => {
    if (!measure.isArmed) return;
    const rect = dom.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (cubeNav.isOver(x, y)) return;
    measure.handleClick(x, y, 2);
  };

  dom.addEventListener('pointerdown', onDown, { capture: true });
  dom.addEventListener('pointerup', onUp);
  dom.addEventListener('dblclick', onDblClick);
  dom.addEventListener('pointermove', onMove);
  dom.addEventListener('pointerleave', onLeave);

  return {
    begin,
    dispose() {
      if (idleTimer != null) clearTimeout(idleTimer);
      clearMeasureResumeTimer();
      dom.removeEventListener('pointerdown', onDown, { capture: true } as EventListenerOptions);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('dblclick', onDblClick);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerleave', onLeave);
      if (boxEl.parentNode) boxEl.parentNode.removeChild(boxEl);
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('end', onControlsEnd);
      controls.removeEventListener('change', onControlsChange);
    },
  };
}
