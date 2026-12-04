import * as THREE from 'three';
import type { ViewerContext } from './types';

export type PivotSource = 'cursor' | 'selection' | 'target';

export interface OrbitPivotResult {
  pivot: THREE.Vector3;
  source: PivotSource;
}

const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _qYaw = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _qAll = new THREE.Quaternion();
const _worldBox = new THREE.Box3();

/**
 * Computes the world-space center of all currently selected entities across visible layers.
 */
export function getSelectionWorldCenter(c: ViewerContext): THREE.Vector3 | null {
  c.world.updateMatrixWorld(true);
  const totalBox = new THREE.Box3();
  let hasAny = false;

  for (const l of c.layers.values()) {
    if (!l.holder.visible || !l.selection.selectedIds.size) continue;
    const localBox = l.selection.getSelectionBox();
    if (!localBox) continue;
    _worldBox.copy(localBox).applyMatrix4(l.model.group.matrixWorld);
    if (!hasAny) {
      totalBox.copy(_worldBox);
      hasAny = true;
    } else {
      totalBox.union(_worldBox);
    }
  }

  return hasAny ? totalBox.getCenter(new THREE.Vector3()) : null;
}

/**
 * Resolves the orbit pivot at the start of an orbit drag:
 * - Cursor hit on model (if not clicking an already-selected entity when selection exists) -> cursor hit point
 * - Active selection (when dragging on selected entity or empty space) -> selection center
 * - Fallback -> current controls.target
 */
export function resolveOrbitPivot(
  c: ViewerContext,
  clientX: number,
  clientY: number,
  raycaster: THREE.Raycaster,
): OrbitPivotResult {
  const dom = c.renderer.domElement;
  const rect = dom.getBoundingClientRect();
  const selCenter = getSelectionWorldCenter(c);

  if (rect.width > 0 && rect.height > 0) {
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), c.camera);
    const clipPlanes = c.renderer.clippingPlanes;
    (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = !clipPlanes.length;

    let best: { distance: number; point: THREE.Vector3; isSelected: boolean } | null = null;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(raycaster, clipPlanes, false);
      if (h && h.point && (!best || h.distance < best.distance)) {
        best = {
          distance: h.distance,
          point: h.point,
          isSelected: l.selection.selectedIds.has(h.id),
        };
      }
    }

    if (best) {
      if (best.isSelected && selCenter) {
        return { pivot: selCenter, source: 'selection' };
      }
      return { pivot: best.point.clone(), source: 'cursor' };
    }
  }

  if (selCenter) {
    return { pivot: selCenter, source: 'selection' };
  }

  return { pivot: c.controls.target.clone(), source: 'target' };
}

/**
 * Orbits both camera.position and controls.target around an arbitrary 3D pivot
 * without any sudden camera jump when the drag begins.
 */
export function rotateAroundPivot(
  c: ViewerContext,
  pivot: THREE.Vector3,
  dTheta: number,
  dPhi: number,
) {
  const { camera, controls } = c;

  _fwd.copy(controls.target).sub(camera.position);
  const dist = _fwd.length();
  if (dist < 1e-6) return;
  _fwd.divideScalar(dist);

  // Trục "lên" của orbit = camera.up hiện tại (bình thường là +Y; sau khi roll ở mặt bên bằng mũi tên ViewCube là ±X / ±Z).
  // Trước đây cố định +Y và đặt lại camera.up = Y -> kéo orbit sau khi roll làm camera nhảy về hướng trước khi roll.
  _up.copy(camera.up).normalize();
  if (_up.lengthSq() < 1e-6) _up.set(0, 1, 0);

  const curPhi = Math.acos(THREE.MathUtils.clamp(-_fwd.dot(_up), -1, 1));
  const nextPhi = THREE.MathUtils.clamp(curPhi + dPhi, 0.02, Math.PI - 0.02);
  const clampedDPhi = nextPhi - curPhi;

  _right.crossVectors(_fwd, _up);
  if (_right.lengthSq() < 1e-6) {
    _right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  } else {
    _right.normalize();
  }

  _qYaw.setFromAxisAngle(_up, dTheta);
  _qPitch.setFromAxisAngle(_right, clampedDPhi);
  _qAll.multiplyQuaternions(_qYaw, _qPitch);

  camera.position.sub(pivot).applyQuaternion(_qAll).add(pivot);
  controls.target.sub(pivot).applyQuaternion(_qAll).add(pivot);
  camera.lookAt(controls.target);
  camera.updateMatrixWorld();
}
