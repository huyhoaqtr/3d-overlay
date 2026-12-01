import * as THREE from 'three';
import type { ViewAnimTarget, ViewerContext } from './types';

/** Hoạt ảnh góc nhìn: xoay tới hướng cho trước (snapView), bước sang mặt kế (stepView), lăn 90° quanh trục nhìn (rollView). */
export function createViewAnimations(c: ViewerContext) {
  const snapView = (dirWorld: THREE.Vector3, upOverride?: THREE.Vector3, duration = 380, to?: ViewAnimTarget) => {
    if (c.state.fpActive) return;
    c.state.lastUIActionTime = performance.now();
    c.state.rollAnim = null;
    const center = c.controls.target.clone();
    const currentOffset = c.camera.position.clone().sub(center);
    const radius = Math.max(currentOffset.length(), Math.min(0.5, c.modelRadius * 0.2));

    const startDir = currentOffset.clone().normalize();
    let targetDir = dirWorld.clone().normalize();

    // Khi nhìn trực diện đỉnh (TOP) hoặc đáy (BOTTOM):
    // Đặt camera lệch cực một góc nhỏ epsilon = 0.005 rad (~0.28 độ) dọc theo trục +Z.
    // Điều này ngăn chặn triệt để hiện tượng Gimbal Lock / suy biến cực của OrbitControls (kéo chuột bị trơ),
    // đồng thời camera.up luôn được giữ thẳng đứng (0, 1, 0) giúp người dùng xoay orbit chuột siêu mượt mà!
    if (targetDir.y > 0.99) {
      targetDir.set(0, Math.cos(0.005), Math.sin(0.005)).normalize();
    } else if (targetDir.y < -0.99) {
      targetDir.set(0, -Math.cos(0.005), Math.sin(0.005)).normalize();
    }

    const startUp = c.camera.up.clone().normalize();
    const targetUp = upOverride ? upOverride.clone().normalize() : new THREE.Vector3(0, 1, 0);

    const dot = THREE.MathUtils.clamp(startDir.dot(targetDir), -1, 1);
    let totalAngle = Math.acos(dot);
    let rotAxis = new THREE.Vector3().crossVectors(startDir, targetDir);

    if (rotAxis.lengthSq() < 1e-6) {
      if (dot < -0.99) {
        // Đối diện 180 độ: chọn trục vuông góc với startDir
        if (Math.abs(startDir.y) < 0.9) {
          rotAxis.set(0, 1, 0).cross(startDir).normalize();
        } else {
          rotAxis.set(1, 0, 0).cross(startDir).normalize();
        }
      } else {
        rotAxis.set(0, 1, 0);
        totalAngle = 0;
      }
    } else {
      rotAxis.normalize();
    }

    const cam = c.camera as THREE.OrthographicCamera;
    c.state.anim = {
      to,
      fromOrtho: cam.isOrthographicCamera ? cam.top / cam.zoom : undefined,
      start: performance.now(),
      duration,
      center,
      radius,
      startDir,
      targetDir,
      rotAxis,
      totalAngle,
      startUp,
      targetUp,
    };
    c.invalidate();
  };

  const stepView = (dir: 'up' | 'down' | 'left' | 'right') => {
    if (c.state.fpActive) return;
    c.state.lastUIActionTime = performance.now();
    const camRight = new THREE.Vector3().setFromMatrixColumn(c.camera.matrixWorld, 0).normalize();
    const camUp = new THREE.Vector3().setFromMatrixColumn(c.camera.matrixWorld, 1).normalize();

    let stepTarget: THREE.Vector3;
    if (dir === 'up') stepTarget = camUp;
    else if (dir === 'down') stepTarget = camUp.clone().negate();
    else if (dir === 'left') stepTarget = camRight.clone().negate();
    else stepTarget = camRight;

    const absX = Math.abs(stepTarget.x);
    const absY = Math.abs(stepTarget.y);
    const absZ = Math.abs(stepTarget.z);
    const max = Math.max(absX, absY, absZ);
    const axis = new THREE.Vector3(
      max === absX ? Math.sign(stepTarget.x) : 0,
      max === absY ? Math.sign(stepTarget.y) : 0,
      max === absZ ? Math.sign(stepTarget.z) : 0,
    );

    snapView(axis);
  };

  const rollView = (dir: 'ccw' | 'cw') => {
    if (c.state.fpActive) return;
    c.state.lastUIActionTime = performance.now();
    const center = c.controls.target.clone();
    const currentOffset = c.camera.position.clone().sub(center);
    const radius = Math.max(currentOffset.length(), Math.min(0.5, c.modelRadius * 0.2));
    const normOffset = currentOffset.clone().normalize();
    const angle = dir === 'ccw' ? -Math.PI / 2 : Math.PI / 2;

    // TH1: Đang ở TOP hoặc BOTTOM (|normOffset.y| > 0.98)
    // Tại cực, tia nhìn và c.camera.up song song nên không thể xoay c.camera.up quanh tia nhìn.
    // Thay vào đó, xoay góc azimuthal theta quanh trục Y một góc +-90 độ đồng bộ với rotAxis!
    if (Math.abs(normOffset.y) > 0.98) {
      let curTheta = Math.atan2(normOffset.x, normOffset.z);
      curTheta = Math.round(curTheta / (Math.PI / 2)) * (Math.PI / 2);

      const isTop = normOffset.y > 0;
      // Ở TOP: quay theo chiều kim đồng hồ (CW) ứng với góc theta tăng (+Y), CCW ứng với theta giảm (-Y)
      // Ở BOTTOM: góc nhìn từ đáy lên nên chiều quay ngược lại
      const isClockwise = dir === 'cw';
      const rotSign = isTop ? (isClockwise ? 1 : -1) : (isClockwise ? -1 : 1);

      const rotAxis = new THREE.Vector3(0, rotSign, 0);
      const deltaTheta = rotSign * (Math.PI / 2);
      const targetTheta = curTheta + deltaTheta;
      const signY = isTop ? 1 : -1;
      const phi = isTop ? 0.005 : Math.PI - 0.005;

      const targetDir = new THREE.Vector3(
        Math.sin(phi) * Math.sin(targetTheta),
        signY * Math.cos(0.005),
        Math.sin(phi) * Math.cos(targetTheta)
      ).normalize();

      c.state.anim = {
        start: performance.now(),
        duration: 320,
        center,
        radius,
        startDir: normOffset,
        targetDir,
        rotAxis,
        totalAngle: Math.PI / 2,
        startUp: new THREE.Vector3(0, 1, 0),
        targetUp: new THREE.Vector3(0, 1, 0),
      };
      c.state.rollAnim = null;
      c.invalidate();
      return;
    }

    // TH2: Đang ở các mặt bên (FRONT, BACK, LEFT, RIGHT)
    const forward = center.clone().sub(c.camera.position).normalize();
    const startUp = c.camera.up.clone().normalize();
    const q = new THREE.Quaternion().setFromAxisAngle(forward, angle);
    const targetUp = startUp.clone().applyQuaternion(q).normalize();

    const absX = Math.abs(targetUp.x);
    const absY = Math.abs(targetUp.y);
    const absZ = Math.abs(targetUp.z);
    const max = Math.max(absX, absY, absZ);
    if (max === absX) targetUp.set(Math.sign(targetUp.x), 0, 0);
    else if (max === absY) targetUp.set(0, Math.sign(targetUp.y), 0);
    else targetUp.set(0, 0, Math.sign(targetUp.z));

    c.state.anim = null;
    c.state.rollAnim = {
      start: performance.now(),
      duration: 320,
      axis: forward,
      startUp,
      targetUp,
      totalAngle: angle,
    };
    c.invalidate();
  };

  return { snapView, stepView, rollView };
}

