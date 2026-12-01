import * as THREE from 'three';
import { posRange } from '../vsfx/buildScene';
import { applyCameraRange } from './cameraUtils';
import type { ViewerContext } from './types';

const ISO = new THREE.Vector3(1, 1, 1).normalize();
const FIT_MS = 420, HOME_MS = 520;

/** Hộp bao (thế giới) của mọi layer đang hiện; rỗng nếu không có gì. */
function modelBox(c: ViewerContext): THREE.Box3 {
  const box = new THREE.Box3();
  for (const l of c.layers.values()) if (l.holder.visible) box.expandByObject(l.holder);
  return box;
}

/** Hộp bao (thế giới) của các đối tượng đang chọn; rỗng nếu không chọn gì. Đọc đỉnh thật (kể cả đang bung / nén Int16). */
function selectionBox(c: ViewerContext): THREE.Box3 {
  const box = new THREE.Box3(), local = new THREE.Box3(), v = new THREE.Vector3();
  c.world.updateMatrixWorld(true);
  for (const l of c.layers.values()) {
    if (!l.holder.visible || !l.selection.selectedIds.size) continue;
    local.makeEmpty();
    for (const id of l.selection.selectedIds) {
      for (const { batch, range } of l.model.parts.get(id) ?? []) {
        const wire = batch.kind === 'wire' || range.vCount === 0;
        const arr = wire
          ? (batch.edgeQ ? null : batch.edgePositions.subarray(range.eStart * 3, (range.eStart + range.eCount) * 3))
          : posRange(batch, range.vStart, range.vCount);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i += 3) local.expandByPoint(v.set(arr[i], arr[i + 1], arr[i + 2]));
      }
    }
    if (!local.isEmpty()) box.union(local.clone().applyMatrix4(l.model.group.matrixWorld));
  }
  return box;
}

/**
 * FIT: giữ NGUYÊN hướng nhìn hiện tại, chỉ dời / zoom để các đối tượng đang chọn (hoặc cả mô hình nếu không chọn gì) vừa khung.
 * Không đổi `modelRadius` (tốc độ đi bộ, near… của cả mô hình vẫn theo cỡ mô hình).
 */
export function fitView(c: ViewerContext) {
  if (c.state.fpActive) return;
  c.state.anim = null; c.state.rollAnim = null;
  let box = selectionBox(c);
  const selected = !box.isEmpty();
  if (!selected) box = modelBox(c);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) || 1;
  const center = box.getCenter(new THREE.Vector3());

  const cam = c.camera;
  const dir = cam.position.clone().sub(c.controls.target);
  if (dir.lengthSq() < 1e-12) dir.copy(ISO); else dir.normalize();

  const isOrtho = (cam as THREE.OrthographicCamera).isOrthographicCamera;
  const pc = cam as THREE.PerspectiveCamera;
  const radius = isOrtho ? Math.max(r * 1.2, 1e-3) : (r * 0.65) / Math.tan(THREE.MathUtils.degToRad(pc.fov) / 2);
  // dời tâm, đổi khoảng cách và zoom mượt (hướng nhìn giữ nguyên)
  c.snapView(dir, cam.up.clone(), FIT_MS, {
    center,
    radius,
    orthoHalf: isOrtho ? Math.max(1e-3, r * 0.6) : undefined,
    finish: () => {
      if (!isOrtho) { pc.near = Math.min(0.25, Math.max(1e-4, r * 0.02)); pc.updateProjectionMatrix(); }
      c.invalidate();
    },
  });
}

/**
 * HOME: về góc nhìn mặc định của mô hình — hướng iso, cả mô hình vừa khung (đặt lại zoom / near / far theo cỡ mô hình),
 * có hoạt ảnh xoay tới hướng iso.
 */
export function goHome(c: ViewerContext) {
  if (c.state.fpActive) return;
  const box = modelBox(c);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) || 1;
  const center = box.getCenter(new THREE.Vector3());
  c.modelRadius = r;
  // dời tâm, đổi khoảng cách / zoom và xoay tới iso CÙNG LÚC trong một hoạt ảnh; xong thì đặt near/far theo cỡ mô hình
  c.snapView(ISO.clone(), undefined, HOME_MS, {
    center,
    radius: r * 1.2,
    orthoHalf: Math.max(0.5, r * 0.6),
    finish: () => {
      applyCameraRange(c, c.camera, r, true);
      c.invalidate();
    },
  });
}
