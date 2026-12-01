import type { ViewerContext } from './types';

/** Hệ số bung tối đa ứng với slider = 1: mỗi đối tượng cách tâm mô hình gấp (1 + MAX) lần khoảng cách ban đầu. */
const MAX_FACTOR = 2;
const CAPS_DEBOUNCE_MS = 150;

export interface ExplodeTool {
  /** đặt mức bung 0..1 (gộp theo khung hình, nên kéo slider liên tục vẫn mượt) */
  set(value: number): void;
  get(): number;
  dispose(): void;
}

/**
 * Bung mô hình ("explode"): kéo slider thì từng đối tượng dịch ra xa tâm mô hình theo mức (xem `SceneModel.setExplode`).
 * Áp cho mọi layer là mô hình 3D (bản vẽ sheet/plan bỏ qua). Sau mỗi lần áp: vẽ lại viền chọn / màu tô cho khớp vị trí mới,
 * còn nắp mặt cắt (đắt) chỉ cập nhật khi ngừng kéo. Thiết bị ít RAM (geometry nén Int16) không hỗ trợ.
 */
export function createExplode(c: ViewerContext): ExplodeTool {
  let target = 0;
  let raf = 0;
  let capsTimer: number | null = null;

  const apply = () => {
    raf = 0;
    for (const l of c.layers.values()) {
      if (l.data.sheet || l.data.plan) continue;
      const before = l.model.explodeFactor;
      if (!l.model.setExplode(target * MAX_FACTOR) || before === l.model.explodeFactor) continue;
      l.selection.refreshGeometry();
    }
    c.invalidate();
    if (c.renderer.clippingPlanes.length) {
      if (capsTimer != null) clearTimeout(capsTimer);
      capsTimer = window.setTimeout(() => { capsTimer = null; c.updateSectionCaps(); c.invalidate(); }, CAPS_DEBOUNCE_MS);
    }
  };

  return {
    set(value) {
      target = Math.min(1, Math.max(0, value));
      if (!raf) raf = requestAnimationFrame(apply);
    },
    get: () => target,
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      if (capsTimer != null) clearTimeout(capsTimer);
    },
  };
}
