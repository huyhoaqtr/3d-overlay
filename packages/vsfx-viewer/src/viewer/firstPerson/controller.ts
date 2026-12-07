import * as THREE from 'three';
import { setActiveCamera } from '../cameraUtils';
import type { FirstPersonInvertLook, ViewerCamera, ViewerContext } from '../types';
import {
  FP_EYE, FP_FOV, FP_LOOK_SENS, FP_NEAR, FP_PITCH_LIMIT, FP_POP, FP_STEP, FP_VERT_SPEED, FP_WALK_SPEED, fpScaleFor,
} from './constants';
import { createMinimap } from './minimap';
import { createSpeedToast } from './speedToast';
import { createTouchControls } from './touchControls';

/**
 * 1st Person: mô phỏng người đi bộ. Camera perspective đặt ở độ cao mắt FP_EYE trong mô hình, near rất nhỏ để đi vào trong
 * nhà; tắt OrbitControls. Kéo chuột = quay đầu, W/S đi tới/lùi theo mặt phẳng ngang, A/D bước ngang, bám sàn tự động
 * (leo được bậc cầu thang ≤ FP_STEP), E/Q nâng/hạ độ cao mắt (Q chìm được xuyên sàn; thả ra: chìm nông thì trồi lên sàn,
 * nâng cao thì rơi xuống sàn bên dưới), Shift = chạy, +/− đổi tốc độ. Không zoom bằng con lăn.
 * (Orthographic từng thử: tiến lên chỉ như cắt mô hình, không có phối cảnh.)
 */
export interface FirstPersonController {
  enter(keepView?: boolean): void;
  /** đồng bộ lại yaw/pitch khi camera perspective bị đổi từ bên ngoài (vd áp viewpoint) */
  syncFromCamera(): void;
  exit(): void;
  /** một bước mô phỏng (gọi mỗi khung hình khi đang ở 1st Person) */
  step(now: number): void;
  /** tịnh tiến tới/lùi theo hướng nhìn ngang (dùng cho scroll chuột) */
  moveForward(steps: number): void;
  /** vẽ lại minimap nếu người dùng vừa pan/zoom nó */
  drawMinimapIfDirty(): void;
  /** vẽ lại minimap (sau khi cảnh chính vừa dựng) */
  drawMinimap(): void;
  /** đảo chiều xoay góc nhìn khi kéo chuột (`true` = đảo cả ngang/dọc) */
  setInvertLook(invert?: FirstPersonInvertLook): void;
  dispose(): void;
}

