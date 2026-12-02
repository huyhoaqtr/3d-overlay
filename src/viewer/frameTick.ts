import * as THREE from 'three';
import { tickViewAnimations } from './viewAnimations';
import type { ViewerCallbacks, ViewerContext } from './types';

/** Huy hiệu FPS (chấm màu + số) do React render; engine chỉ cập nhật nội dung. */
export interface FpsBadge {
  text: HTMLElement | null;
  dot: HTMLElement | null;
}

/**
 * Một bước của vòng lặp vẽ (render-on-demand), được `useFrame` của React Three Fiber gọi mỗi khung: cập nhật FPS, mô phỏng
 * 1st Person, hoạt ảnh góc nhìn / damping của OrbitControls; chỉ dựng lại cảnh khi `state.dirty`. Sau khi dựng: nét viền theo
 * khoảng cách, lớp đo, minimap, ViewCube. (R3F chỉ tắt vẽ tự động khi có `useFrame` ưu tiên > 0, nên dựng cảnh ở đây.)
 */
export function createFrameTick(c: ViewerContext, fps: FpsBadge, callbacks: () => ViewerCallbacks) {
  const { renderer, scene, cubeNav, measure, state } = c;
  let lastAlignedFace: string | null = null;
  let lastCamKey = '';

  // Đo và cập nhật FPS thời gian thực
  let frameCount = 0;
  let lastFpsTime = performance.now();
  const updateFps = (now: number) => {
    frameCount++;
    const delta = now - lastFpsTime;
    if (delta < 500) return;
    if (delta < 3000) {
      const value = Math.round((frameCount * 1000) / delta);
      if (fps.text) fps.text.textContent = `${value} FPS`;
      if (fps.dot) {
        const color = value >= 50 ? '#10b981' : value >= 30 ? '#f59e0b' : '#ef4444';
        fps.dot.style.backgroundColor = color;
        fps.dot.style.boxShadow = `0 0 6px ${color}`;
        if (fps.text) fps.text.style.color = color;
      }
    }
    frameCount = 0;
    lastFpsTime = now;
  };

  return (now: number) => {
    updateFps(now);

    if (state.fpActive) c.firstPerson.step(now);

    tickViewAnimations(c);

    if (state.fpActive && !state.dirty) c.firstPerson.drawMinimapIfDirty();   // pan/zoom minimap: không dựng lại cảnh chính
    if (!state.dirty) return;
    state.dirty = false;

    // Giảm độ đậm cạnh khi zoom xa để tránh mảng đen dày đặc, giữ rõ khi soi gần
    const viewDist = c.camera.position.distanceTo(c.controls.target);
    const fadeT = THREE.MathUtils.clamp((viewDist - 5) / Math.max(20, c.modelRadius * 0.8), 0, 1);
    const edgeAlpha = THREE.MathUtils.lerp(0.85, 0.45, fadeT);
    for (const l of c.layers.values()) {
      if (l.holder.visible && !l.data.sheet && !l.data.plan) l.model.setEdgeOpacity(edgeAlpha);
    }
    renderer.render(scene, c.camera);
    measure.updateAll();
    if (state.fpActive) c.firstPerson.drawMinimap();
    c.section.render();
    cubeNav.syncToCamera(c.camera);
    c.axisGizmo.syncToCamera(c.camera);
    const prevClips = renderer.clippingPlanes;
    if (prevClips.length) renderer.clippingPlanes = [];
    cubeNav.render(renderer);
    if (prevClips.length) renderer.clippingPlanes = prevClips;

    const currentAligned = cubeNav.alignedFace;
    if (currentAligned !== lastAlignedFace) {
      lastAlignedFace = currentAligned;
      callbacks().onFaceAlignedChange?.(currentAligned);
    }

    const isOrtho = c.camera === c.orthoCamera;
    const p = c.camera.position, t = c.controls.target, u = c.camera.up;
    const camKey = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}|${t.x.toFixed(4)},${t.y.toFixed(4)},${t.z.toFixed(4)}|${u.x.toFixed(4)},${u.y.toFixed(4)},${u.z.toFixed(4)}|${c.camera.zoom.toFixed(4)}|${isOrtho ? 1 : 0}|${c.orthoCamera.top.toFixed(4)}`;
    if (camKey !== lastCamKey) {
      lastCamKey = camKey;
      if (state.suppressCameraSync) {
        state.suppressCameraSync = false;
      } else {
        callbacks().onCameraSync?.({
          pos: [p.x, p.y, p.z],
          target: [t.x, t.y, t.z],
          up: [u.x, u.y, u.z],
          zoom: c.camera.zoom,
          isOrtho,
          orthoHalf: c.orthoCamera.top,
        });
      }
    }
  };
}
