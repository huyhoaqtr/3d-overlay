import * as THREE from 'three';

/** Nút quanh ViewCube (kiểu Autodesk), vẽ bằng WebGL cùng lớp với cube: 4 mũi tam giác sang mặt kề và 2 mũi tên cong
 *  xoay 90°. Chỉ hiện khi đang nhìn thẳng một mặt. Toạ độ tính bằng px trong ô cube (gốc góc trên-trái, y hướng xuống),
 *  vẽ bằng camera trực giao 1 đơn vị = 1 px nên nét giữ đúng kích thước như bản SVG trước đây. */

export type StepDir = 'up' | 'down' | 'left' | 'right';
export type RollDir = 'ccw' | 'cw';
export type CubeControlHit = { kind: 'step'; dir: StepDir } | { kind: 'roll'; dir: RollDir };

export interface CubeControlsTheme {
  /** màu mũi tam giác lúc thường */
  arrow: string;
  /** độ đậm mũi tam giác lúc thường (0..1) */
  arrowOpacity: number;
  /** màu nền mũi tên cong */
  controlBg: string;
  /** màu viền mũi tên cong */
  controlBorder: string;
  /** độ đậm viền (0..1) */
  controlBorderOpacity: number;
  /** màu khi rê chuột */
  accent: string;
}

export const CUBE_CONTROLS_THEMES: Record<'light' | 'dark', CubeControlsTheme> = {
  // nền sáng: mũi tên đậm, mũi tên cong tô xám (nền trắng + viền nhạt cũ gần như lẫn vào nền)
  light: { arrow: '#c4c6c8', arrowOpacity: 1, controlBg: '#e4e6e9', controlBorder: '#9ea9b8', controlBorderOpacity: 1, accent: '#00b0f0' },
  // nền tối: nút sáng hơn nền khung nhìn và vòng la bàn (bản trước dùng màu nền panel tối nên gần như lẫn vào nền)
  dark: { arrow: '#e2e8f0', arrowOpacity: 0.9, controlBg: '#64748b', controlBorder: '#e2e8f0', controlBorderOpacity: 0.85, accent: '#38bdf8' },
};

const ARROW_HOVER_SCALE = 1.25;
/** phần mũi tên cong nhô ra ngoài ô cube (px) — vùng vẽ nới rộng thêm chừng này mỗi phía */
export const CUBE_CONTROLS_MARGIN = 6;

/** toạ độ (px trong ô 130×130) của điểm cách tâm `r`, góc `deg` tính từ 12h theo chiều kim đồng hồ */
const pt = (r: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [65 + r * Math.sin(a), 65 - r * Math.cos(a)];
};

/** đường viền mũi tên cong dạng dải: từ góc `from` tới `head`, đầu nhọn tại `tip` (cùng hình với bản SVG cũ) */
function rollArcPoints(from: number, head: number, tip: number): [number, number][] {
  const R0 = 62, R1 = 66.5, H0 = 59.25, H1 = 69.25, RM = 64.25;
  const N = 16;
  const arc = (r: number, a0: number, a1: number) =>
    Array.from({ length: N + 1 }, (_, i) => pt(r, a0 + ((a1 - a0) * i) / N));
  const out = tip > from
    ? [...arc(R0, from, head), pt(H0, head), pt(RM, tip), pt(H1, head), ...arc(R1, head, from)]
    : [...arc(R1, from, head), pt(H1, head), pt(RM, tip), pt(H0, head), ...arc(R0, head, from)];
  return out;
}

interface ArrowDef {
  dir: StepDir;
  /** 3 đỉnh tam giác (px) */
  tri: [number, number][];
  /** vùng bấm (x, y, w, h) — bằng khung nút cũ (svg + padding 5px) */
  hit: [number, number, number, number];
}

const ARROWS: ArrowDef[] = [
  { dir: 'up', tri: [[65, 29], [71, 37], [59, 37]], hit: [52, 22, 26, 22] },
  { dir: 'down', tri: [[65, 101], [59, 93], [71, 93]], hit: [52, 86, 26, 22] },
  { dir: 'left', tri: [[29, 65], [37, 59], [37, 71]], hit: [22, 52, 22, 26] },
  { dir: 'right', tri: [[101, 65], [93, 71], [93, 59]], hit: [86, 52, 22, 26] },
];

const ROLLS: { dir: RollDir; arc: [number, number, number] }[] = [
  { dir: 'ccw', arc: [42, 23, 13] },
  { dir: 'cw', arc: [48, 67, 77] },
];

interface ArrowMesh { def: ArrowDef; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> }
interface RollMesh {
  dir: RollDir;
  /** khoảng góc (độ, từ 12h theo chiều kim đồng hồ) của mũi tên */
  range: [number, number];
  fill: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  line: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
}

export class CubeControls {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  /** bật / tắt toàn bộ nút (tuỳ chọn của khung nhìn) */
  enabled = true;

  private readonly arrows: ArrowMesh[] = [];
  private readonly rolls: RollMesh[] = [];
  private shown = false;
  private hovered: CubeControlHit | null = null;
  private theme = CUBE_CONTROLS_THEMES.light;

