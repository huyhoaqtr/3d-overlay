import * as THREE from 'three';
import { overlayTopLeft, resolveOverlayPosition, type OverlayPosition, type ResolvedOverlayPosition } from './overlayPosition';
import { CUBE_CONTROLS_MARGIN, CubeControls, type CubeControlHit, type CubeControlsTheme } from './viewCubeControls';

type ZoneKind = 'face' | 'edge' | 'corner';

interface FaceDef {
  dir: THREE.Vector3;
  label: string;
  rot: [number, number, number];
}

const FACES: FaceDef[] = [
  { dir: new THREE.Vector3(1, 0, 0), label: 'RIGHT', rot: [0, Math.PI / 2, 0] },
  { dir: new THREE.Vector3(-1, 0, 0), label: 'LEFT', rot: [0, -Math.PI / 2, 0] },
  { dir: new THREE.Vector3(0, 1, 0), label: 'TOP', rot: [-Math.PI / 2, 0, 0] },
  { dir: new THREE.Vector3(0, -1, 0), label: 'BOTTOM', rot: [Math.PI / 2, 0, 0] },
  { dir: new THREE.Vector3(0, 0, 1), label: 'FRONT', rot: [0, 0, 0] },
  { dir: new THREE.Vector3(0, 0, -1), label: 'BACK', rot: [0, Math.PI, 0] },
];

const COLORS = {
  border: '#cbd5e1',
  text: '#1e293b',
  faceHover: new THREE.Color(0xdbeafe),
  zoneHover: 0x0284c7,
};

export const CUBE_CONFIG = {
  marginRight: 12,
  marginTop: 12,
  size: 130,
};

/** vị trí mặc định của ô cube: góc trên-phải, cách mép phải / trên `marginRight` / `marginTop` */
const CUBE_DEFAULT_POSITION: ResolvedOverlayPosition = {
  corner: 'top-right', x: CUBE_CONFIG.marginRight, y: CUBE_CONFIG.marginTop,
};

const ZONE = 0.22;
/** vùng góc lớn hơn vùng cạnh (góc nhìn thẳng chỉ ~10px với 0.22 -> khó bấm, nhất là cảm ứng) */
const CORNER_ZONE = 0.32;
const ZONE_HOVER_OPACITY = 0.65;
const HIT_PROUD = 0.02;
const PATCH_WIDTH = 0.16;
/** ô tô sáng của góc (rộng hơn dải cạnh, khớp với vùng bấm góc) */
const CORNER_PATCH = 0.23;
const PATCH_THICKNESS = 0.005;
const BACKFACE_PICK_LIMIT = -0.1;
const ALIGNED_DOT = 0.996;
/** bán kính bắt góc / cạnh theo màn hình (px): vùng góc khi nhìn thẳng một mặt chỉ ~10px nên khó trúng */
export const CUBE_PICK_TOLERANCE = { mouse: 7, touch: 16 };

export interface CubePickable extends THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  userData: {
    kind: ZoneKind;
    dir: THREE.Vector3;
    label?: string;
    patches: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
    /** góc: điểm đỉnh; cạnh: hai đầu đoạn cạnh — dùng để bắt theo khoảng cách trên màn hình */
    anchor?: [THREE.Vector3, THREE.Vector3];
  };
}

interface Patch {
  size: THREE.Vector3;
  pos: THREE.Vector3;
}

