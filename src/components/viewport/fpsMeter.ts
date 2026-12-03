const W = 72;
const H = 50;
/** số mẫu lịch sử (mỗi mẫu ~0.5 s -> ~15 s gần nhất) */
const SAMPLES = 30;
/** trần trục dọc của biểu đồ (FPS) */
const MAX_FPS = 60;

const colorOf = (fps: number) => (fps >= 50 ? '#10b981' : fps >= 30 ? '#f59e0b' : '#ef4444');

export interface FpsMeter {
  /** đẩy một giá trị FPS mới (engine gọi ~2 lần/giây) */
  push(fps: number): void;
  dispose(): void;
}

/**
 * Đồng hồ FPS góc dưới-phải khung nhìn, vẽ bằng canvas 2D (cùng phong cách với hệ trục XYZ: không hộp nền, chỉ nét màu):
 * số FPS lớn + nhãn, bên dưới là biểu đồ đường ~15 s gần nhất tô theo ngưỡng (xanh ≥ 50, vàng ≥ 30, đỏ).
 * Chỉ vẽ lại khi có mẫu mới nên không tốn khung hình.
 */
export function createFpsMeter(container: HTMLElement): FpsMeter {
  const canvas = document.createElement('canvas');
  canvas.className = 'viewer-fps-badge';
  canvas.title = 'Tốc độ khung hình (FPS)';
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  const history: number[] = [];

  const draw = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const last = history[history.length - 1];
    const color = last === undefined ? '#94a3b8' : colorOf(last);

    // Số FPS + nhãn, căn phải
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'right';
    ctx.font = '600 9px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('FPS', W - 2, 15);
    const labelW = ctx.measureText('FPS').width;
    ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = color;
    ctx.fillText(last === undefined ? '--' : String(last), W - 6 - labelW, 15);

    // Biểu đồ đường lịch sử
    const top = 20, bottom = H - 3, left = 2, right = W - 4;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, bottom + 0.5);
    ctx.lineTo(right, bottom + 0.5);
    ctx.stroke();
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
    },
    dispose() {
      canvas.remove();
    },
  };
}
