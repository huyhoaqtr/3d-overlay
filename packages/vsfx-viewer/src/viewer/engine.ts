import type * as THREE from 'three';
import { MeasureManager } from '../measure/measureManager';
import { setActiveCamera } from './cameraUtils';
import { createRig } from './createRig';
import { createAxisGizmo } from '../viewport/axisGizmo';
import { createFirstPerson } from './firstPerson/controller';
import { createFrameTick } from './frameTick';
import { createFpsMeter } from '../viewport/fpsMeter';
import { createInteraction } from './interaction';
import { createKeyboardShortcuts } from './keyboard';
import { createSectionCaps } from './section/sectionCaps';
import { createExplode } from './explode';
import { createModifyTool } from './modify/modifyTool';
import { createSectionTool } from './section/sectionTool';
import { createCursorManager } from './cursors';
import { DEFAULT_PERFORMANCE_OPTIONS, type ViewerCallbacks, type ViewerCamera, type ViewerContext, type ViewerHandle } from './types';
import type { SelectionApi } from './selectionApi';
import { createViewAnimations } from './viewAnimations';
import { createWheelZoom } from './wheelZoom';

export interface ViewerEngineOptions {
  /** renderer + scene do lớp ngoài tạo (`createViewer`); engine không tự tạo/huỷ renderer */
  gl: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** phần tử chứa canvas: nơi gắn các lớp phủ DOM (minimap, nhãn tốc độ, khung chọn) */
  host: HTMLDivElement;
  /** lớp phủ SVG/DOM của Measure */
  measureEl: HTMLDivElement;
  selection: SelectionApi;
  callbacks: () => ViewerCallbacks;
  getHandle: () => ViewerHandle;
  /** báo lớp ngoài khi engine chuyển camera ortho <-> perspective */
  setCamera: (cam: ViewerCamera) => void;
}

export interface ViewerEngine {
  ctx: ViewerContext;
  /** một khung hình (gọi từ vòng lặp requestAnimationFrame của `createViewer`) */
  tick(now: number): void;
  /** kích thước canvas đổi (px CSS) */
  resize(w: number, h: number): void;
  dispose(): void;
}

/**
 * Engine của Viewer, chạy trên renderer + scene do `createViewer` cấp (renderer, scene, vòng lặp, kích thước do lớp ngoài quản):
 * camera + controls, nắp mặt cắt, hoạt ảnh góc nhìn, 1st Person, tương tác chuột / bàn phím / con lăn. Mỗi module nhận cùng
 * một `ViewerContext`. Không phụ thuộc React.
 */
export function createViewerEngine(opts: ViewerEngineOptions): ViewerEngine {
  const { gl, scene, host, measureEl, selection, callbacks, getHandle, setCamera } = opts;
  const rig = createRig(gl, scene, host);
  const { perspCamera, orthoCamera, cubeNav } = rig;

  const c = {
    el: host,
    renderer: gl,
    scene,
    camera: rig.camera,
    perspCamera,
    orthoCamera,
    lights: rig.lights,
    controls: rig.controls,
    state: { dirty: true, anim: null, rollAnim: null, lastUIActionTime: 0, fpActive: false, fpScale: 1 },
    world: rig.world,
    anchored: false,
    layers: new Map(),
    active: null,
    size: [1, 1],
    modelRadius: 50,
    cubeNav,
    axisGizmo: createAxisGizmo(),
    fpsMeter: createFpsMeter(),
    capGroup: rig.capGroup,
    envMap: rig.envMap,
    selectionStyle: {},
    perf: { ...DEFAULT_PERFORMANCE_OPTIONS },
    zoomSpeed: 1,
    setInteractingDpr: () => {},
    cursors: createCursorManager(gl.domElement),
  } as unknown as ViewerContext;   // các trường còn lại (invalidate, measure, snapView…) gán ngay bên dưới

  c.invalidate = () => { c.state.dirty = true; };
  c.setActiveCamera = cam => setActiveCamera(c, cam);
  c.onCameraChange = cam => { c.modify?.syncCamera(); setCamera(cam); };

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
  // đăng ký TRƯỚC interaction để bắt cú nhấn lên tay nắm trước orbit / chọn
  c.section = createSectionTool(c);
  c.explode = createExplode(c);
  c.modify = createModifyTool(c, state => callbacks().onModifyStateChange?.(state), () => selection.reportSelection());

  const anims = createViewAnimations(c);
  c.snapView = anims.snapView;
  c.stepView = anims.stepView;
  c.rollView = anims.rollView;

  c.firstPerson = createFirstPerson(c);

  const interaction = createInteraction(c, selection);
  const wheel = createWheelZoom(c, interaction);
  const keyboard = createKeyboardShortcuts(c, getHandle);
  const frameTick = createFrameTick(c, callbacks);

  /** kích thước đổi: khung nhìn hai camera, ViewCube, độ phân giải đường viền của từng layer */
  const resize = (w: number, h: number) => {
    const aspect = w / h;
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

  // Hook gỡ lỗi (chỉ dev): điều khiển camera / chọn object từ console
  if (import.meta.env.DEV) (window as unknown as { __viewer?: unknown }).__viewer = c;

  return {
    ctx: c,
    tick: frameTick,
    resize,
    dispose() {
      interaction.dispose();
      keyboard.dispose();
      wheel.dispose();
      c.section.dispose();
      c.explode.dispose();
      c.modify.dispose();
      c.firstPerson.dispose();
      c.measure.dispose();
      c.axisGizmo.dispose();
      c.fpsMeter.dispose();
      caps.clear();
      for (const l of c.layers.values()) { l.selection.dispose(); l.model.dispose(); }
      rig.dispose();
    },
  };
}
