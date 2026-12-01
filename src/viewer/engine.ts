import { MeasureManager } from '../measure/measureManager';
import { setActiveCamera } from './cameraUtils';
import { createBase } from './createBase';
import { createFirstPerson } from './firstPerson/controller';
import { createInteraction } from './interaction';
import { createKeyboardShortcuts } from './keyboard';
import { createRenderLoop, type FpsBadge } from './renderLoop';
import { createSectionCaps } from './sectionCaps';
import type { SelectionApi } from './selectionApi';
import type { ViewerCallbacks, ViewerContext, ViewerHandle } from './types';
import { createViewAnimations } from './viewAnimations';
import { createWheelZoom } from './wheelZoom';

export interface ViewerEngineOptions {
  /** phần tử chứa canvas (renderer.domElement chèn vào đầu) */
  el: HTMLDivElement;
  /** lớp phủ SVG/DOM của Measure */
  measureEl: HTMLDivElement;
  fps: FpsBadge;
  selection: SelectionApi;
  callbacks: () => ViewerCallbacks;
  getHandle: () => ViewerHandle;
}

export interface ViewerEngine {
  ctx: ViewerContext;
  dispose(): void;
}

/**
 * Dựng toàn bộ engine Three.js của Viewer (không phụ thuộc React): scene + camera + controls, nắp mặt cắt, hoạt ảnh góc nhìn,
 * 1st Person, tương tác chuột / bàn phím / con lăn và vòng lặp vẽ. Mỗi module nhận cùng một `ViewerContext`.
 */
export function createViewerEngine(opts: ViewerEngineOptions): ViewerEngine {
  const { el, measureEl, fps, selection, callbacks, getHandle } = opts;
  const base = createBase(el);
  const { renderer, perspCamera, orthoCamera, cubeNav } = base;
  const dom = renderer.domElement;

  const c = {
    el,
    renderer: base.renderer,
    scene: base.scene,
    camera: base.camera,
    perspCamera,
    orthoCamera,
    lights: base.lights,
    controls: base.controls,
    state: { dirty: true, anim: null, rollAnim: null, lastUIActionTime: 0, fpActive: false, fpScale: 1 },
    world: base.world,
    anchored: false,
    layers: new Map(),
    active: null,
    size: [1, 1],
    modelRadius: 50,
    cubeNav,
    capGroup: base.capGroup,
  } as unknown as ViewerContext;   // các trường còn lại (invalidate, measure, snapView…) gán ngay bên dưới

  c.invalidate = () => { c.state.dirty = true; };
  c.setActiveCamera = cam => setActiveCamera(c, cam);

  c.measure = new MeasureManager(
    measureEl,
    () => ({
      camera: c.camera,
      layers: [...c.layers.values()],
      clippingPlanes: c.renderer.clippingPlanes,
      width: c.size[0],
      height: c.size[1],
      controlsTarget: c.controls.target,
    }),
    state => callbacks().onMeasureStateChange?.(state),
  );

  const caps = createSectionCaps(c);
  c.updateSectionCaps = caps.update;

  const anims = createViewAnimations(c);
  c.snapView = anims.snapView;
  c.stepView = anims.stepView;
  c.rollView = anims.rollView;

  c.firstPerson = createFirstPerson(c);

  // ---- kích thước
  const resize = () => {
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    const aspect = w / h;
    renderer.setSize(w, h);
    perspCamera.aspect = aspect;
    perspCamera.updateProjectionMatrix();
    const halfH = orthoCamera.top;
    orthoCamera.left = -halfH * aspect;
    orthoCamera.right = halfH * aspect;
    orthoCamera.updateProjectionMatrix();
    cubeNav.setViewportSize(w, h);
    c.size = [w, h];
    for (const l of c.layers.values()) l.selection.setResolution(w, h);
    c.invalidate();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  resize();

  // ---- tương tác + vòng lặp vẽ
  const interaction = createInteraction(c, selection);
  const wheel = createWheelZoom(c, interaction);
  const keyboard = createKeyboardShortcuts(c, getHandle);
  const loop = createRenderLoop(c, fps, callbacks);

  // Hook gỡ lỗi (chỉ dev): điều khiển camera / chọn object từ console
  if (import.meta.env.DEV) (window as unknown as { __viewer?: unknown }).__viewer = c;

  return {
    ctx: c,
    dispose() {
      interaction.dispose();
      loop.dispose();
      ro.disconnect();
      keyboard.dispose();
      wheel.dispose();
      c.firstPerson.dispose();
      c.measure.dispose();
      caps.clear();
      for (const l of c.layers.values()) { l.selection.dispose(); l.model.dispose(); }
      base.dispose();
      el.removeChild(dom);
    },
  };
}
