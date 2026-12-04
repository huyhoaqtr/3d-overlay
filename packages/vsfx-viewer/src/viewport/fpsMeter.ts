import * as THREE from 'three';
import { overlayTopLeft, resolveOverlayPosition, type OverlayPosition } from './overlayPosition';

const W = 72;
const H = 40;
/** vị trí mặc định: góc dưới-phải khung nhìn (px CSS); khung hẹp (≤ 768 px) sát mép phải hơn */
const MARGIN_RIGHT = 28;
const MARGIN_RIGHT_NARROW = 18;
const MARGIN_BOTTOM = 60;
/** độ phân giải của texture (lần kích thước hiển thị) */
const TEX_SCALE = 2;
/** số mẫu lịch sử (mỗi mẫu ~0.5 s -> ~15 s gần nhất) */
const SAMPLES = 30;
/** trần trục dọc của biểu đồ (FPS) */
const MAX_FPS = 60;

const colorOf = (fps: number) => (fps >= 50 ? '#10b981' : fps >= 30 ? '#f59e0b' : '#ef4444');

export interface FpsMeter {
  /** đẩy một giá trị FPS mới (engine gọi ~2 lần/giây); true nếu số hiển thị đổi đáng kể (đáng vẽ lại khi đang rảnh) */
  push(fps: number): boolean;
  /** vẽ chồng lên khung nhìn (gọi sau khi vẽ cảnh chính); `width`/`height` là kích thước khung nhìn (px CSS) */
  render(renderer: THREE.WebGLRenderer, width: number, height: number): void;
  setVisible(visible: boolean): void;
  /** đổi vị trí (trường bỏ trống -> mặc định: góc dưới-phải, cách phải 28 px (18 px khi khung ≤ 768 px), cách dưới 60 px) */
  setPosition(pos?: OverlayPosition | null): void;
  readonly visible: boolean;
  dispose(): void;
}

/**
 * Đồng hồ FPS góc dưới-phải khung nhìn (không hộp nền, chỉ nét màu): số FPS lớn + nhãn, bên dưới là biểu đồ đường ~15 s
 * gần nhất tô theo ngưỡng (xanh ≥ 50, vàng ≥ 30, đỏ). Vẽ bằng canvas 2D ngoài màn hình rồi đưa lên WebGL làm texture,
 * hiện cùng lớp với ViewCube (không thêm phần tử DOM). Texture chỉ cập nhật khi có mẫu mới.
 */
export function createFpsMeter(): FpsMeter {
  const canvas = document.createElement('canvas');
  canvas.width = W * TEX_SCALE;
  canvas.height = H * TEX_SCALE;
  const ctx = canvas.getContext('2d')!;
  const history: number[] = [];
  let visible = true;
  let pos: OverlayPosition | null = null;
  let shownFps: number | undefined;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, W, H, 0, -1, 1);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H).translate(W / 2, H / 2, 0),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
  );
  scene.add(plane);

  const draw = () => {
    ctx.setTransform(TEX_SCALE, 0, 0, TEX_SCALE, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const last = history[history.length - 1];
    const color = last === undefined ? '#94a3b8' : colorOf(last);

    // Số FPS + nhãn, căn phải
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'right';
    ctx.font = '600 9px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('FPS', W - 2, 14);
    const labelW = ctx.measureText('FPS').width;
    ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = color;
    ctx.fillText(last === undefined ? '--' : String(last), W - 6 - labelW, 14);

    // Biểu đồ đường lịch sử
    const top = 18, bottom = H - 3, left = 2, right = W - 4;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, bottom + 0.5);
    ctx.lineTo(right, bottom + 0.5);
    ctx.stroke();
    texture.needsUpdate = true;
    if (history.length < 2) return;

    const step = (right - left) / (SAMPLES - 1);
    const x0 = right - (history.length - 1) * step;
    const yOf = (v: number) => bottom - (Math.min(v, MAX_FPS) / MAX_FPS) * (bottom - top);
    const trace = () => {
      ctx.beginPath();
      history.forEach((v, i) => (i ? ctx.lineTo(x0 + i * step, yOf(v)) : ctx.moveTo(x0, yOf(v))));
    };

    // vùng tô mờ dưới đường
    trace();
    ctx.lineTo(right, bottom);
    ctx.lineTo(x0, bottom);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, `${color}55`);
    grad.addColorStop(1, `${color}00`);
    ctx.fillStyle = grad;
    ctx.fill();

    trace();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(right, yOf(last), 2.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  draw();

  return {
    push(fps: number) {
      history.push(fps);
      if (history.length > SAMPLES) history.shift();
      draw();
      const changed = shownFps === undefined || Math.abs(fps - shownFps) >= 2;
      if (changed) shownFps = fps;
      return changed;
    },
    render(renderer, width, height) {
      if (!visible) return;
      const p = resolveOverlayPosition(pos, {
        corner: 'bottom-right', x: width <= 768 ? MARGIN_RIGHT_NARROW : MARGIN_RIGHT, y: MARGIN_BOTTOM,
      });
      const [x, top] = overlayTopLeft(p, width, height, W, H);
      const y = height - top - H;
      if (x < 0 || y < 0 || x + W > width || y + H > height) return;   // không đủ chỗ: bỏ qua
      renderer.setScissorTest(true);
      renderer.setViewport(x, y, W, H);
      renderer.setScissor(x, y, W, H);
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
      pos = p ?? null;
    },
    get visible() {
      return visible;
    },
    dispose() {
      plane.geometry.dispose();
      plane.material.dispose();
      texture.dispose();
    },
  };
}