/** Ortho: đặt nửa chiều cao khung nhìn (zoom về 1) theo tỉ lệ khung hiện tại. */
function setOrthoHalf(c: ViewerContext, half: number) {
  const o = c.camera as THREE.OrthographicCamera;
  if (!o.isOrthographicCamera) return;
  const aspect = c.size[0] / Math.max(1, c.size[1]);
  o.top = half; o.bottom = -half; o.left = -half * aspect; o.right = half * aspect; o.zoom = 1;
  o.updateProjectionMatrix();
}

/** Một bước hoạt ảnh trong vòng lặp vẽ: nội suy xoay/lăn đang chạy; không có hoạt ảnh thì cho OrbitControls cập nhật (damping). */
export function tickViewAnimations(c: ViewerContext) {
  const { camera, controls } = c;
  if (c.state.anim) {
    const a = c.state.anim, to = a.to;
    const elapsed = performance.now() - a.start;
    const t = Math.min(elapsed / a.duration, 1);
    // easeInOutCubic: siêu mượt theo phong cách Autodesk
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const curDir = a.startDir.clone();
    if (a.totalAngle > 1e-4) {
      curDir.applyAxisAngle(a.rotAxis, a.totalAngle * e);
    }
    // tâm + khoảng cách nội suy về đích (Home / Fit); hoạt ảnh xoay thuần thì giữ nguyên
    const cen = to ? a.center.clone().lerp(to.center, e) : a.center;
    const rad = to ? a.radius + (to.radius - a.radius) * e : a.radius;
    const curPos = cen.clone().addScaledVector(curDir, rad);

    const curUp = new THREE.Vector3();
    if (a.startUp.dot(a.targetUp) > 0.999) {
      curUp.copy(a.targetUp);
    } else if (a.startUp.dot(a.targetUp) < -0.999) {
      curUp.copy(a.startUp).applyAxisAngle(curDir, Math.PI * e).normalize();
    } else {
      curUp.copy(a.startUp).lerp(a.targetUp, e).normalize();
    }

    camera.position.copy(curPos);
    camera.up.copy(curUp);
    camera.lookAt(cen);
    controls.target.copy(cen);
    if (to?.orthoHalf !== undefined && a.fromOrtho !== undefined) setOrthoHalf(c, a.fromOrtho + (to.orthoHalf - a.fromOrtho) * e);
    controls.update();
    c.state.dirty = true;

    if (t >= 1) {
      const endCen = to?.center ?? a.center;
      camera.position.copy(endCen).addScaledVector(a.targetDir, to?.radius ?? a.radius);
      camera.up.copy(a.targetUp);
      camera.lookAt(endCen);
      controls.target.copy(endCen);
      if (to?.orthoHalf !== undefined) setOrthoHalf(c, to.orthoHalf);
      controls.update();
      c.state.anim = null;
      to?.finish?.();
    }
  } else if (c.state.rollAnim) {
    const elapsed = performance.now() - c.state.rollAnim.start;
    const t = Math.min(elapsed / c.state.rollAnim.duration, 1);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const currentAngle = c.state.rollAnim.totalAngle * e;
    const q = new THREE.Quaternion().setFromAxisAngle(c.state.rollAnim.axis, currentAngle);
    camera.up.copy(c.state.rollAnim.startUp).applyQuaternion(q).normalize();
    camera.lookAt(controls.target);
    controls.update();
    c.state.dirty = true;

    if (t >= 1) {
      camera.up.copy(c.state.rollAnim.targetUp);
      camera.lookAt(controls.target);
      controls.update();
      c.state.rollAnim = null;
    }
  } else {
    controls.update();                       // có damping: phát 'change' khi còn đang trôi
  }
}