export function createFirstPerson(c: ViewerContext): FirstPersonController {
  const { perspCamera, controls, cubeNav, renderer } = c;
  const dom = renderer.domElement;

  let invertX = false;
  let invertY = false;
  const setInvertLook = (invert: FirstPersonInvertLook = false) => {
    if (typeof invert === 'boolean') { invertX = invert; invertY = invert; }
    else { invertX = !!invert.x; invertY = !!invert.y; }
  };

  const fp = {
    speedMul: 1,
    yaw: 0,
    pitch: 0,
    last: 0,
    dragging: false,
    lookPointerId: null as number | null,
    lx: 0,
    ly: 0,
    keys: new Set<string>(),
    saved: null as null | {
      cam: ViewerCamera;
      pos: THREE.Vector3; up: THREE.Vector3; target: THREE.Vector3;
      fov: number; near: number; far: number;
    },
  };

  const minimap = createMinimap(c, () => fp.yaw);
  const toast = createSpeedToast(c.el);
  const adjustSpeed = (up: boolean) => {
    fp.speedMul = THREE.MathUtils.clamp(Math.round((fp.speedMul + (up ? 0.25 : -0.25)) * 4) / 4, 0.25, 5);
    const v = FP_WALK_SPEED * c.state.fpScale * fp.speedMul;
    toast.show(`Tốc độ đi: ${v >= 0.1 ? v.toFixed(1) : v.toPrecision(2)} m/s (×${fp.speedMul.toFixed(2)})`);
  };
  const touch = createTouchControls(c.el, adjustSpeed, () => c.invalidate());

  // ---- hướng nhìn
  const dir = new THREE.Vector3();
  const dirFromAngles = () => dir.set(
    Math.cos(fp.pitch) * Math.sin(fp.yaw), Math.sin(fp.pitch), Math.cos(fp.pitch) * Math.cos(fp.yaw),
  );
  const applyView = () => {
    dirFromAngles();
    perspCamera.up.set(0, 1, 0);
    perspCamera.lookAt(perspCamera.position.clone().add(dir));
    controls.target.copy(perspCamera.position).addScaledVector(dir, 5 * c.state.fpScale);
    c.invalidate();
  };

  // ---- bàn phím (dùng mã phím vật lý `e.code` để không bị kẹt bởi bộ gõ Tiếng Việt Telex/Unikey, CapsLock, Shift+Numpad…)
  const MOVE_KEY_BY_CODE: Record<string, string> = {
    KeyW: 'w',
    KeyA: 'a',
    KeyS: 's',
    KeyD: 'd',
    KeyQ: 'q',
    KeyE: 'e',
    ArrowUp: 'arrowup',
    ArrowDown: 'arrowdown',
    ArrowLeft: 'arrowleft',
    ArrowRight: 'arrowright',
  };
  const isEditableTarget = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el.isContentEditable;
  };
  const resetInput = () => {
    fp.keys.clear();
    fp.dragging = false;
    fp.lookPointerId = null;
    wheelDir = 0;
    wheelUntil = 0;
    c.cursors.setFpLooking(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (isEditableTarget(e.target)) return;
    if (
      e.ctrlKey || e.metaKey || e.altKey ||
      e.key === 'Control' || e.key === 'Meta' || e.key === 'Alt' || e.key === 'OS' || e.key === 'Escape'
    ) {
      // Đang giữ phím di chuyển mà bấm Ctrl/Alt/Cmd/Win (vd macOS nuốt keyup khi giữ Cmd, Alt mở menu trình duyệt) -> nhả ngay
      fp.keys.clear();
      return;
    }
    if (e.key === 'Shift') {
      fp.keys.add('shift');
      return;
    }
    const k = e.key.toLowerCase();
    if (
      e.code === 'Equal' || e.code === 'NumpadAdd' || k === '+' || k === '=' || k === 'add' ||
      e.code === 'Minus' || e.code === 'NumpadSubtract' || k === '-' || k === '_' || k === 'subtract'
    ) {
      // + / - đổi tốc độ di chuyển (nhân 1.25 mỗi lần), hiện nhãn tốc độ tạm thời
      adjustSpeed(e.code === 'Equal' || e.code === 'NumpadAdd' || k === '+' || k === '=' || k === 'add');
      e.preventDefault();
      return;
    }
    // Chỉ nhận sự kiện từ phím vật lý thật (`e.code` hợp lệ); bỏ qua phím ảo `VK_PACKET` (`e.code === ''`) do Unikey/EVKey
    // phát lại khi gõ tổ hợp Telex (dad -> đa, adw -> ăd, ded -> đe…) vì `keyup` của chúng có `e.key === 'Unidentified'`.
    const moveKey = MOVE_KEY_BY_CODE[e.code];
    if (moveKey) {
      fp.keys.add(moveKey);
      if (e.shiftKey) fp.keys.add('shift'); else fp.keys.delete('shift');
      e.preventDefault();
      c.invalidate();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const moveKey = MOVE_KEY_BY_CODE[e.code];
    if (moveKey) fp.keys.delete(moveKey);
    if (e.key) fp.keys.delete(e.key.toLowerCase());
    if (!e.shiftKey || e.key === 'Shift') fp.keys.delete('shift');
    if (e.key === 'Meta' || e.key === 'Alt' || e.key === 'OS') fp.keys.clear();
  };
  const onVisibilityChange = () => {
    if (document.hidden) resetInput();
  };
  const onFocusIn = (e: FocusEvent) => {
    if (isEditableTarget(e.target)) fp.keys.clear();
  };
  const onCanvasContextMenu = (e: MouseEvent) => {
    // OrbitControls tắt khi ở 1st Person nên cần chặn menu chuột phải trên canvas (menu hệ thống chiếm vòng lặp phím làm mất keyup)
    e.preventDefault();
    resetInput();
  };

  // ---- chuột / chạm: kéo = quay đầu (theo dõi riêng pointerId để dùng song song với joystick cảm ứng)
  const onPointerDown = (e: PointerEvent) => {
    if (!e.shiftKey && fp.keys.has('shift')) fp.keys.delete('shift');
    const rect = dom.getBoundingClientRect();
    if ((e.pointerType === 'mouse' && e.button !== 0) || cubeNav.isOver(e.clientX - rect.left, e.clientY - rect.top)) return;
    if (fp.lookPointerId !== null) return;
    fp.dragging = true; fp.lookPointerId = e.pointerId; fp.lx = e.clientX; fp.ly = e.clientY;
    c.cursors.setFpLooking(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!fp.dragging || e.pointerId !== fp.lookPointerId) return;
    const dx = e.clientX - fp.lx, dy = e.clientY - fp.ly;
    fp.lx = e.clientX; fp.ly = e.clientY;
    fp.yaw += (invertX ? 1 : -1) * dx * FP_LOOK_SENS;
    fp.pitch = THREE.MathUtils.clamp(fp.pitch + (invertY ? 1 : -1) * dy * FP_LOOK_SENS, -FP_PITCH_LIMIT, FP_PITCH_LIMIT);
    applyView();
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId === fp.lookPointerId) {
      fp.dragging = false;
      fp.lookPointerId = null;
      c.cursors.setFpLooking(false);
    }
  };

  // ---- bám sàn: bắn tia xuống từ (chân + step) — bậc cao tới FP_STEP thì leo lên được (cầu thang), sàn thấp hơn thì
  // hạ xuống; tia xuất phát từ gần chân nên không trúng trần/mái phía trên đầu.
  const ray = new THREE.Raycaster();
  (ray as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
  const down = new THREE.Vector3(0, -1, 0);
  let targetY: number | null = null;
  const floorY = (step = FP_STEP * c.state.fpScale): number | null => {
    const p = perspCamera.position;
    ray.set(new THREE.Vector3(p.x, p.y - FP_EYE * c.state.fpScale + step, p.z), down);
    const planes = renderer.clippingPlanes;
    let best = Infinity, y: number | null = null;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(ray, planes);
      if (h && h.point && h.distance < best) { best = h.distance; y = h.point.y; }
    }
    return y;
  };

  let vy = 0;          // vận tốc rơi (m/s)
  let air = false;     // đang ở cao hơn sàn (do E nâng lên) -> rơi xuống sàn bên dưới
  let pending = false; // vừa thả Q/E: cần xét lại sàn một lần
  let sunk = false;    // Q đã được giữ (có thể đang chìm vào sàn)
  let popping = false; // đang trồi lên sàn sau khi chìm: giữ tầm tìm sàn FP_POP cho tới khi lên hẳn
  let wheelDir = 0;    // 1 = tiến (như giữ W), -1 = lùi (như giữ S), 0 = dừng
  let wheelUntil = 0;  // thời điểm hết hiệu lực giữ từ lần scroll gần nhất

  const step = (now: number) => {
    const dt = Math.min(0.1, (now - fp.last) / 1000);
    fp.last = now;
    const sc = c.state.fpScale;   // hệ số co theo cỡ model
    const eyeH = FP_EYE * sc;
    const pos = perspCamera.position;
    const k = fp.keys;
    const fast = k.has('shift') ? 3 : 1;
    const tm = touch.move;
    const keyMove = k.has('w') || k.has('s') || k.has('a') || k.has('d') || k.has('arrowup') || k.has('arrowdown') || k.has('arrowleft') || k.has('arrowright');
    const wheelMove = now < wheelUntil ? wheelDir : 0;
    const move = keyMove || tm.x !== 0 || tm.y !== 0 || wheelMove !== 0;
    const vertUp = k.has('q') || touch.up, vertDown = k.has('e') || touch.down;
    const vert = vertUp || vertDown;
    const prevX = pos.x, prevZ = pos.z;
    if (move) {
      const speed = FP_WALK_SPEED * sc * fp.speedMul * fast * dt; // Shift = chạy
      // đi theo mặt phẳng ngang (không bay theo hướng ngẩng/cúi)
      const walk = new THREE.Vector3(Math.sin(fp.yaw), 0, Math.cos(fp.yaw));
      const right = new THREE.Vector3().crossVectors(walk, new THREE.Vector3(0, 1, 0)).normalize();
      if (k.has('w') || k.has('arrowup')) pos.addScaledVector(walk, speed);
      if (k.has('s') || k.has('arrowdown')) pos.addScaledVector(walk, -speed);
      if (wheelMove !== 0) pos.addScaledVector(walk, speed * 3 * wheelMove);
      if (k.has('d') || k.has('arrowright')) pos.addScaledVector(right, speed);
      if (k.has('a') || k.has('arrowleft')) pos.addScaledVector(right, -speed);
      if (tm.y !== 0) pos.addScaledVector(walk, speed * tm.y);
      if (tm.x !== 0) pos.addScaledVector(right, speed * tm.x);
    }
    if (vert) {
      // E/▲ nâng, Q/▼ hạ độ cao mắt (cho phép chìm xuyên sàn; khi thả mới xét lại sàn)
      const v = FP_VERT_SPEED * sc * fp.speedMul * fast * dt;
      if (vertUp) pos.y += v;
      if (vertDown) { pos.y -= v; sunk = true; }
      vy = 0; pending = true; air = false;
      applyView();
      return;
    }
    const settling = targetY !== null && Math.abs(targetY - pos.y) > 1e-3;
    if (!move && !air && !settling && !pending) return;

    // Khi di chuyển nhanh qua dốc/cầu thang, chia nhỏ quãng ngang để không bị tụt xuyên dưới mặt sàn kế tiếp.
    const stepMax = FP_STEP * sc;
    const dx = pos.x - prevX, dz = pos.z - prevZ;
    const horizDist = Math.hypot(dx, dz);
    const subSteps = move && horizDist > stepMax * 0.5
      ? Math.min(8, Math.ceil(horizDist / (stepMax * 0.5)))
      : 1;
    if (subSteps > 1) {
      const endX = pos.x, endZ = pos.z;
      for (let s = 1; s < subSteps; s++) {
        const ratio = s / subSteps;
        pos.x = prevX + dx * ratio;
        pos.z = prevZ + dz * ratio;
        const midY = floorY(stepMax);
        if (midY !== null) {
          const mt = midY + eyeH;
          if (pos.y < mt) pos.y = mt;
        }
      }
      pos.x = endX;
      pos.z = endZ;
    }

    // Vừa chìm bằng Q: nếu mặt sàn còn trong tầm FP_POP phía trên chân thì trồi lên; chìm sâu hơn thì chỉ xét sàn bên dưới.
    const usePop = (sunk && pending) || popping;
    const fy = floorY(usePop ? FP_POP * sc : stepMax);
    pending = false; sunk = false;
    if (fy !== null) {
      const t = fy + eyeH;
      targetY = t;
      if (pos.y > t + 1e-3) {
        if (!air && pos.y - t <= stepMax * 1.5) {
          // Xuống dốc / bậc nhỏ: bám mượt theo sàn thay vì trễ do rơi tự do từ vy = 0
          pos.y += (t - pos.y) * Math.min(1, 18 * dt);
        } else {
          // Rơi có gia tốc từ độ cao lớn (hoặc sau khi dùng E)
          const maxFall = Math.max(30 * sc * Math.max(1, fp.speedMul), horizDist / Math.max(1e-3, dt));
          vy = Math.min(vy + 15 * sc * Math.max(1, fp.speedMul) * dt, maxFall);
          pos.y = Math.max(t, pos.y - vy * dt);
        }
      } else if (pos.y < t - 1e-3) {
        const climbAlpha = t - pos.y > stepMax * 0.6 ? 1 : Math.min(1, 24 * dt);
        pos.y += (t - pos.y) * climbAlpha;    // leo bậc / trồi lên nhanh để không tụt dưới dốc khi chạy nhanh
      }
      if (pos.y <= t + 1e-3) vy = 0;
      air = pos.y > t + stepMax * 1.5;
      popping = usePop && pos.y < t - 1e-3;
    } else {
      popping = false;
      air = false;                                    // không có sàn: giữ nguyên độ cao
      targetY = pos.y;
    }
    applyView();
  };

  // ---- vào / ra chế độ
  /** mặt đỡ gần nhất dưới điểm `at` (sàn/địa hình), hoặc null */
  const surfaceBelow = (at: THREE.Vector3): THREE.Vector3 | null => {
    const rc = new THREE.Raycaster();
    rc.set(at.clone().add(new THREE.Vector3(0, Math.max(10, c.modelRadius * 4), 0)), new THREE.Vector3(0, -1, 0));
    (rc as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    let best: THREE.Vector3 | null = null, bestD = Infinity;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(rc, []);
      if (h && h.point && h.distance < bestD) { bestD = h.distance; best = h.point.clone(); }
    }
    return best;
  };

  const syncFromCamera = () => {
    const d = perspCamera.getWorldDirection(new THREE.Vector3());
    fp.yaw = Math.atan2(d.x, d.z);
    fp.pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)), -FP_PITCH_LIMIT, FP_PITCH_LIMIT);
    perspCamera.near = FP_NEAR * c.state.fpScale;
    perspCamera.far = Math.max(10000, c.modelRadius * 50);
    perspCamera.updateProjectionMatrix();
    targetY = perspCamera.position.y;
    vy = 0; air = false; pending = false; sunk = false; popping = false;
    fp.last = performance.now();
    applyView();
  };

  const enter = (keepView = false) => {
    if (c.state.fpActive) return;
    c.state.anim = null; c.state.rollAnim = null;
    c.state.fpScale = fpScaleFor(c.modelRadius);
    c.world.updateMatrixWorld(true);
    const camera = c.camera;
    fp.saved = {
      cam: camera, pos: camera.position.clone(), up: camera.up.clone(), target: controls.target.clone(),
      fov: perspCamera.fov, near: perspCamera.near, far: perspCamera.far,
    };
    if (camera === perspCamera) { fp.saved.pos.copy(perspCamera.position); }
    const d = camera.getWorldDirection(new THREE.Vector3());
    fp.yaw = Math.atan2(d.x, d.z);
    fp.pitch = keepView
      ? THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)), -FP_PITCH_LIMIT, FP_PITCH_LIMIT)
      : 0; // mặc định nhìn ngang
    if (!keepView) {
      // Đặt người xem lên mặt đỡ gần nhất dưới tâm (sàn/địa hình) cao FP_EYE; không có thì ở ngay tâm.
      const eye = controls.target.clone();
      const ground = surfaceBelow(eye);
      if (ground) eye.set(eye.x, ground.y + FP_EYE * c.state.fpScale, eye.z);
      perspCamera.fov = FP_FOV;
      perspCamera.position.copy(eye);
    }
    perspCamera.near = FP_NEAR * c.state.fpScale;
    perspCamera.far = Math.max(10000, c.modelRadius * 50);
    perspCamera.updateProjectionMatrix();
    setActiveCamera(c, perspCamera);
    controls.enabled = false;
    c.state.fpActive = true;
    c.cursors.setFirstPerson(true);
    minimap.show();
    touch.show();
    targetY = perspCamera.position.y;
    vy = 0; air = false; pending = false; sunk = false; popping = false;
    cubeNav.visible = false;
    if (cubeNav.isHovering) cubeNav.setHover(null);
    c.cursors.setCubeHover(false);
    fp.last = performance.now();
    applyView();
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('contextmenu', onCanvasContextMenu);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', resetInput);
    window.addEventListener('contextmenu', resetInput, { capture: true });
    window.addEventListener('dragstart', resetInput);
    window.addEventListener('focusin', onFocusIn);
    document.addEventListener('visibilitychange', onVisibilityChange);
  };

  const exit = () => {
    if (!c.state.fpActive) return;
    c.state.fpActive = false;
    c.cursors.setFirstPerson(false);
    minimap.hide();
    touch.hide();
    toast.hide();
    cubeNav.visible = true;
    resetInput();
    dom.removeEventListener('pointerdown', onPointerDown);
    dom.removeEventListener('contextmenu', onCanvasContextMenu);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', resetInput);
    window.removeEventListener('contextmenu', resetInput, { capture: true } as EventListenerOptions);
    window.removeEventListener('dragstart', resetInput);
    window.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    const sv = fp.saved;
    fp.saved = null;
    if (sv) {
      // trả perspCamera về thông số cũ, rồi quay lại camera trước đó (có thể là view ortho từ viewpoint)
      perspCamera.fov = sv.fov; perspCamera.near = sv.near; perspCamera.far = sv.far;
      perspCamera.updateProjectionMatrix();
      setActiveCamera(c, sv.cam);
      sv.cam.position.copy(sv.pos);
      sv.cam.up.copy(sv.up);
      sv.cam.lookAt(sv.target);
      controls.target.copy(sv.target);
    }
    controls.enabled = true;
    controls.update();
    c.invalidate();
  };

  const moveForward = (steps: number) => {
    if (!c.state.fpActive || !Number.isFinite(steps) || steps === 0) return;
    wheelDir = steps > 0 ? 1 : -1;
    wheelUntil = performance.now() + 180;
    c.invalidate();
  };

  return {
    enter,
    syncFromCamera,
    exit,
    step,
    moveForward,
    setInvertLook,
    drawMinimapIfDirty: minimap.drawIfDirty,
    drawMinimap: minimap.draw,
    dispose() {
      exit();
      touch.dispose();
      toast.dispose();
    },
  };
}
