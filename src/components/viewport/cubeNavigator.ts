import * as THREE from 'three';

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

const ZONE = 0.22;
const ZONE_HOVER_OPACITY = 0.65;
const HIT_PROUD = 0.02;
const PATCH_WIDTH = 0.16;
const PATCH_THICKNESS = 0.005;
const BACKFACE_PICK_LIMIT = -0.1;
const ALIGNED_DOT = 0.996;

export interface CubePickable extends THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  userData: {
    kind: ZoneKind;
    dir: THREE.Vector3;
    label?: string;
    patches: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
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
  private readonly cameraUp = new THREE.Vector3(0, 1, 0);
  private readonly cameraRight = new THREE.Vector3(1, 0, 0);
  private hovered: CubePickable | null = null;
  private width = window.innerWidth;
  private height = window.innerHeight;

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
    ctx.font = '700 42px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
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

  private addZone(kind: 'edge' | 'corner', dir: THREE.Vector3, hitSize: THREE.Vector3, patches: Patch[]) {
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(hitSize.x, hitSize.y, hitSize.z),
      new THREE.MeshBasicMaterial({ visible: false })
    ) as unknown as CubePickable;
    hit.position.copy(dir).multiplyScalar(0.5 - ZONE / 2 + HIT_PROUD);
    hit.userData = { kind, dir: dir.clone().normalize(), patches: [] };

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
            .setComponent(axis, 1 - ZONE)
            .setComponent(a, ZONE)
            .setComponent(b, ZONE);
          const stripA = new THREE.Vector3().setComponent(axis, 1 - 2 * PATCH_WIDTH).setComponent(b, PATCH_WIDTH);
          const stripB = new THREE.Vector3().setComponent(axis, 1 - 2 * PATCH_WIDTH).setComponent(a, PATCH_WIDTH);
          const onA = this.patch(a, sa, new THREE.Vector3().setComponent(b, sb * (0.5 - PATCH_WIDTH / 2)), stripA);
          const onB = this.patch(b, sb, new THREE.Vector3().setComponent(a, sa * (0.5 - PATCH_WIDTH / 2)), stripB);
          this.addZone('edge', dir, hitSize, [onA, onB]);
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
              signs[0] * (0.5 - PATCH_WIDTH / 2),
              signs[1] * (0.5 - PATCH_WIDTH / 2),
              signs[2] * (0.5 - PATCH_WIDTH / 2)
            );
            patches.push(this.patch(n, signs[n], centre, new THREE.Vector3(PATCH_WIDTH, PATCH_WIDTH, PATCH_WIDTH)));
          }
          this.addZone('corner', dir, new THREE.Vector3(ZONE, ZONE, ZONE), patches);
        }
      }
    }
  }

  /** false: ẩn cube (không vẽ, không bắt chuột) — dùng ở chế độ 1st Person */
  visible = true;

  private ndcFromClient(clientX: number, clientY: number): THREE.Vector2 | null {
    if (!this.visible) return null;
    const originX = this.width - CUBE_CONFIG.marginRight - CUBE_CONFIG.size;
    const originY = CUBE_CONFIG.marginTop;
    const lx = clientX - originX;
    const ly = clientY - originY;
    if (lx < 0 || lx > CUBE_CONFIG.size || ly < 0 || ly > CUBE_CONFIG.size) return null;
    return new THREE.Vector2((lx / CUBE_CONFIG.size) * 2 - 1, -((ly / CUBE_CONFIG.size) * 2 - 1));
  }

  isOver(clientX: number, clientY: number): boolean {
    return this.ndcFromClient(clientX, clientY) !== null;
  }

  pick(clientX: number, clientY: number): CubePickable | null {
    const ndc = this.ndcFromClient(clientX, clientY);
    if (!ndc) return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    for (const hit of hits) {
      const obj = hit.object as CubePickable;
      if (obj.userData.dir.dot(this.viewDir) > BACKFACE_PICK_LIMIT) return obj;
    }
    return null;
  }

  setHover(obj: CubePickable | null) {
    if (obj === this.hovered) return;
    this.hovered = obj;
    for (const mesh of this.pickables) {
      for (const patch of mesh.userData.patches) patch.material.opacity = mesh === obj ? ZONE_HOVER_OPACITY : 0;
    }
  }

  get isHovering(): boolean {
    return this.hovered !== null;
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
  }

  dispose() {
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    });
  }

  render(renderer: THREE.WebGLRenderer) {
    if (!this.visible) return;
    const vpX = this.width - CUBE_CONFIG.marginRight - CUBE_CONFIG.size;
    const vpY = this.height - CUBE_CONFIG.marginTop - CUBE_CONFIG.size;
    renderer.setScissorTest(true);
    renderer.setViewport(vpX, vpY, CUBE_CONFIG.size, CUBE_CONFIG.size);
    renderer.setScissor(vpX, vpY, CUBE_CONFIG.size, CUBE_CONFIG.size);
    renderer.clearDepth();
    const autoClearColor = renderer.autoClearColor;
    renderer.autoClearColor = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClearColor = autoClearColor;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.width, this.height);
  }
}
