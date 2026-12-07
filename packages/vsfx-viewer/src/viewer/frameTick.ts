import * as THREE from 'three';
import { tickViewAnimations } from './viewAnimations';
import { SceneModel } from '../vsfx/buildScene';
import type { ViewerCallbacks, ViewerContext } from './types';

/**
 * Một bước của vòng lặp vẽ (render-on-demand), được vòng lặp của `createViewer` gọi mỗi khung: cập nhật FPS, mô phỏng
 * 1st Person, hoạt ảnh góc nhìn / damping của OrbitControls; chỉ dựng lại cảnh khi `state.dirty`. Sau khi dựng: nét viền theo
 * khoảng cách, lớp đo, minimap, ViewCube, hệ trục XYZ, đồng hồ FPS.
 */
export function createFrameTick(c: ViewerContext, callbacks: () => ViewerCallbacks) {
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
      // đang rảnh (không vẽ cảnh) mà số FPS đổi rõ -> vẽ lại một lần để đồng hồ cập nhật
      if (c.fpsMeter.push(Math.round((frameCount * 1000) / delta)) && c.fpsMeter.visible) c.invalidate();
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
    // Paging GPU + progressive refinement: chia ngân sách cho các lớp đang hiện; còn chunk chờ tải/hiện thì vẽ thêm khung hình kế tiếp
    let morePaging = false;
    const shown = [...c.layers.values()].filter(l => l.holder.visible).length || 1;
    for (const l of c.layers.values()) {
      if (l.model.updateResidency(c.camera, l.holder.visible, SceneModel.GPU_BUDGET / shown)) morePaging = true;
      if (c.perf.progressiveRendering && l.model.stepProgressiveRestore()) morePaging = true;
      if (l.holder.visible && c.perf.instancedLod) {
        l.model.updateInstancedLod(c.camera, true, c.perf.instancedLodPx, c.size[1]);
      }
      if (l.holder.visible && c.perf.occlusionCulling) {
        if (l.model.updateOcclusion(renderer, true)) morePaging = true;
      }
    }
    const r0 = performance.now();
    renderer.render(scene, c.camera);
    state.lastRenderMs = performance.now() - r0;
    if (c.perf.occlusionCulling) {
      for (const l of c.layers.values()) {
        if (l.holder.visible) l.model.issueOcclusionQueries(renderer, c.camera);
      }
    }
    if (morePaging) state.dirty = true;
    measure.updateAll();
    if (state.fpActive) c.firstPerson.drawMinimap();
    c.section.render();
    cubeNav.syncToCamera(c.camera);
    c.axisGizmo.syncToCamera(c.camera);
    const prevClips = renderer.clippingPlanes;
    if (prevClips.length) renderer.clippingPlanes = [];
    cubeNav.render(renderer);
    // bản vẽ 2D (sheet / plan) -> ẩn hệ trục XYZ khi mọi layer đang hiện đều là bản vẽ (giống ViewCube)
    let allSheet = false;
    for (const l of c.layers.values()) {
      if (!l.holder.visible) continue;
      if (!l.data.sheet && !l.data.plan) { allSheet = false; break; }
      allSheet = true;
    }
    if (!allSheet) c.axisGizmo.render(renderer, c.size[0], c.size[1]);
    c.fpsMeter.render(renderer, c.size[0], c.size[1]);
    renderer.setViewport(0, 0, c.size[0], c.size[1]);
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