export class CubeNavigator {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1.36, 1.36, 1.36, -1.36, 0.1, 10);

  private readonly group = new THREE.Group();
  private readonly faces: CubePickable[] = [];
  private readonly pickables: CubePickable[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly viewDir = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly cameraUp = new THREE.Vector3(0, 1, 0);
  private readonly cameraRight = new THREE.Vector3(1, 0, 0);
  private hovered: CubePickable | null = null;
  private width = window.innerWidth;
  private height = window.innerHeight;
  /** nút quanh cube (mũi tên sang mặt kề, xoay 90°) — vẽ cùng lớp WebGL */
  private readonly controls = new CubeControls(CUBE_CONFIG.size);
  /** vị trí ô cube trong khung nhìn (mặc định góc trên-phải) */
  private pos: ResolvedOverlayPosition = CUBE_DEFAULT_POSITION;

  constructor() {
    this.scene.add(this.group);
    this.buildCore();
    this.buildFaces();
    this.buildEdges();
    this.buildCorners();
    this.buildCompass();
  }

  setViewportSize(w: number, h: number) {
    this.width = w;
    this.height = h;
  }

  /** đổi vị trí ô cube (trường bỏ trống / `undefined` -> mặc định: góc trên-phải, cách 12 px) */
  setPosition(pos?: OverlayPosition | null) {
    this.pos = resolveOverlayPosition(pos, CUBE_DEFAULT_POSITION);
  }

  /** góc trên-trái ô cube (px CSS, gốc trên-trái khung nhìn) */
  private origin(): [number, number] {
    return overlayTopLeft(this.pos, this.width, this.height, CUBE_CONFIG.size, CUBE_CONFIG.size);
  }

  private buildCore() {
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xedf2f7 });
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.98, 0.98), coreMat);
    this.group.add(core);
  }

  private makeFaceTexture(label: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#dce2ea';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, 250, 250);
    ctx.fillStyle = '#1e293b';
    // chữ to hơn (trước 42px); nhãn dài như BOTTOM thì thu nhỏ cho vừa mặt, chừa viền
    const font = (px: number) => `700 ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.font = font(50);
    const w = ctx.measureText(label).width;
    if (w > 220) ctx.font = font(Math.floor((58 * 220) / w));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 130);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private makeCompassTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;

    // Outer subtle disc tint
    ctx.beginPath();
    ctx.arc(256, 256, 246, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(241, 245, 249, 0.4)';
    ctx.fill();

    // Shaded compass ring band (donut)
    ctx.beginPath();
    ctx.arc(256, 256, 246, 0, Math.PI * 2, false);
    ctx.arc(256, 256, 160, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.fill();

    // Crisp inner & outer ring borders
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(256, 256, 246, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(256, 256, 160, 0, Math.PI * 2);
    ctx.stroke();

    // Bold cardinal direction letters (N, S, W, E)
    ctx.fillStyle = '#334155';
    ctx.font = '700 48px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillText('N', 256, 256 - 203);
    ctx.fillText('S', 256, 256 + 203);
    ctx.fillText('E', 256 + 203, 256);
    ctx.fillText('W', 256 - 203, 256);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildCompass() {
    const mat = new THREE.MeshBasicMaterial({
      map: this.makeCompassTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -0.501;
    this.group.add(mesh);
  }

  private buildFaces() {
    for (const f of FACES) {
      const mat = new THREE.MeshBasicMaterial({ map: this.makeFaceTexture(f.label) });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat) as unknown as CubePickable;
      mesh.position.copy(f.dir).multiplyScalar(0.5);
      mesh.rotation.set(...f.rot);
      mesh.userData = { kind: 'face', dir: f.dir.clone(), label: f.label, patches: [] };
      this.group.add(mesh);
      this.faces.push(mesh);
      this.pickables.push(mesh);
    }
  }

  private addZone(kind: 'edge' | 'corner', dir: THREE.Vector3, hitSize: THREE.Vector3, patches: Patch[], anchor: [THREE.Vector3, THREE.Vector3]) {
    const zone = kind === 'corner' ? CORNER_ZONE : ZONE;
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(hitSize.x, hitSize.y, hitSize.z),
      new THREE.MeshBasicMaterial({ visible: false })
    ) as unknown as CubePickable;
    hit.position.copy(dir).multiplyScalar(0.5 - zone / 2 + HIT_PROUD);
    hit.userData = { kind, dir: dir.clone().normalize(), patches: [], anchor };

    for (const p of patches) {
      const mat = new THREE.MeshBasicMaterial({
        color: COLORS.zoneHover,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.size.x, p.size.y, p.size.z), mat);
      mesh.position.copy(p.pos);
      this.group.add(mesh);
      hit.userData.patches.push(mesh);
    }
    this.group.add(hit);
    this.pickables.push(hit);
  }

  private patch(n: number, sn: number, centre: THREE.Vector3, span: THREE.Vector3): Patch {
    const size = span.clone().setComponent(n, PATCH_THICKNESS);
    const pos = centre.clone().setComponent(n, sn * (0.5 + PATCH_THICKNESS / 2));
    return { size, pos };
  }

  private buildEdges() {
    for (let axis = 0; axis < 3; axis++) {
      const a = (axis + 1) % 3;
      const b = (axis + 2) % 3;
      for (const sa of [-1, 1]) {
        for (const sb of [-1, 1]) {
          const dir = new THREE.Vector3().setComponent(a, sa).setComponent(b, sb);
          const hitSize = new THREE.Vector3()
            .setComponent(axis, 1 - 2 * CORNER_ZONE)   // cạnh dừng ở mép vùng góc, không chồng lên góc
            .setComponent(a, ZONE)
            .setComponent(b, ZONE);
          const stripA = new THREE.Vector3().setComponent(axis, 1 - 2 * CORNER_PATCH).setComponent(b, PATCH_WIDTH);
          const stripB = new THREE.Vector3().setComponent(axis, 1 - 2 * CORNER_PATCH).setComponent(a, PATCH_WIDTH);
          const onA = this.patch(a, sa, new THREE.Vector3().setComponent(b, sb * (0.5 - PATCH_WIDTH / 2)), stripA);
          const onB = this.patch(b, sb, new THREE.Vector3().setComponent(a, sa * (0.5 - PATCH_WIDTH / 2)), stripB);
          const end = (s: number) => new THREE.Vector3().setComponent(a, sa * 0.5).setComponent(b, sb * 0.5).setComponent(axis, s * 0.5);
          this.addZone('edge', dir, hitSize, [onA, onB], [end(-1), end(1)]);
        }
      }
    }
  }

  private buildCorners() {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const signs = [sx, sy, sz];
          const dir = new THREE.Vector3(sx, sy, sz);
          const patches: Patch[] = [];
          for (let n = 0; n < 3; n++) {
            const centre = new THREE.Vector3(
              signs[0] * (0.5 - CORNER_PATCH / 2),
              signs[1] * (0.5 - CORNER_PATCH / 2),
              signs[2] * (0.5 - CORNER_PATCH / 2)
            );
            patches.push(this.patch(n, signs[n], centre, new THREE.Vector3(CORNER_PATCH, CORNER_PATCH, CORNER_PATCH)));
          }
          const tip = dir.clone().multiplyScalar(0.5);
          this.addZone('corner', dir, new THREE.Vector3(CORNER_ZONE, CORNER_ZONE, CORNER_ZONE), patches, [tip, tip]);
        }
      }
    }
  }

  /** false: ẩn cube (không vẽ, không bắt chuột) — dùng ở chế độ 1st Person */
  visible = true;

  private ndcFromClient(clientX: number, clientY: number): THREE.Vector2 | null {
    if (!this.visible) return null;
    const [originX, originY] = this.origin();
    const lx = clientX - originX;
    const ly = clientY - originY;
    if (lx < 0 || lx > CUBE_CONFIG.size || ly < 0 || ly > CUBE_CONFIG.size) return null;
    return new THREE.Vector2((lx / CUBE_CONFIG.size) * 2 - 1, -((ly / CUBE_CONFIG.size) * 2 - 1));
  }

  /** toạ độ px trong ô cube (gốc góc trên-trái) */
  private local(clientX: number, clientY: number): [number, number] {
    const [ox, oy] = this.origin();
    return [clientX - ox, clientY - oy];
  }

  isOver(clientX: number, clientY: number): boolean {
    return this.ndcFromClient(clientX, clientY) !== null || this.pickControl(clientX, clientY) !== null;
  }

  /** nút quanh cube tại vị trí con trỏ (null nếu không trúng / nút đang ẩn) */
  pickControl(clientX: number, clientY: number): CubeControlHit | null {
    if (!this.visible) return null;
    const [lx, ly] = this.local(clientX, clientY);
    const m = CUBE_CONTROLS_MARGIN;
    if (lx < -m || lx > CUBE_CONFIG.size + m || ly < -m || ly > CUBE_CONFIG.size + m) return null;
    return this.controls.pick(lx, ly);
  }

  /** rê chuột lên nút quanh cube; true nếu cần vẽ lại */
  setControlHover(hit: CubeControlHit | null): boolean {
    return this.controls.setHover(hit);
  }

  /** bật / tắt nút quanh cube */
  set controlsEnabled(on: boolean) {
    this.controls.enabled = on;
    this.controls.update(on && this.alignedFace !== null);
  }

  get controlsEnabled(): boolean {
    return this.controls.enabled;
  }

  setControlsTheme(theme: CubeControlsTheme) {
    this.controls.setTheme(theme);
  }

  /**
   * Vùng cube dưới con trỏ. `tolerancePx` > 0: con trỏ cách góc / cạnh (đang quay ra phía người nhìn) trong khoảng này
   * thì chọn góc / cạnh đó dù tia không trúng hộp bắt của nó — vùng góc / cạnh rất mỏng trên màn hình, nhất là khi nhìn
   * thẳng một mặt và khi dùng cảm ứng. Góc: nới cả trong lẫn ngoài cube. Cạnh: chỉ nới ra ngoài viền cube (con trỏ không
   * trúng gì) — nới vào trong thì mặt bị các dải cạnh ăn mất, nhất là với bán kính cảm ứng.
   */
  pick(clientX: number, clientY: number, tolerancePx = 0): CubePickable | null {
    const ndc = this.ndcFromClient(clientX, clientY);
    if (!ndc) return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    let rayHit: CubePickable | null = null;
    for (const hit of hits) {
      const obj = hit.object as CubePickable;
      if (obj.userData.dir.dot(this.viewDir) > BACKFACE_PICK_LIMIT) { rayHit = obj; break; }
    }
    if (tolerancePx <= 0 || (rayHit && rayHit.userData.kind === 'corner')) return rayHit;

    // khoảng cách (px trong ô cube) từ con trỏ tới góc / đoạn cạnh đã chiếu lên màn hình
    const px = ((ndc.x + 1) / 2) * CUBE_CONFIG.size;
    const py = ((1 - ndc.y) / 2) * CUBE_CONFIG.size;
    const toPx = (v: THREE.Vector3) => {
      const p = this.tmp.copy(v).project(this.camera);
      return [((p.x + 1) / 2) * CUBE_CONFIG.size, ((1 - p.y) / 2) * CUBE_CONFIG.size];
    };
    const distTo = (obj: CubePickable) => {
      const [a, b] = obj.userData.anchor!;
      const [ax, ay] = toPx(a);
      const [bx, by] = toPx(b);
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    };
    for (const kind of ['corner', 'edge'] as const) {
      if (rayHit && rayHit.userData.kind === kind) return rayHit;
      if (kind === 'edge' && rayHit) break;
      let best: CubePickable | null = null;
      let bestD = tolerancePx;
      for (const obj of this.pickables) {
        if (obj.userData.kind !== kind || obj.userData.dir.dot(this.viewDir) <= BACKFACE_PICK_LIMIT) continue;
        const d = distTo(obj);
        if (d < bestD) { bestD = d; best = obj; }
      }
      if (best) return best;
    }
    return rayHit;
  }

  setHover(obj: CubePickable | null) {
    if (obj === null) this.controls.setHover(null);
    if (obj === this.hovered) return;
    this.hovered = obj;
    for (const mesh of this.pickables) {
      for (const patch of mesh.userData.patches) patch.material.opacity = mesh === obj ? ZONE_HOVER_OPACITY : 0;
    }
  }

  get isHovering(): boolean {
    return this.hovered !== null || this.controls.isHovering;
  }

  get alignedFace(): string | null {
    let matchedFace: string | null = null;
    for (const f of this.faces) {
      if (f.userData.dir.dot(this.viewDir) > ALIGNED_DOT) {
        matchedFace = f.userData.label ?? 'aligned';
        break;
      }
    }
    if (!matchedFace) return null;

    // Khi xoay lệch trục màn hình (yaw / roll off-angle), ẩn 4 mũi tên tam giác và roll arrows
    const maxUp = Math.max(
      Math.abs(this.cameraUp.x),
      Math.abs(this.cameraUp.y),
      Math.abs(this.cameraUp.z),
    );
    const maxRight = Math.max(
      Math.abs(this.cameraRight.x),
      Math.abs(this.cameraRight.y),
      Math.abs(this.cameraRight.z),
    );
    if (maxUp < ALIGNED_DOT || maxRight < ALIGNED_DOT) {
      return null;
    }

    return matchedFace;
  }

  syncToCamera(mainCamera: THREE.Camera) {
    mainCamera.getWorldDirection(this.viewDir);
    this.viewDir.negate();
    this.camera.position.copy(this.viewDir).multiplyScalar(3);
    this.camera.up.copy(mainCamera.up);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();

    this.cameraUp.setFromMatrixColumn(mainCamera.matrixWorld, 1).normalize();
    this.cameraRight.setFromMatrixColumn(mainCamera.matrixWorld, 0).normalize();

    for (const f of this.faces) {
      const facing = Math.max(0, f.userData.dir.dot(this.viewDir));
      const shade = 0.78 + facing * 0.22;
      f.material.color.setRGB(shade, shade, shade);
      if (f === this.hovered) f.material.color.multiply(COLORS.faceHover);
    }
    this.controls.update(this.alignedFace !== null);
  }

  dispose() {
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    });
    this.controls.dispose();
  }

  render(renderer: THREE.WebGLRenderer) {
    if (!this.visible) return;
    const [vpX, top] = this.origin();
    const vpY = this.height - top - CUBE_CONFIG.size;
    renderer.setScissorTest(true);
    renderer.setViewport(vpX, vpY, CUBE_CONFIG.size, CUBE_CONFIG.size);
    renderer.setScissor(vpX, vpY, CUBE_CONFIG.size, CUBE_CONFIG.size);
    renderer.clearDepth();
    const autoClearColor = renderer.autoClearColor;
    renderer.autoClearColor = false;
    renderer.render(this.scene, this.camera);
    this.controls.render(renderer, vpX, vpY);
    renderer.autoClearColor = autoClearColor;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.width, this.height);
  }
}
