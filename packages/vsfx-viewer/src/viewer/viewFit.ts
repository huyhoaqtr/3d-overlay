import * as THREE from 'three';
import { partEdges, partVerts } from '../vsfx/buildScene';
import { applyCameraRange, flatFit } from './cameraUtils';
import type { ViewerContext } from './types';

const ISO = new THREE.Vector3(-1, 1, 1).normalize();
const FIT_MS = 420, HOME_MS = 520;

/** Mọi layer đang hiện đều là bản vẽ 2D (sheet/plan). */
function isFlat(c: ViewerContext): boolean {
  const vis = [...c.layers.values()].filter(l => l.holder.visible);
  return vis.length > 0 && vis.every(l => l.data.sheet || l.data.plan);
}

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
      const off = l.model.explodeOffset(id);
      const ox = off ? off[0] : 0, oy = off ? off[1] : 0, oz = off ? off[2] : 0;
      for (const part of l.model.parts.get(id) ?? []) {
        const wire = part.batch.kind === 'wire' || part.range.vCount === 0;
        const arr = wire ? partEdges(part) : partVerts(part);
        for (let i = 0; i < arr.length; i += 3) {
          local.expandByPoint(v.set(arr[i] + ox, arr[i + 1] + oy, arr[i + 2] + oz));
        }
      }
    }
    if (!local.isEmpty()) box.union(local.clone().applyMatrix4(l.model.group.matrixWorld));
  }
  const modBox = c.modify.getSelectedBounds();
  if (modBox) box.union(modBox);
  return box;
}

/**
 * FIT VIEW: giữ NGUYÊN hướng nhìn hiện tại, chỉ dời / zoom để TOÀN BỘ mô hình đang hiện vừa khung (bỏ qua lựa chọn).
 * Không đổi `modelRadius` (tốc độ đi bộ, near… của cả mô hình vẫn theo cỡ mô hình).
 */
export function fitView(c: ViewerContext) {
  if (c.state.fpActive) return;
  frameBox(c, modelBox(c));
}

/**
 * ZOOM TO SELECTION: giữ nguyên hướng nhìn, dời / zoom để các đối tượng ĐANG CHỌN vừa khung.
 * Không chọn gì thì không làm gì; trả về `true` nếu đã zoom.
 */
export function zoomToSelection(c: ViewerContext): boolean {
  if (c.state.fpActive) return false;
  return frameBox(c, selectionBox(c));
}

/** Dời / zoom mượt (giữ hướng nhìn) cho hộp `box` vừa khung; hộp rỗng thì bỏ qua. */
function frameBox(c: ViewerContext, box: THREE.Box3): boolean {
  if (box.isEmpty()) return false;
  c.state.anim = null; c.state.rollAnim = null;
  const size = box.getSize(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) || 1;
  const center = box.getCenter(new THREE.Vector3());

  const cam = c.camera;
  const dir = cam.position.clone().sub(c.controls.target);
  if (dir.lengthSq() < 1e-12) dir.copy(ISO); else dir.normalize();

  const isOrtho = (cam as THREE.OrthographicCamera).isOrthographicCamera;
  const flat = isFlat(c);   // bản vẽ 2D: vừa khít cả tờ theo cả chiều rộng lẫn cao
  const pc = cam as THREE.PerspectiveCamera;
  const radius = isOrtho ? Math.max(r * 1.2, 1e-3) : (r * 0.65) / Math.tan(THREE.MathUtils.degToRad(pc.fov) / 2);
  // dời tâm, đổi khoảng cách và zoom mượt (hướng nhìn giữ nguyên)
  const flatFrame = flat && isOrtho ? flatFit(size, center, c.size[0], c.size[1]) : null;
  c.snapView(dir, cam.up.clone(), FIT_MS, {
    center: flatFrame ? flatFrame.center : center,
    radius,
    orthoHalf: isOrtho ? (flatFrame ? flatFrame.half : Math.max(1e-3, r * 0.6)) : undefined,
    finish: () => {
      if (!isOrtho) { pc.near = Math.min(0.25, Math.max(1e-4, r * 0.02)); pc.updateProjectionMatrix(); }
      c.invalidate();
    },
  });
  return true;
}

/**
 * HOME: về góc nhìn mặc định — mô hình 3D: hướng iso; bản vẽ 2D: nhìn thẳng từ trên xuống; cả mô hình vừa khung (đặt lại zoom / near / far theo cỡ mô hình),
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
  // Bản vẽ 2D (sheet/plan): Home = nhìn thẳng từ trên xuống, vừa khung (đúng góc mở file); mô hình 3D: hướng iso
  const flat = isFlat(c);
  const dir = flat ? new THREE.Vector3(0, 1, 0) : ISO.clone();
  // dời tâm, đổi khoảng cách / zoom và xoay tới hướng đích CÙNG LÚC trong một hoạt ảnh; xong thì đặt near/far theo cỡ mô hình
  const flatFrame = flat ? flatFit(size, center, c.size[0], c.size[1]) : null;
  c.snapView(dir, undefined, HOME_MS, {
    center: flatFrame ? flatFrame.center : center,
    radius: r * (flat ? 1.1 : 1.2),
    orthoHalf: flatFrame ? flatFrame.half : Math.max(0.5, r * 0.6),
    finish: () => {
      applyCameraRange(c, c.camera, r, !flat);   // bản vẽ: giữ khung vừa khít (chỉ đặt near/far)
      c.invalidate();
    },
  });
}
