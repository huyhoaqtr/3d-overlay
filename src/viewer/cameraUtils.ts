import * as THREE from 'three';
import type { ViewerCamera, ViewerContext } from './types';

/** Bản vẽ 2D (sheet): tắt xoay, chuột trái = kéo (pan), lăn = zoom; trở lại bình thường khi không còn bản vẽ. */
export function setSheetControls(c: ViewerContext, sheet: boolean) {
  const ctl = c.controls;
  ctl.enableRotate = !sheet;
  ctl.mouseButtons = { LEFT: sheet ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  ctl.touches = { ONE: sheet ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  ctl.screenSpacePanning = true;
}

/** Đặt khoảng nhìn cho camera đang dùng theo cỡ mô hình r (m). Ortho: kích thước khung nhìn do frustum + zoom quyết định,
 *  near âm lớn để không cắt mô hình khi kéo/zoom; perspective: near/far theo r. */
export function applyCameraRange(c: ViewerContext, cam: ViewerCamera, r: number, resetOrtho: boolean) {
  if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
    const o = cam as THREE.OrthographicCamera;
    if (resetOrtho) {
      const halfH = Math.max(0.5, r * 0.6);
      const aspect = c.size[0] / Math.max(1, c.size[1]);
      o.top = halfH; o.bottom = -halfH; o.left = -halfH * aspect; o.right = halfH * aspect;
      o.zoom = 1;
    }
    o.near = -Math.max(1000, r * 20);
    o.far = Math.max(10000, r * 50);
  } else {
    cam.near = Math.min(0.25, Math.max(0.001, r * 0.02));
    cam.far = Math.max(r * 50, 10000);
  }
  cam.updateProjectionMatrix();
}

/** Đổi camera đang dùng (đèn gắn theo camera + OrbitControls chuyển theo). */
export function setActiveCamera(c: ViewerContext, next: ViewerCamera) {
  if (c.camera === next) return;
  c.camera = next;
  next.add(c.lights.ambient, c.lights.main);
  c.controls.object = next;
  c.onCameraChange?.(next);
}

/** Dynamic near plane (chỉ perspective): giữ Early-Z khi nhìn xa và hạ near xuống khi soi cận cảnh. */
export function updateCameraNear(c: ViewerContext, dist: number) {
  const camera = c.camera;
  if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
  const baseNear = Math.min(0.25, Math.max(0.001, c.modelRadius * 0.02));
  const minNear = Math.min(0.01, Math.max(0.0005, c.modelRadius * 0.001));
  const nearThreshold = Math.min(3.0, c.modelRadius * 0.5);
  const targetNear = dist < nearThreshold ? Math.max(minNear, dist * 0.08) : baseNear;
  if (Math.abs(targetNear - camera.near) / camera.near > 0.2) {
    camera.near = targetNear;
    camera.updateProjectionMatrix();
  }
}

/** Thích ứng tốc độ pan khi camera ở rất gần mô hình. */
export function updatePanSpeed(c: ViewerContext) {
  const minPanDist = Math.min(2.0, Math.max(0.02, c.modelRadius * 0.25));
  const dist = c.camera.position.distanceTo(c.controls.target);
  c.controls.panSpeed = dist < minPanDist
    ? Math.min(5.0, minPanDist / Math.max(minPanDist * 0.05, dist))
    : 1.0;
}
