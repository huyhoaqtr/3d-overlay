import * as THREE from 'three';
import { updateCameraNear, updatePanSpeed } from './cameraUtils';
import type { Interaction } from './interaction';
import type { ViewerContext } from './types';

/**
 * Zoom bằng con lăn. Orthographic: đổi `zoom`, bám theo con trỏ. Perspective: zoom theo con trỏ chuẩn CAD/BIM — raycast tới
 * bề mặt dưới chuột, cho phép đi xuyên qua tường/vỏ ống khi đã vào sát. Ở 1st Person không zoom (di chuyển bằng WASD).
 */
export function createWheelZoom(c: ViewerContext, interaction: Interaction) {
  const dom = c.renderer.domElement;
  const raycaster = new THREE.Raycaster();
  (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
  let wheelCursorTimer: number | null = null;
  /** cuộn con lăn ở bất kỳ công cụ nào: tạm hiện con trỏ Zoom In / Zoom Out, ngừng cuộn 220 ms thì trả về con trỏ của công cụ */
  const flashZoomCursor = (zoomIn: boolean) => {
    c.cursors.setActiveDrag(zoomIn ? 'zoom-in' : 'zoom-out');
    if (wheelCursorTimer != null) clearTimeout(wheelCursorTimer);
    wheelCursorTimer = window.setTimeout(() => {
      wheelCursorTimer = null;
      c.cursors.setActiveDrag(null);
    }, 220);
  };

  // Zoom theo con trỏ chuột chuẩn CAD/BIM: raycast tới bề mặt dưới chuột, zoom mượt mà,
  // tự động cập nhật tiêu cự (target) và cho phép đi xuyên qua tường/vỏ ống khi đã vào sát.
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.deltaY === 0) return;
    flashZoomCursor(e.deltaY < 0);
    if (c.state.fpActive) {
      interaction.begin(150);
      c.firstPerson.moveForward(-e.deltaY / 100);
      return;
    }
    if (c.state.anim) c.state.anim = null;
    if (c.state.rollAnim) c.state.rollAnim = null;
    interaction.begin(150);

    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const mouseX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const mouseY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(new THREE.Vector2(mouseX, mouseY), c.camera);

    let hitDist: number | null = null;
    let hitPoint: THREE.Vector3 | null = null;
    const clipPlanes = c.renderer.clippingPlanes;
    (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = !clipPlanes.length;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(raycaster, clipPlanes);
      if (h && (hitDist === null || h.distance < hitDist)) {
        hitDist = h.distance;
        if (h.point) hitPoint = h.point.clone();
      }
    }

    const isZoomIn = e.deltaY < 0;
    const zoomSpeed = Math.max(0.05, Number.isFinite(c.zoomSpeed) ? c.zoomSpeed : 1);
    const zoomFactor = Math.min(Math.max(Math.abs(e.deltaY) / 100, 0.1), 2.0) * zoomSpeed;
    if ((c.camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const scale = Math.pow(1.15, zoomFactor);
      const o = c.camera as THREE.OrthographicCamera;
      const oldZoom = o.zoom;
      o.zoom = THREE.MathUtils.clamp(oldZoom * (isZoomIn ? scale : 1 / scale), 0.001, 1000);
      // zoom bám theo con trỏ: giữ điểm dưới chuột đứng yên trên màn hình
      const k = o.zoom / oldZoom;
      if (k !== 1) {
        const rightV = new THREE.Vector3().setFromMatrixColumn(o.matrixWorld, 0).normalize();
        const upV = new THREE.Vector3().setFromMatrixColumn(o.matrixWorld, 1).normalize();
        const shift = rightV.multiplyScalar(mouseX * (o.right - o.left) / 2 / oldZoom)
          .add(upV.multiplyScalar(mouseY * (o.top - o.bottom) / 2 / oldZoom))
          .multiplyScalar(1 - 1 / k);
        o.position.add(shift);
        c.controls.target.add(shift);
      }
      o.updateProjectionMatrix();
      c.controls.update();
      c.invalidate();
      return;
    }
    const rayDir = raycaster.ray.direction.clone().normalize();
    const forward = c.camera.getWorldDirection(new THREE.Vector3()).normalize();
    const s = Math.max(0.01, c.modelRadius);
    const throughDist = Math.min(0.15, s * 0.05);
    const minFocalDist = Math.min(0.5, s * 0.15);
    const pushTargetDist = Math.min(1.5, s * 0.5);
    const skyMinDist = Math.min(1.0, s * 0.3);
    const skyMaxDist = Math.max(10.0, s * 2.0);

    if (hitDist !== null && hitPoint !== null) {
      if (isZoomIn) {
        if (hitDist > throughDist) {
          const step = Math.min(hitDist * 0.25 * zoomFactor, hitDist - throughDist * 0.15);
          c.camera.position.addScaledVector(rayDir, step);
          const newFocalDist = Math.max(minFocalDist, hitDist - step);
          c.controls.target.copy(c.camera.position).addScaledVector(forward, newFocalDist);
        } else {
          // Đã sát bề mặt mà người dùng vẫn muốn zoom tới -> cho phép xuyên qua để vào trong ống/phòng
          const step = Math.max(throughDist, hitDist * 0.5) * zoomFactor;
          c.camera.position.addScaledVector(rayDir, step);
          c.controls.target.copy(c.camera.position).addScaledVector(forward, pushTargetDist);
        }
      } else {
        const step = Math.max(hitDist * 0.25 * zoomFactor, throughDist);
        c.camera.position.addScaledVector(rayDir, -step);
        const targetDist = c.camera.position.distanceTo(c.controls.target);
        if (targetDist < pushTargetDist * 0.65) {
          c.controls.target.copy(c.camera.position).addScaledVector(forward, pushTargetDist);
        }
      }
    } else {
      // Vùng trời / không gian trống: tịnh tiến cả c.camera và target theo hướng tia chuột
      const curDist = c.camera.position.distanceTo(c.controls.target);
      const effectiveDist = Math.max(skyMinDist, Math.min(curDist, skyMaxDist));
      const step = effectiveDist * 0.2 * zoomFactor;
      if (isZoomIn) {
        c.camera.position.addScaledVector(rayDir, step);
        c.controls.target.addScaledVector(rayDir, step);
      } else {
        c.camera.position.addScaledVector(rayDir, -step);
        c.controls.target.addScaledVector(rayDir, -step);
      }
    }

    // Giữ panSpeed luôn nhạy khi khoảng cách tiêu cự gần
    updatePanSpeed(c);
    const newDist = c.camera.position.distanceTo(c.controls.target);

    // Dynamic Near Plane: giữ Early-Z khi nhìn xa và hạ xuống khi soi cận cảnh
    const approxDist = hitDist !== null ? (isZoomIn ? Math.max(throughDist * 0.25, hitDist * 0.75) : hitDist) : newDist;
    updateCameraNear(c, approxDist);

    c.controls.update();
    c.invalidate();
  };

  dom.addEventListener('wheel', onWheel, { passive: false, capture: true });
  return {
    dispose() {
      if (wheelCursorTimer != null) clearTimeout(wheelCursorTimer);
      dom.removeEventListener('wheel', onWheel, { capture: true } as EventListenerOptions);
    },
  };
}
