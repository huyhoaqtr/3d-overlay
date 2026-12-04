import * as THREE from 'three';
import { overlayTopLeft, resolveOverlayPosition, type OverlayPosition, type ResolvedOverlayPosition } from './overlayPosition';

/** ô vẽ hệ trục (px); vị trí mặc định: góc dưới-trái khung nhìn */
const SIZE = 156;
const MARGIN_LEFT = 16;
const MARGIN_BOTTOM = 10;
const DEFAULT_POSITION: ResolvedOverlayPosition = { corner: 'bottom-left', x: MARGIN_LEFT, y: MARGIN_BOTTOM };
const AXIS_LEN = 54;
const LABEL_DIST = 68;
const SHAFT_RADIUS = 1.6;
const HEAD_LEN = 11;
const HEAD_RADIUS = 5;
/** cỡ nhãn X / Y / Z (px) */
const LABEL_SIZE = 20;
/** trục chĩa ra sau (z < ngưỡng trong hệ camera) vẽ mờ đi */
const BACK_Z = -0.25;
const BACK_OPACITY = 0.55;

interface AxisDef {
  label: string;
  color: string;
  dir: THREE.Vector3;
}

// Hệ toạ độ BIM/file (Z lên -> Three.js +Y, file +Y -> Three.js -Z, file +X -> Three.js +X)
const AXES: AxisDef[] = [
  { label: 'X', color: '#ef4444', dir: new THREE.Vector3(1, 0, 0) },
  { label: 'Y', color: '#22c55e', dir: new THREE.Vector3(0, 0, -1) },
  { label: 'Z', color: '#3b82f6', dir: new THREE.Vector3(0, 1, 0) },
];

export interface AxisGizmo {
  syncToCamera(camera: THREE.Camera): void;
  /** vẽ chồng lên khung nhìn (gọi sau khi vẽ cảnh chính); `width`/`height` là kích thước khung nhìn (px CSS) */
  render(renderer: THREE.WebGLRenderer, width: number, height: number): void;
  setVisible(visible: boolean): void;
  /** đổi vị trí ô hệ trục 156×156 px (trường bỏ trống -> mặc định: góc dưới-trái, cách trái 16 px, cách dưới 10 px) */
  setPosition(pos?: OverlayPosition | null): void;
  readonly visible: boolean;
  dispose(): void;
}

function labelTexture(text: string, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.font = '700 44px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 32, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Hệ trục toạ độ XYZ ở góc dưới-trái khung nhìn, vẽ bằng WebGL cùng lớp với ViewCube (scene riêng, camera trực giao
 * 1 đơn vị = 1 px): thân trụ + đầu nón theo hướng trục, nhãn luôn quay về phía người xem; tự xoay theo camera.
 */
export function createAxisGizmo(): AxisGizmo {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-SIZE / 2, SIZE / 2, SIZE / 2, -SIZE / 2, -200, 200);
  const root = new THREE.Group();
  scene.add(root);
  const invQuat = new THREE.Quaternion();
  const tmp = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let visible = true;
  let pos = DEFAULT_POSITION;

  const shaftLen = AXIS_LEN - HEAD_LEN + 1;
  const shaftGeo = new THREE.CylinderGeometry(SHAFT_RADIUS, SHAFT_RADIUS, shaftLen, 12).translate(0, shaftLen / 2, 0);
  const headGeo = new THREE.ConeGeometry(HEAD_RADIUS, HEAD_LEN, 16).translate(0, AXIS_LEN - HEAD_LEN / 2, 0);

  const items = AXES.map(def => {
    const mat = new THREE.MeshBasicMaterial({ color: def.color, transparent: true });
    const axis = new THREE.Group();
    axis.quaternion.setFromUnitVectors(up, def.dir);
    axis.add(new THREE.Mesh(shaftGeo, mat), new THREE.Mesh(headGeo, mat));
    root.add(axis);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: labelTexture(def.label, def.color), transparent: true, depthTest: false, depthWrite: false,
    }));
    label.scale.setScalar(LABEL_SIZE);
    label.position.copy(def.dir).multiplyScalar(LABEL_DIST);
    label.renderOrder = 2;
    root.add(label);
    return { def, mat, label };
  });

  // chấm gốc toạ độ: luôn nằm trên cùng
  const origin = new THREE.Mesh(
    new THREE.CircleGeometry(3.8, 20),
    new THREE.MeshBasicMaterial({ color: '#64748b', depthTest: false, depthWrite: false }),
  );
  origin.renderOrder = 3;
  scene.add(origin);

  return {
    syncToCamera(cam: THREE.Camera) {
      invQuat.copy(cam.quaternion).invert();
      root.quaternion.copy(invQuat);
      for (const it of items) {
        tmp.copy(it.def.dir).applyQuaternion(invQuat);
        const o = tmp.z < BACK_Z ? BACK_OPACITY : 1;
        it.mat.opacity = o;
        it.label.material.opacity = o;
      }
    },
    render(renderer, width, height) {
      if (!visible) return;
      const [x, top] = overlayTopLeft(pos, width, height, SIZE, SIZE);
      const y = height - top - SIZE;
      renderer.setScissorTest(true);
      renderer.setViewport(x, y, SIZE, SIZE);
      renderer.setScissor(x, y, SIZE, SIZE);
      renderer.clearDepth();
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = autoClear;
      renderer.setScissorTest(false);
    },
    setVisible(v: boolean) {
      visible = v;
    },
    setPosition(p) {
      pos = resolveOverlayPosition(p, DEFAULT_POSITION);
    },
    get visible() {
      return visible;
    },
    dispose() {
      shaftGeo.dispose();
      headGeo.dispose();
      for (const it of items) {
        it.mat.dispose();
        it.label.material.map?.dispose();
        it.label.material.dispose();
      }
      origin.geometry.dispose();
      origin.material.dispose();
    },
  };
}