  constructor(private readonly size: number) {
    const m = CUBE_CONTROLS_MARGIN;
    // 1 đơn vị = 1 px; điểm (x, y) của ô cube nằm ở (x, -y)
    this.camera = new THREE.OrthographicCamera(-m, size + m, m, -(size + m), -1, 1);

    for (const def of ARROWS) {
      // nét viền 1.5px (bo tròn) của SVG cũ làm tam giác to thêm ~0.75px mỗi cạnh -> nở tam giác quanh trọng tâm
      const cx = (def.tri[0][0] + def.tri[1][0] + def.tri[2][0]) / 3;
      const cy = (def.tri[0][1] + def.tri[1][1] + def.tri[2][1]) / 3;
      const grow = 1.21;
      const pos = def.tri.flatMap(([x, y]) => [(x - cx) * grow, -(y - cy) * grow, 0]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const mat = new THREE.MeshBasicMaterial({
        transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx, -cy, 0);
      this.scene.add(mesh);
      this.arrows.push({ def, mesh });
    }

    for (const { dir, arc: [from, head, tip] } of ROLLS) {
      const pts = rollArcPoints(from, head, tip).map(([x, y]) => new THREE.Vector2(x, -y));
      const fill = new THREE.Mesh(
        new THREE.ShapeGeometry(new THREE.Shape(pts)),
        new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
      );
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(p.x, p.y, 0))),
        new THREE.LineBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }),
      );
      line.renderOrder = 1;
      this.scene.add(fill, line);
      this.rolls.push({ dir, range: [Math.min(from, tip), Math.max(from, tip)], fill, line });
    }
    this.applyStyle();
    this.scene.visible = false;
  }

  setTheme(theme: CubeControlsTheme) {
    this.theme = theme;
    this.applyStyle();
  }

  /** cập nhật hiện / ẩn theo trạng thái căn mặt (gọi mỗi lần vẽ ViewCube) */
  update(aligned: boolean) {
    const shown = this.enabled && aligned;
    if (shown === this.shown) return;
    this.shown = shown;
    this.scene.visible = shown;
    if (!shown) this.setHover(null);
  }

  get visible(): boolean {
    return this.shown;
  }

  /** nút tại (lx, ly) px trong ô cube (có thể lệch ra ngoài ô tối đa CUBE_CONTROLS_MARGIN) */
  pick(lx: number, ly: number): CubeControlHit | null {
    if (!this.shown) return null;
    for (const { def } of this.arrows) {
      const [x, y, w, h] = def.hit;
      if (lx >= x && lx <= x + w && ly >= y && ly <= y + h) return { kind: 'step', dir: def.dir };
    }
    // mũi tên cong: dải bán kính quanh cung + nới 9px (vùng bấm rộng như nét 18px của bản SVG)
    const dx = lx - 65, dy = ly - 65;
    const r = Math.hypot(dx, dy);
    if (r >= 53 && r <= 78) {
      const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      for (const roll of this.rolls) {
        if (deg >= roll.range[0] - 3 && deg <= roll.range[1] + 3) return { kind: 'roll', dir: roll.dir };
      }
    }
    return null;
  }

  /** đổi trạng thái rê chuột; true nếu có thay đổi (cần vẽ lại) */
  setHover(hit: CubeControlHit | null): boolean {
    const same = hit === this.hovered || (!!hit && !!this.hovered && hit.kind === this.hovered.kind && hit.dir === this.hovered.dir);
    if (same) return false;
    this.hovered = hit;
    this.applyStyle();
    return true;
  }

  get isHovering(): boolean {
    return this.hovered !== null;
  }

  private applyStyle() {
    const t = this.theme;
    for (const { def, mesh } of this.arrows) {
      const hot = this.hovered?.kind === 'step' && this.hovered.dir === def.dir;
      mesh.material.color.set(hot ? t.accent : t.arrow);
      mesh.material.opacity = hot ? 1 : t.arrowOpacity;
      mesh.scale.setScalar(hot ? ARROW_HOVER_SCALE : 1);
    }
    for (const roll of this.rolls) {
      const hot = this.hovered?.kind === 'roll' && this.hovered.dir === roll.dir;
      roll.fill.material.color.set(hot ? t.accent : t.controlBg);
      roll.line.material.color.set(hot ? t.accent : t.controlBorder);
      roll.line.material.opacity = hot ? 1 : t.controlBorderOpacity;
    }
  }

  /** vẽ chồng lên ô cube; (vpX, vpY) là góc dưới-trái ô cube theo quy ước viewport của WebGL */
  render(renderer: THREE.WebGLRenderer, vpX: number, vpY: number) {
    if (!this.shown) return;
    const m = CUBE_CONTROLS_MARGIN;
    const s = this.size + 2 * m;
    renderer.setViewport(vpX - m, vpY - m, s, s);
    renderer.setScissor(vpX - m, vpY - m, s, s);
    renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse(obj => {
      const o = obj as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}
