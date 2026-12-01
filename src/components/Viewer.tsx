import { isLowMemoryDevice } from '../vsfx/device';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { SceneModel, SelectionController } from '../vsfx';
import { posRange } from '../vsfx/buildScene';
import type { MeshData, SelectionInfo, Vec3 } from '../vsfx';
import { CubeNavigator } from './viewport/cubeNavigator';
import type { NavCommand, SectionType } from '../types/ui';
import type { Viewpoint } from '../types/viewpoint';
import {
  MeasureManager,
  type MeasurePrecision,
  type MeasureState,
  type MeasureUnit,
} from '../measure/measureManager';

/** Một file đã dựng lưới để vẽ (overlay: nhiều file chồng lên nhau trong cùng hệ toạ độ). */
export interface ViewLayer {
  /** định danh lần tải — đổi key = model mới */
  key: number;
  name: string;
  data: MeshData;
  /** số mm của 1 đơn vị file: mọi layer được quy về MÉT để chồng khớp nhau */
  unitMM: number;
  visible: boolean;
}

/** Thao tác chọn/ẩn mà App gọi vào Viewer. */
/** Bản vẽ 2D (sheet): tắt xoay, chuột trái = kéo (pan), lăn = zoom; trở lại bình thường khi không còn bản vẽ. */
function setSheetControls(c: ViewerContext, sheet: boolean) {
  const ctl = c.controls;
  ctl.enableRotate = !sheet;
  ctl.mouseButtons = { LEFT: sheet ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  ctl.touches = { ONE: sheet ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  ctl.screenSpacePanning = true;
}

/** Đặt khoảng nhìn cho camera đang dùng theo cỡ mô hình r (m). Ortho: kích thước khung nhìn do frustum + zoom quyết định,
 *  near âm lớn để không cắt mô hình khi kéo/zoom; perspective: near/far theo r. */
function applyCameraRange(c: ViewerContext, cam: THREE.PerspectiveCamera | THREE.OrthographicCamera, r: number, resetOrtho: boolean) {
  if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
    const o = cam as THREE.OrthographicCamera;
    if (resetOrtho) {
      const halfH = Math.max(0.5, r * 0.6);
      const aspect = c.size[0] / Math.max(1, c.size[1]);
      o.top = halfH; o.bottom = -halfH; o.left = -halfH * aspect; o.right = halfH * aspect;
      o.zoom = 1;
    }
    o.near = -Math.max(1000, r * 20);
    o.far = Math.max(10000, r * 50);
  } else {
    cam.near = Math.min(0.25, Math.max(0.001, r * 0.02));
    cam.far = Math.max(r * 50, 10000);
  }
  cam.updateProjectionMatrix();
}

export interface ViewerHandle {
  hideSelected(): void;
  isolateSelected(): void;
  showAll(): void;
  clearSelection(): void;
  fitToView?(): void;
  home?(): void;
  setOrientation?(dir: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso'): void;
  stepView?(dir: 'up' | 'down' | 'left' | 'right'): void;
  rollView?(dir: 'ccw' | 'cw'): void;
  selectEntity?(key: number, entityId: number): void;
  applyViewpoint?(vp: Viewpoint): void;
  fillSelected?(color: number): void;
  clearSelectedColor?(): void;
  clearAllColors?(): void;
  finishMeasure?(): void;
  deleteSelectedMeasure?(): void;
  clearAllMeasures?(): void;
}

interface Props {
  layers: ViewLayer[];
  /** key của layer đang được tô sáng cả model (chọn tên file); null = không */
  highlightKey: number | null;
  edges: boolean;
  light: boolean;
  /** độ tương phản hình (1 = mặc định) */
  contrast: number;
  navCommand?: NavCommand;
  firstPerson?: boolean;
  sectionType?: SectionType;
  measureUnit?: MeasureUnit;
  measurePrecision?: MeasurePrecision;
  /** kích thước (m) của từng layer, theo trục file (dài, rộng, cao) */
  onLayerSize?: (key: number, size: Vec3) => void;
  onSelect?: (info: SelectionInfo | null) => void;
  onHiddenChange?: (hasHidden: boolean) => void;
  onFaceAlignedChange?: (face: string | null) => void;
  onMeasureStateChange?: (state: MeasureState) => void;
}

interface LayerState {
  key: number;
  name: string;
  data: MeshData;
  /** nhóm scale đơn vị file -> mét, nằm trong `world` */
  holder: THREE.Group;
  model: SceneModel;
  selection: SelectionController;
}

interface ViewerContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  perspCamera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  setActiveCamera: (cam: THREE.PerspectiveCamera | THREE.OrthographicCamera) => void;
  controls: OrbitControls;
  invalidate: () => void;
  /** gốc chung: xoay Z-lên -> Y-lên và dời về tâm của layer đầu tiên */
  world: THREE.Group;
  /** đã đặt gốc + căn camera theo layer đầu tiên chưa (reset khi không còn layer nào) */
  anchored: boolean;
  layers: Map<number, LayerState>;
  /** layer đang có đối tượng được chọn */
  active: LayerState | null;
  size: [number, number];
  modelRadius: number;
  cubeNav: CubeNavigator;
  capGroup: THREE.Group;
  updateSectionCaps: () => void;
  snapView: (dirWorld: THREE.Vector3, upOverride?: THREE.Vector3, duration?: number) => void;
  stepView: (dir: 'up' | 'down' | 'left' | 'right') => void;
  rollView: (dir: 'ccw' | 'cw') => void;
  measure: MeasureManager;
  firstPerson: { enter: () => void; exit: () => void };
}

const CLICK_SLOP_PX = 5;

/* Khung nhìn Three.js. Renderer/camera/controls tạo một lần khi mount; mỗi file là một layer (SceneModel riêng),
 * tất cả quy về mét trong một gốc chung để chồng lên nhau. Chọn xuyên mọi layer (giao điểm gần nhất). Chỉ render khi
 * có thay đổi (camera, kích thước, tùy chọn, chọn/ẩn) nên lúc đứng yên GPU nghỉ. */
const Viewer = forwardRef<ViewerHandle, Props>(function Viewer(
  {
    layers,
    highlightKey,
    edges,
    light,
    contrast,
    navCommand = 'orbit',
    firstPerson = false,
    sectionType = null,
    measureUnit = 'm',
    measurePrecision = 'Auto',
    onLayerSize,
    onSelect,
    onHiddenChange,
    onFaceAlignedChange,
    onMeasureStateChange,
  },
  ref,
) {
  const mountRef = useRef<HTMLDivElement>(null);
  const measureLayerRef = useRef<HTMLDivElement>(null);
  const fpsRef = useRef<HTMLSpanElement>(null);
  const fpsDotRef = useRef<HTMLSpanElement>(null);
  const ctx = useRef<ViewerContext | null>(null);
  // callback giữ trong ref để đổi callback không làm dựng lại scene
  const cbs = useRef({ onSelect, onHiddenChange, onLayerSize, onFaceAlignedChange, onMeasureStateChange });
  cbs.current = { onSelect, onHiddenChange, onLayerSize, onFaceAlignedChange, onMeasureStateChange };

  const reportHidden = () => {
    const c = ctx.current;
    if (c && c.renderer.clippingPlanes.length) c.updateSectionCaps();
    cbs.current.onHiddenChange?.(!!c && [...c.layers.values()].some(l => l.model.hasHidden));
  };
  const reportSelection = () => {
    const c = ctx.current;
    if (!c) return;
    const infos: { l: LayerState; info: NonNullable<ReturnType<SelectionController['getSelectionInfo']>> }[] = [];
    for (const l of c.layers.values()) {
      const info = l.selection.getSelectionInfo();
      if (info) infos.push({ l, info });
    }
    if (!infos.length) {
      c.active = null;
      cbs.current.onSelect?.(null);
      return;
    }
    c.active = infos[0].l;
    if (infos.length === 1) {
      cbs.current.onSelect?.({ ...infos[0].info, file: infos[0].l.name });
      return;
    }
    let totalCount = 0, tris = 0, lines = 0;
    for (const { info } of infos) {
      totalCount += info.count ?? 1;
      tris += info.triangles;
      lines += info.lines;
    }
    cbs.current.onSelect?.({
      ...infos[0].info,
      handle: `${totalCount} đối tượng`,
      name: 'Nhiều đối tượng',
      triangles: tris,
      lines,
      count: totalCount,
      file: `${infos.length} mô hình`,
    });
  };
  /** chọn `id` trong layer `l` (null = bỏ chọn ở mọi layer) */
  const selectIn = (l: LayerState | null, id: number | null) => {
    const c = ctx.current;
    if (!c) return;
    for (const other of c.layers.values()) if (other !== l) other.selection.select(null);
    c.active = l && id != null ? l : null;
    if (l) l.selection.select(id);
    reportSelection();
  };
  /** thêm / bỏ chọn `id` trong layer `l` (Ctrl/Shift+Click) */
  const toggleIn = (l: LayerState, id: number) => {
    l.selection.toggle(id);
    reportSelection();
  };

  // handle (nút trên panel + phím tắt) — đọc handleRef để luôn dùng phiên bản mới nhất
  useImperativeHandle(ref, () => ({
    hideSelected: () => handleRef.current.hideSelected(),
    isolateSelected: () => handleRef.current.isolateSelected(),
    showAll: () => handleRef.current.showAll(),
    clearSelection: () => handleRef.current.clearSelection(),
    fitToView: () => handleRef.current.fitToView?.(),
    home: () => handleRef.current.home?.(),
    setOrientation: dir => handleRef.current.setOrientation?.(dir),
    stepView: dir => handleRef.current.stepView?.(dir),
    rollView: dir => handleRef.current.rollView?.(dir),
    selectEntity: (key, id) => handleRef.current.selectEntity?.(key, id),
    applyViewpoint: vp => handleRef.current.applyViewpoint?.(vp),
    fillSelected: color => handleRef.current.fillSelected?.(color),
    clearSelectedColor: () => handleRef.current.clearSelectedColor?.(),
    clearAllColors: () => handleRef.current.clearAllColors?.(),
    finishMeasure: () => handleRef.current.finishMeasure?.(),
    deleteSelectedMeasure: () => handleRef.current.deleteSelectedMeasure?.(),
    clearAllMeasures: () => handleRef.current.clearAllMeasures?.(),
  }), []);

  // --- khởi tạo / dọn dẹp
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.insertBefore(renderer.domElement, el.firstChild);

    const scene = new THREE.Scene();
    const perspCamera = new THREE.PerspectiveCamera(40, 1, 0.25, 1e6);
    const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
    let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = orthoCamera; // mặc định orthographic; 1st Person dùng perspective
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = 0.01;
    controls.screenSpacePanning = true;
    // Phối sáng: môi trường studio (IBL) cho độ chuyển sắc mềm + đèn chính ấm từ một phía (tạo tương phản mặt sáng/tối)
    // + đèn phụ lạnh phía đối diện (giữ mặt khuất không bị bẩn/xám) + bán cầu nhẹ.
    scene.add(perspCamera);
    scene.add(orthoCamera);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    // Theo three-gltf-viewer: RoomEnvironment + đèn môi trường + đèn định hướng gắn vào camera (~60°), nên mặt đang nhìn
    // luôn được chiếu sáng, không phụ thuộc hướng xoay model. Cường độ hạ so với mặc định của họ (0.3 / 0.8π):
    // vật liệu IFC/Revit vốn nhạt, giữ nguyên thì trắng bị cháy (đã so bằng mắt trên file_4).
    const hemi = new THREE.HemisphereLight(0xffffff, 0xf1f5f9, 2.1);
    scene.add(hemi);
    const ambient = new THREE.AmbientLight(0xffffff, 1.1);
    const main = new THREE.DirectionalLight(0xffffff, 1.15);
    main.position.set(0.5, 0, 0.866);
    camera.add(ambient, main);
    const world = new THREE.Group();
    world.rotation.x = -Math.PI / 2;            // file dùng Z lên -> Three dùng Y lên
    scene.add(world);
    const capGroup = new THREE.Group();
    scene.add(capGroup);

    renderer.localClippingEnabled = true;

    const cubeNav = new CubeNavigator();
    cubeNav.setViewportSize(el.clientWidth || window.innerWidth, el.clientHeight || window.innerHeight);

    let dirty = true;
    const invalidate = () => { dirty = true; };
    interface ViewAnim {
      start: number;
      duration: number;
      center: THREE.Vector3;
      radius: number;
      startDir: THREE.Vector3;
      targetDir: THREE.Vector3;
      rotAxis: THREE.Vector3;
      totalAngle: number;
      startUp: THREE.Vector3;
      targetUp: THREE.Vector3;
    }
    interface RollAnim {
      start: number;
      duration: number;
      axis: THREE.Vector3;
      startUp: THREE.Vector3;
      targetUp: THREE.Vector3;
      totalAngle: number;
    }
    let anim: ViewAnim | null = null;
    let rollAnim: RollAnim | null = null;
    let lastUIActionTime = 0;
    let fpActive = false;

    const snapView = (dirWorld: THREE.Vector3, upOverride?: THREE.Vector3, duration = 380) => {
      if (fpActive) return;
      lastUIActionTime = performance.now();
      rollAnim = null;
      const center = controls.target.clone();
      const currentOffset = camera.position.clone().sub(center);
      const radius = Math.max(currentOffset.length(), Math.min(0.5, c.modelRadius * 0.2));

      const startDir = currentOffset.clone().normalize();
      let targetDir = dirWorld.clone().normalize();

      // Khi nhìn trực diện đỉnh (TOP) hoặc đáy (BOTTOM):
      // Đặt camera lệch cực một góc nhỏ epsilon = 0.005 rad (~0.28 độ) dọc theo trục +Z.
      // Điều này ngăn chặn triệt để hiện tượng Gimbal Lock / suy biến cực của OrbitControls (kéo chuột bị trơ),
      // đồng thời camera.up luôn được giữ thẳng đứng (0, 1, 0) giúp người dùng xoay orbit chuột siêu mượt mà!
      if (targetDir.y > 0.99) {
        targetDir.set(0, Math.cos(0.005), Math.sin(0.005)).normalize();
      } else if (targetDir.y < -0.99) {
        targetDir.set(0, -Math.cos(0.005), Math.sin(0.005)).normalize();
      }

      const startUp = camera.up.clone().normalize();
      const targetUp = upOverride ? upOverride.clone().normalize() : new THREE.Vector3(0, 1, 0);

      const dot = THREE.MathUtils.clamp(startDir.dot(targetDir), -1, 1);
      let totalAngle = Math.acos(dot);
      let rotAxis = new THREE.Vector3().crossVectors(startDir, targetDir);

      if (rotAxis.lengthSq() < 1e-6) {
        if (dot < -0.99) {
          // Đối diện 180 độ: chọn trục vuông góc với startDir
          if (Math.abs(startDir.y) < 0.9) {
            rotAxis.set(0, 1, 0).cross(startDir).normalize();
          } else {
            rotAxis.set(1, 0, 0).cross(startDir).normalize();
          }
        } else {
          rotAxis.set(0, 1, 0);
          totalAngle = 0;
        }
      } else {
        rotAxis.normalize();
      }

      anim = {
        start: performance.now(),
        duration,
        center,
        radius,
        startDir,
        targetDir,
        rotAxis,
        totalAngle,
        startUp,
        targetUp,
      };
      invalidate();
    };

    const stepView = (dir: 'up' | 'down' | 'left' | 'right') => {
      if (fpActive) return;
      lastUIActionTime = performance.now();
      const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();

      let stepTarget: THREE.Vector3;
      if (dir === 'up') stepTarget = camUp;
      else if (dir === 'down') stepTarget = camUp.clone().negate();
      else if (dir === 'left') stepTarget = camRight.clone().negate();
      else stepTarget = camRight;

      const absX = Math.abs(stepTarget.x);
      const absY = Math.abs(stepTarget.y);
      const absZ = Math.abs(stepTarget.z);
      const max = Math.max(absX, absY, absZ);
      const axis = new THREE.Vector3(
        max === absX ? Math.sign(stepTarget.x) : 0,
        max === absY ? Math.sign(stepTarget.y) : 0,
        max === absZ ? Math.sign(stepTarget.z) : 0,
      );

      snapView(axis);
    };

    const rollView = (dir: 'ccw' | 'cw') => {
      if (fpActive) return;
      lastUIActionTime = performance.now();
      const center = controls.target.clone();
      const currentOffset = camera.position.clone().sub(center);
      const radius = Math.max(currentOffset.length(), Math.min(0.5, c.modelRadius * 0.2));
      const normOffset = currentOffset.clone().normalize();
      const angle = dir === 'ccw' ? -Math.PI / 2 : Math.PI / 2;

      // TH1: Đang ở TOP hoặc BOTTOM (|normOffset.y| > 0.98)
      // Tại cực, tia nhìn và camera.up song song nên không thể xoay camera.up quanh tia nhìn.
      // Thay vào đó, xoay góc azimuthal theta quanh trục Y một góc +-90 độ đồng bộ với rotAxis!
      if (Math.abs(normOffset.y) > 0.98) {
        let curTheta = Math.atan2(normOffset.x, normOffset.z);
        curTheta = Math.round(curTheta / (Math.PI / 2)) * (Math.PI / 2);

        const isTop = normOffset.y > 0;
        // Ở TOP: quay theo chiều kim đồng hồ (CW) ứng với góc theta tăng (+Y), CCW ứng với theta giảm (-Y)
        // Ở BOTTOM: góc nhìn từ đáy lên nên chiều quay ngược lại
        const isClockwise = dir === 'cw';
        const rotSign = isTop ? (isClockwise ? 1 : -1) : (isClockwise ? -1 : 1);

        const rotAxis = new THREE.Vector3(0, rotSign, 0);
        const deltaTheta = rotSign * (Math.PI / 2);
        const targetTheta = curTheta + deltaTheta;
        const signY = isTop ? 1 : -1;
        const phi = isTop ? 0.005 : Math.PI - 0.005;

        const targetDir = new THREE.Vector3(
          Math.sin(phi) * Math.sin(targetTheta),
          signY * Math.cos(0.005),
          Math.sin(phi) * Math.cos(targetTheta)
        ).normalize();

        anim = {
          start: performance.now(),
          duration: 320,
          center,
          radius,
          startDir: normOffset,
          targetDir,
          rotAxis,
          totalAngle: Math.PI / 2,
          startUp: new THREE.Vector3(0, 1, 0),
          targetUp: new THREE.Vector3(0, 1, 0),
        };
        rollAnim = null;
        invalidate();
        return;
      }

      // TH2: Đang ở các mặt bên (FRONT, BACK, LEFT, RIGHT)
      const forward = center.clone().sub(camera.position).normalize();
      const startUp = camera.up.clone().normalize();
      const q = new THREE.Quaternion().setFromAxisAngle(forward, angle);
      const targetUp = startUp.clone().applyQuaternion(q).normalize();

      const absX = Math.abs(targetUp.x);
      const absY = Math.abs(targetUp.y);
      const absZ = Math.abs(targetUp.z);
      const max = Math.max(absX, absY, absZ);
      if (max === absX) targetUp.set(Math.sign(targetUp.x), 0, 0);
      else if (max === absY) targetUp.set(0, Math.sign(targetUp.y), 0);
      else targetUp.set(0, 0, Math.sign(targetUp.z));

      anim = null;
      rollAnim = {
        start: performance.now(),
        duration: 320,
        axis: forward,
        startUp,
        targetUp,
        totalAngle: angle,
      };
      invalidate();
    };

    let interacting = false;
    let idleTimer: number | null = null;
    let measureCooldownUntil = 0;
    let measureResumeTimer: number | null = null;
    let lastHoverPos: { x: number; y: number } | null = null;
    const clearMeasureResumeTimer = () => {
      if (measureResumeTimer != null) {
        clearTimeout(measureResumeTimer);
        measureResumeTimer = null;
      }
    };
    const setActiveCamera = (next: THREE.PerspectiveCamera | THREE.OrthographicCamera) => {
      if (camera === next) return;
      camera = next;
      c.camera = next;
      next.add(ambient, main);
      controls.object = next;
    };
    const clearCaps = () => {
      const mats = new Set<THREE.Material>();
      capGroup.traverse(o => {
        const m = o as THREE.Mesh;
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach(mt => mats.add(mt));
          else mats.add(m.material);
        }
        if (m.userData.ownGeo && m.geometry) m.geometry.dispose();
      });
      mats.forEach(mt => mt.dispose());
      capGroup.clear();
    };
    const updateSectionCaps = () => {
      clearCaps();
      const planes = renderer.clippingPlanes;
      if (!planes.length) return;
      c.world.updateMatrixWorld(true);
      const capSize = Math.max(1000, c.modelRadius * 10);
      const zAxis = new THREE.Vector3(0, 0, 1);
      const invM = new THREE.Matrix4();
      const tmpV = new THREE.Vector3();

      for (let pi = 0; pi < planes.length; pi++) {
        const plane = planes[pi];
        const orderBase = 10 + pi * 3;
        const stencilBackMat = new THREE.MeshBasicMaterial({
          side: THREE.BackSide, colorWrite: false, depthWrite: false, depthTest: false,
          stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
          stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp,
        });
        const stencilFrontMat = new THREE.MeshBasicMaterial({
          side: THREE.FrontSide, colorWrite: false, depthWrite: false, depthTest: false,
          stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
          stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp,
        });

        for (const l of c.layers.values()) {
          if (!l.holder.visible) continue;
          invM.copy(l.model.group.matrixWorld).invert();
          const localPlane = plane.clone().applyMatrix4(invM);
          const chunks: Float32Array[] = [];
          let totalFloats = 0;

          for (const [id, parts] of l.model.parts) {
            if (l.model.isHidden(id)) continue;
            let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
            let hasOpaque = false;
            for (const { batch, range } of parts) {
              if (batch.kind === 'wire' || batch.kind === 'glass') continue;
              hasOpaque = true;
              const p = posRange(batch, range.vStart, range.vCount);
              for (let i = 0; i < p.length; i += 3) {
                const x = p[i], y = p[i + 1], z = p[i + 2];
                if (x < mnx) mnx = x; if (x > mxx) mxx = x;
                if (y < mny) mny = y; if (y > mxy) mxy = y;
                if (z < mnz) mnz = z; if (z > mxz) mxz = z;
              }
            }
            if (!hasOpaque || mnx > mxx) continue;
            // Bỏ qua entity không cắt qua mặt phẳng cắt
            let minD = Infinity, maxD = -Infinity;
            for (let k = 0; k < 8; k++) {
              tmpV.set(k & 1 ? mxx : mnx, k & 2 ? mxy : mny, k & 4 ? mxz : mnz);
              const d = localPlane.distanceToPoint(tmpV);
              if (d < minD) minD = d;
              if (d > maxD) maxD = d;
            }
            if (minD > 0 || maxD < 0) continue;

            // Định lý phân kỳ: khối kín luôn có tổng vector pháp tuyến có trọng số diện tích = 0; mặt hở (cây, mũi tên) có tỉ lệ > 0.02 -> bỏ qua
            let sx = 0, sy = 0, sz = 0, totalA = 0;
            const entityArrays: Float32Array[] = [];
            for (const { batch, range } of parts) {
              if (batch.kind === 'wire' || batch.kind === 'glass') continue;
              const p = posRange(batch, range.vStart, range.vCount);
              entityArrays.push(p);
              for (let i = 0; i + 8 < p.length; i += 9) {
                const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
                const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
                const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
                sx += nx; sy += ny; sz += nz;
                totalA += Math.hypot(nx, ny, nz);
              }
            }
            if (!totalA || Math.hypot(sx, sy, sz) > totalA * 0.02) continue;
            for (const p of entityArrays) { chunks.push(p); totalFloats += p.length; }
          }

          if (!totalFloats) continue;
          const merged = new Float32Array(totalFloats);
          let off = 0;
          for (const ch of chunks) { merged.set(ch, off); off += ch.length; }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(merged, 3));

          const proxy = new THREE.Group();
          proxy.matrixAutoUpdate = false;
          proxy.matrix.copy(l.model.group.matrixWorld);
          const back = new THREE.Mesh(geo, stencilBackMat);
          const front = new THREE.Mesh(geo, stencilFrontMat);
          back.userData.ownGeo = true;
          back.raycast = () => { }; front.raycast = () => { };
          back.renderOrder = orderBase; front.renderOrder = orderBase;
          proxy.add(back, front);
          capGroup.add(proxy);
        }
        const capGeo = new THREE.PlaneGeometry(capSize, capSize);
        const capMat = new THREE.ShaderMaterial({
          uniforms: {
            uBase: { value: new THREE.Color(0xfcad03) },
            uStripe: { value: new THREE.Color(0x000000) },
          },
          vertexShader: `
            void main() {
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            uniform vec3 uBase;
            uniform vec3 uStripe;
            void main() {
              float d = mod(gl_FragCoord.x + gl_FragCoord.y, 9.0);
              vec3 col = d < 1.5 ? uStripe : uBase;
              gl_FragColor = vec4(col, 1.0);
              #include <colorspace_fragment>
            }
          `,
          side: THREE.DoubleSide,
          stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
          stencilFail: THREE.ZeroStencilOp, stencilZFail: THREE.ZeroStencilOp, stencilZPass: THREE.ZeroStencilOp,
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        });
        const capMesh = new THREE.Mesh(capGeo, capMat);
        capMesh.userData.ownGeo = true;
        plane.coplanarPoint(capMesh.position);
        capMesh.position.addScaledVector(plane.normal, 1e-4);
        capMesh.quaternion.setFromUnitVectors(zAxis, plane.normal);
        capMesh.renderOrder = orderBase + 1;
        capMesh.raycast = () => { };
        capGroup.add(capMesh);
      }
    };
    const measureOverlayEl = measureLayerRef.current!;
    const measure = new MeasureManager(
      measureOverlayEl,
      () => {
        const cur = ctx.current;
        if (!cur) return null;
        return {
          camera: cur.camera,
          layers: [...cur.layers.values()],
          clippingPlanes: cur.renderer.clippingPlanes,
          width: cur.size[0],
          height: cur.size[1],
          controlsTarget: cur.controls.target,
        };
      },
      state => cbs.current.onMeasureStateChange?.(state),
    );

    const c: ViewerContext = {
      renderer, scene, camera, perspCamera, orthoCamera, setActiveCamera, controls, invalidate, world, anchored: false, layers: new Map(), active: null, size: [1, 1], modelRadius: 50, cubeNav, capGroup, updateSectionCaps, snapView, stepView, rollView, measure,
      firstPerson: { enter: () => {}, exit: () => {} },
    };

    const updateCameraNear = (dist: number) => {
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
      const baseNear = Math.min(0.25, Math.max(0.001, c.modelRadius * 0.02));
      const minNear = Math.min(0.01, Math.max(0.0005, c.modelRadius * 0.001));
      const nearThreshold = Math.min(3.0, c.modelRadius * 0.5);
      const targetNear = dist < nearThreshold ? Math.max(minNear, dist * 0.08) : baseNear;
      if (Math.abs(targetNear - camera.near) / camera.near > 0.2) {
        camera.near = targetNear;
        camera.updateProjectionMatrix();
      }
    };

    const updatePanSpeed = () => {
      const minPanDist = Math.min(2.0, Math.max(0.02, c.modelRadius * 0.25));
      const dist = camera.position.distanceTo(controls.target);
      controls.panSpeed = dist < minPanDist
        ? Math.min(5.0, minPanDist / Math.max(minPanDist * 0.05, dist))
        : 1.0;
    };

    const endInteraction = () => {
      idleTimer = null;
      if (!interacting) return;
      interacting = false;
      measureCooldownUntil = performance.now() + 100;
      clearMeasureResumeTimer();
      measureResumeTimer = window.setTimeout(() => {
        measureResumeTimer = null;
        if (measure.isArmed && !interacting && !anim && !rollAnim && lastHoverPos) {
          measure.handleMove(lastHoverPos.x, lastHoverPos.y);
        }
      }, 100);
      const dpr = Math.min(window.devicePixelRatio, 2);
      if (renderer.getPixelRatio() !== dpr) {
        renderer.setPixelRatio(dpr);
        renderer.setSize(c.size[0], c.size[1], false);
      }
      invalidate();
    };
    const beginInteraction = (autoEndMs?: number) => {
      if (idleTimer != null) { clearTimeout(idleTimer); idleTimer = null; }
      clearMeasureResumeTimer();
      if (!interacting) {
        interacting = true;
        if (measure.isArmed) measure.handleLeave();
        if (renderer.getPixelRatio() !== 1) {
          const dpr = Math.min(window.devicePixelRatio, 1.5)
          renderer.setPixelRatio(dpr);
          renderer.setSize(c.size[0], c.size[1], false);
        }
      }
      if (autoEndMs != null) {
        idleTimer = window.setTimeout(endInteraction, autoEndMs);
      }
    };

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
      invalidate();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let pendingBegin = false;
    const onControlsStart = () => {
      // Khi người dùng tương tác kéo chuột orbit tự do:
      // Chuẩn hoá camera.up về (0, 1, 0) nếu đang bị lệch (ví dụ do roll trước đó),
      // giúp chuyển động orbit luôn xoay quanh trục đứng tự nhiên của toà nhà.
      if (Math.abs(camera.up.y - 1) > 0.01) {
        camera.up.set(0, 1, 0);
      }
      updatePanSpeed();
      // Chưa đổi pixel ratio ngay: click đơn (không kéo) không được resize canvas → tránh chớp khi click liên tục.
      pendingBegin = true;
    };
    const onControlsChange = () => {
      if (pendingBegin) { pendingBegin = false; beginInteraction(); }
      invalidate();
    };
    const onControlsEnd = () => {
      if (pendingBegin) { pendingBegin = false; return; }
      if (idleTimer != null) clearTimeout(idleTimer);
      idleTimer = window.setTimeout(endInteraction, 150);
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('end', onControlsEnd);
    controls.addEventListener('change', onControlsChange);
    let lastAlignedFace: string | null = null;

    // Đo và cập nhật FPS thời gian thực
    const fpsTextEl = fpsRef.current;
    const fpsDotEl = fpsDotRef.current;
    let frameCount = 0;
    let lastFpsTime = performance.now();


    // --- 1st Person: mô phỏng người đi bộ. Camera perspective đặt ở độ cao mắt 1.65 m trong mô hình, near rất nhỏ để
    // đi vào trong nhà; tắt OrbitControls. Kéo chuột = quay đầu, W/S đi tới/lùi theo mặt phẳng ngang, A/D bước ngang,
    // bám sàn tự động (leo được bậc cầu thang ≤ 0.6 m), E/Q nâng/hạ độ cao mắt (Q chìm được xuyên sàn; thả ra: chìm nông thì trồi lên sàn, nâng cao thì rơi nhẹ xuống sàn bên dưới), Shift = chạy, +/− đổi tốc độ. Không zoom bằng con lăn. (Orthographic từng thử: tiến lên chỉ như cắt mô hình, không có phối cảnh.)
    const fp = {
      speedMul: 1,
      yaw: 0,
      pitch: 0,
      last: 0,
      dragging: false,
      lx: 0,
      ly: 0,
      keys: new Set<string>(),
      saved: null as null | {
        cam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
        pos: THREE.Vector3; up: THREE.Vector3; target: THREE.Vector3;
        fov: number; near: number; far: number;
      },
    };
    const fpDir = new THREE.Vector3();
    const fpDirFromAngles = () => fpDir.set(
      Math.cos(fp.pitch) * Math.sin(fp.yaw), Math.sin(fp.pitch), Math.cos(fp.pitch) * Math.cos(fp.yaw),
    );
    const fpApplyView = () => {
      fpDirFromAngles();
      perspCamera.up.set(0, 1, 0);
      perspCamera.lookAt(perspCamera.position.clone().add(fpDir));
      controls.target.copy(perspCamera.position).addScaledVector(fpDir, 5);
      invalidate();
    };
    // --- Minimap 2D (chỉ ở 1st Person): chụp MẶT BẰNG một lần (nhìn từ trên xuống, cắt bỏ phần cao hơn đầu) vào ảnh 2D,
    // rồi mọi thao tác (đi bộ, pan, zoom, xoay quạt) chỉ là vẽ ảnh đó lên canvas 2D — không dựng lại cảnh 3D mỗi khung hình.
    // Chụp lại (một lần render + đọc pixel) chỉ khi: đổi tầng (> 1 m), vùng nhìn thấy vượt ra ngoài vùng đã chụp, hoặc zoom lệch quá 2×.
    const MINI_SIZE = 190, MINI_MARGIN = 12, MINI_HALF0 = 20; // px, px, m (nửa cạnh vùng hiển thị mặc định)
    const MINI_BAKE_PX = 640, MINI_BAKE_GAP = 220;            // kích thước ảnh chụp (px); giãn cách tối thiểu giữa 2 lần chụp (ms)
    let miniHalf = MINI_HALF0, miniOffX = 0, miniOffZ = 0;   // tâm bản đồ = vị trí người + (miniOffX, miniOffZ)
    let miniDirty = false;
    const miniCam = new THREE.OrthographicCamera(-MINI_HALF0, MINI_HALF0, MINI_HALF0, -MINI_HALF0, 0.1, 5000);
    const miniClip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
    let miniEl: HTMLDivElement | null = null;
    let miniCanvas: HTMLCanvasElement | null = null;
    let miniCtx: CanvasRenderingContext2D | null = null;
    let miniArrow: SVGSVGElement | null = null;
    let miniFan: SVGPathElement | null = null;
    let miniFanHalf = -1;
    let miniPos: SVGGElement | null = null;
    let miniReset: HTMLButtonElement | null = null;
    let miniInfo: HTMLDivElement | null = null;
    let miniRT: THREE.WebGLRenderTarget | null = null;
    let miniBake: HTMLCanvasElement | null = null;     // ảnh mặt bằng đã chụp
    let bake: { cx: number; cz: number; y: number; half: number; vis: number } | null = null; // vùng thế giới ảnh phủ (nửa cạnh = half)
    let miniLastBake = 0;
    let miniRetry: number | null = null;
    const miniEnabled = () => !isLowMemoryDevice();
    const miniShow = () => {
      if (!miniEnabled() || miniEl) return;
      miniEl = document.createElement('div');
      Object.assign(miniEl.style, {
        position: 'absolute', top: `${MINI_MARGIN}px`, right: `${MINI_MARGIN}px`, width: `${MINI_SIZE}px`, height: `${MINI_SIZE}px`,
        border: '2px solid var(--border-strong)', borderRadius: '6px', boxShadow: 'var(--shadow-subbar)',
        pointerEvents: 'auto', cursor: 'grab', touchAction: 'none', zIndex: '20', boxSizing: 'border-box', overflow: 'hidden',
        background: '#eef2f6',
      } as Partial<CSSStyleDeclaration>);
      miniCanvas = document.createElement('canvas');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      miniCanvas.width = miniCanvas.height = Math.round(MINI_SIZE * dpr);
      Object.assign(miniCanvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' } as Partial<CSSStyleDeclaration>);
      miniCtx = miniCanvas.getContext('2d');
      miniEl.appendChild(miniCanvas);
      miniEl.insertAdjacentHTML('beforeend', `<svg width="100%" height="100%" viewBox="-50 -50 100 100" style="position:absolute;inset:0;overflow:hidden;pointer-events:none">
        <g class="mini-pos"><g class="mini-arrow"><path class="mini-fan" d="M0 0 L-17 -34 A38 38 0 0 1 17 -34 Z" fill="rgba(0,153,229,0.22)" stroke="rgba(0,153,229,0.6)" stroke-width="0.8"/>
        <circle r="7" fill="#0099e5" stroke="#fff" stroke-width="2.5"/></g></g></svg>`);
      miniArrow = miniEl.querySelector('.mini-arrow') as unknown as SVGSVGElement;
      miniFan = miniEl.querySelector('.mini-fan') as SVGPathElement | null;
      miniFanHalf = -1;
      miniPos = miniEl.querySelector('.mini-pos') as unknown as SVGGElement;
      miniHalf = MINI_HALF0; miniOffX = 0; miniOffZ = 0; bake = null; miniLastBake = 0;
      miniReset = document.createElement('button');
      miniReset.textContent = '◎';
      miniReset.title = 'Về vị trí của tôi / mặc định (nhấp đúp bản đồ)';
      Object.assign(miniReset.style, {
        position: 'absolute', right: '3px', bottom: '3px', width: '22px', height: '22px', padding: '0', lineHeight: '20px',
        font: '14px/20px sans-serif', borderRadius: '4px', cursor: 'pointer', color: 'var(--text-main)',
        background: 'var(--surface-toolbar)', border: '1px solid var(--border-color)', opacity: '0', transition: 'opacity 0.15s',
        pointerEvents: 'auto',
      } as Partial<CSSStyleDeclaration>);
      miniEl.appendChild(miniReset);
      miniInfo = document.createElement('div');
      Object.assign(miniInfo.style, {
        position: 'absolute', left: '4px', bottom: '4px', padding: '2px 6px', borderRadius: '4px', pointerEvents: 'none',
        font: '600 10.5px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace', color: 'var(--text-main)', whiteSpace: 'pre',
        background: 'color-mix(in srgb, var(--surface-toolbar) 88%, transparent)', border: '1px solid var(--border-color)',
      } as Partial<CSSStyleDeclaration>);
      miniEl.appendChild(miniInfo);
      const resetMini = () => { miniHalf = MINI_HALF0; miniOffX = 0; miniOffZ = 0; miniDirty = true; };
      miniReset.addEventListener('click', e => { e.stopPropagation(); resetMini(); });
      miniReset.addEventListener('pointerdown', e => e.stopPropagation());
      miniEl.addEventListener('dblclick', e => { e.stopPropagation(); resetMini(); });
      // kéo = pan (bản đồ đi theo con trỏ)
      let drag: { x: number; y: number } | null = null;
      miniEl.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.stopPropagation();
        drag = { x: e.clientX, y: e.clientY };
        miniEl!.setPointerCapture(e.pointerId);
        miniEl!.style.cursor = 'grabbing';
      });
      miniEl.addEventListener('pointermove', e => {
        if (!drag) return;
        const mpp = (2 * miniHalf) / MINI_SIZE; // mét / px
        miniOffX -= (e.clientX - drag.x) * mpp;
        miniOffZ -= (e.clientY - drag.y) * mpp;
        drag = { x: e.clientX, y: e.clientY };
        miniDirty = true;
      });
      const endDrag = (e: PointerEvent) => {
        if (!drag) return;
        drag = null;
        miniEl!.style.cursor = 'grab';
        if (miniEl!.hasPointerCapture(e.pointerId)) miniEl!.releasePointerCapture(e.pointerId);
      };
      miniEl.addEventListener('pointerup', endDrag);
      miniEl.addEventListener('pointercancel', endDrag);
      // con lăn = zoom quanh con trỏ
      miniEl.addEventListener('wheel', e => {
        e.preventDefault();
        e.stopPropagation();
        const r = miniEl!.getBoundingClientRect();
        const fx = (e.clientX - r.left) / r.width - 0.5, fy = (e.clientY - r.top) / r.height - 0.5;
        const oldHalf = miniHalf;
        miniHalf = THREE.MathUtils.clamp(oldHalf * Math.pow(1.002, e.deltaY), 2, 400);
        miniOffX += fx * 2 * (oldHalf - miniHalf);   // giữ điểm dưới con trỏ đứng yên
        miniOffZ += fy * 2 * (oldHalf - miniHalf);
        miniDirty = true;
      }, { passive: false });
      el.appendChild(miniEl);
      miniDirty = true;
    };
    const miniHide = () => {
      miniEl?.remove(); miniEl = null; miniCanvas = null; miniCtx = null; miniArrow = null; miniFan = null; miniPos = null; miniReset = null; miniInfo = null;
      miniRT?.dispose(); miniRT = null; miniBake = null; bake = null;
      if (miniRetry != null) { clearTimeout(miniRetry); miniRetry = null; }
    };
    /** chụp mặt bằng quanh (cx, cz) ở độ cao mắt y vào ảnh 2D — render 3D MỘT lần, không chiếm màn hình chính */
    const miniDoBake = (cx: number, cz: number, y: number) => {
      const W = MINI_BAKE_PX;
      if (!miniRT) {
        miniRT = new THREE.WebGLRenderTarget(W, W, { depthBuffer: true });
        miniRT.texture.colorSpace = THREE.SRGBColorSpace; // render vào target cần tự mã hoá sRGB
      }
      const half = miniHalf * 2;                          // ảnh phủ vùng rộng gấp 2 vùng nhìn thấy -> đi bộ/pan được một đoạn không phải chụp lại
      miniCam.left = -half; miniCam.right = half; miniCam.top = half; miniCam.bottom = -half;
      miniCam.position.set(cx, y + 500, cz);
      miniCam.up.set(0, 0, -1);
      miniCam.lookAt(cx, y, cz);
      miniCam.updateProjectionMatrix();
      miniClip.constant = y + 0.8;
      const prevClips = renderer.clippingPlanes;
      const prevBg = scene.background;
      const prevRT = renderer.getRenderTarget();
      renderer.clippingPlanes = [miniClip];
      scene.background = new THREE.Color(0xeef2f6);
      renderer.setRenderTarget(miniRT);
      renderer.render(scene, miniCam);
      const buf = new Uint8Array(W * W * 4);
      renderer.readRenderTargetPixels(miniRT, 0, 0, W, W, buf);
      renderer.setRenderTarget(prevRT);
      scene.background = prevBg;
      renderer.clippingPlanes = prevClips;
      // readPixels trả hàng từ dưới lên -> lật dọc khi chép vào ảnh
      if (!miniBake) { miniBake = document.createElement('canvas'); miniBake.width = miniBake.height = W; }
      const bctx = miniBake.getContext('2d')!;
      const img = bctx.createImageData(W, W);
      const row = W * 4;
      for (let r = 0; r < W; r++) img.data.set(buf.subarray((W - 1 - r) * row, (W - r) * row), r * row);
      bctx.putImageData(img, 0, 0);
      bake = { cx, cz, y, half, vis: miniHalf };
      miniLastBake = performance.now();
    };
    /** vẽ minimap bằng canvas 2D; chụp lại mặt bằng nếu cần (giới hạn tần suất) */
    const miniDraw = () => {
      if (!miniEl || !miniCtx || !miniCanvas) return;
      const p = perspCamera.position;
      const cx = p.x + miniOffX, cz = p.z + miniOffZ;
      const stale = !bake || Math.abs(p.y - bake.y) > 1.0 || miniHalf > bake.vis * 1.8 || miniHalf < bake.vis / 2.2
        || Math.max(Math.abs(cx - bake.cx), Math.abs(cz - bake.cz)) > bake.half - miniHalf;
      if (stale) {
        const wait = MINI_BAKE_GAP - (performance.now() - miniLastBake);
        if (!bake || wait <= 0) miniDoBake(cx, cz, p.y);
        else if (miniRetry == null) miniRetry = window.setTimeout(() => { miniRetry = null; miniDirty = true; }, wait);
      }
      const ctx2 = miniCtx, S = miniCanvas.width;
      ctx2.setTransform(1, 0, 0, 1, 0, 0);
      ctx2.fillStyle = '#eef2f6';
      ctx2.fillRect(0, 0, S, S);
      if (bake && miniBake) {
        const k = S / (2 * miniHalf);                     // px canvas / mét
        const x = (bake.cx - bake.half - cx) * k + S / 2, y = (bake.cz - bake.half - cz) * k + S / 2;
        ctx2.imageSmoothingQuality = 'high';
        ctx2.drawImage(miniBake, x, y, 2 * bake.half * k, 2 * bake.half * k);
      }
      // hình quạt = góc nhìn ngang thật của camera (fov dọc + tỉ lệ khung)
      const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(perspCamera.fov) / 2) * perspCamera.aspect);
      if (miniFan && Math.abs(half - miniFanHalf) > 1e-3) {
        miniFanHalf = half;
        const R = 52, sx = (R * Math.sin(half)).toFixed(1), sy = (-R * Math.cos(half)).toFixed(1);
        miniFan.setAttribute('d', `M0 0 L-${sx} ${sy} A${R} ${R} 0 0 1 ${sx} ${sy} Z`);
      }
      // vị trí người trên bản đồ (khi đã pan/zoom): 100 đơn vị viewBox = 2·miniHalf mét; màn hình xuống = +z
      miniPos?.setAttribute('transform', `translate(${((-miniOffX / (2 * miniHalf)) * 100).toFixed(2)} ${((-miniOffZ / (2 * miniHalf)) * 100).toFixed(2)})`);
      if (miniReset) miniReset.style.opacity = miniHalf !== MINI_HALF0 || miniOffX || miniOffZ ? '1' : '0';
      // Z của BÀN CHÂN theo toạ độ file (m)
      if (miniInfo) {
        const foot = p.y - FP_EYE;                         // bàn chân = mắt − chiều cao người
        const elev = foot - c.world.position.y;
        const txt = `Z = ${elev.toFixed(2)} m`;
        if (miniInfo.textContent !== txt) miniInfo.textContent = txt;
      }
      // hướng nhìn (sin y, cos y) trong (x, z); màn hình: phải = +x, lên = −z  =>  góc cùng chiều kim đồng hồ = π − yaw
      miniArrow?.setAttribute('transform', `rotate(${((Math.PI - fp.yaw) * 180 / Math.PI).toFixed(1)}) scale(0.32)`);
    };
    let fpToast: HTMLDivElement | null = null;
    let fpToastTimer: number | null = null;
    const fpShowSpeed = () => {
      if (!fpToast) {
        fpToast = document.createElement('div');
        Object.assign(fpToast.style, {
          position: 'absolute', left: '50%', top: '14px', transform: 'translateX(-50%)', zIndex: '35',
          padding: '5px 12px', borderRadius: '6px', font: '600 12px/1.3 sans-serif', pointerEvents: 'none',
          background: 'var(--surface-toolbar)', color: 'var(--text-main)', border: '1px solid var(--border-color)',
          boxShadow: 'var(--shadow-subbar)', transition: 'opacity 0.25s',
        } as Partial<CSSStyleDeclaration>);
        el.appendChild(fpToast);
      }
      fpToast.textContent = `Tốc độ đi: ${(2.5 * fp.speedMul).toFixed(1)} m/s (×${fp.speedMul.toFixed(2)})`;
      fpToast.style.opacity = '1';
      if (fpToastTimer != null) clearTimeout(fpToastTimer);
      fpToastTimer = window.setTimeout(() => { if (fpToast) fpToast.style.opacity = '0'; }, 1300);
    };
    const fpKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === '+' || k === '=' || k === 'add' || k === '-' || k === '_' || k === 'subtract') {
        // + / - đổi tốc độ di chuyển (nhân 1.25 mỗi lần), hiện nhãn tốc độ tạm thời
        const up = k === '+' || k === '=' || k === 'add';
        fp.speedMul = THREE.MathUtils.clamp(fp.speedMul * (up ? 1.25 : 1 / 1.25), 0.1, 20);
        fpShowSpeed();
        e.preventDefault();
        return;
      }
      if ('wasdqe'.includes(k) && k.length === 1 || k.startsWith('arrow')) {
        fp.keys.add(k);
        if (e.shiftKey) fp.keys.add('shift'); else fp.keys.delete('shift');
        e.preventDefault();
        invalidate();
      }
    };
    const fpKeyUp = (e: KeyboardEvent) => {
      fp.keys.delete(e.key.toLowerCase());
      if (!e.shiftKey) fp.keys.delete('shift');
    };
    const fpBlur = () => fp.keys.clear();
    const fpDown = (e: PointerEvent) => {
      if (e.button !== 0 || cubeNav.isOver(e.clientX - fpDom.getBoundingClientRect().left, e.clientY - fpDom.getBoundingClientRect().top)) return;
      fp.dragging = true; fp.lx = e.clientX; fp.ly = e.clientY;
    };
    const fpMove = (e: PointerEvent) => {
      if (!fp.dragging) return;
      const dx = e.clientX - fp.lx, dy = e.clientY - fp.ly;
      fp.lx = e.clientX; fp.ly = e.clientY;
      fp.yaw += dx * 0.004;
      fp.pitch = THREE.MathUtils.clamp(fp.pitch + dy * 0.004, -1.5, 1.5);
      fpApplyView();
    };
    const fpUp = () => { fp.dragging = false; };
    const fpDom = renderer.domElement;
    // Bám sàn: bắn tia xuống từ (chân + FP_STEP) — bậc cao tới FP_STEP thì leo lên được (cầu thang), sàn thấp hơn thì
    // hạ xuống; tia xuất phát từ gần chân nên không trúng trần/mái phía trên đầu.
    const FP_EYE = 1.65, FP_STEP = 0.6;
    const fpRay = new THREE.Raycaster();
    (fpRay as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    const fpDown3 = new THREE.Vector3(0, -1, 0);
    let fpTargetY: number | null = null;
    const FP_POP = 1.0;   // chìm nông hơn mức này (so với mặt sàn) rồi thả Q thì trồi lên sàn
    const fpFloorY = (step = FP_STEP): number | null => {
      const p = perspCamera.position;
      fpRay.set(new THREE.Vector3(p.x, p.y - FP_EYE + step, p.z), fpDown3);
      const planes = renderer.clippingPlanes;
      let best = Infinity, y: number | null = null;
      for (const l of c.layers.values()) {
        if (!l.holder.visible) continue;
        const h = l.selection.hitTest(fpRay, planes);
        if (h && h.point && h.distance < best) { best = h.distance; y = h.point.y; }
      }
      return y;
    };
    let fpVy = 0;          // vận tốc rơi (m/s)
    let fpAir = false;     // đang ở cao hơn sàn (do E nâng lên) -> rơi nhẹ xuống sàn bên dưới
    let fpPending = false; // vừa thả Q/E: cần xét lại sàn một lần
    let fpSunk = false;    // Q đã được giữ (có thể đang chìm vào sàn)
    let fpPopping = false; // đang trồi lên sàn sau khi chìm: giữ tầm tìm sàn FP_POP cho tới khi lên hẳn
    const fpStep = (now: number) => {
      const dt = Math.min(0.1, (now - fp.last) / 1000);
      fp.last = now;
      const pos = perspCamera.position;
      const k = fp.keys;
      const fast = k.has('shift') ? 3 : 1;
      const move = k.has('w') || k.has('s') || k.has('a') || k.has('d') || k.has('arrowup') || k.has('arrowdown') || k.has('arrowleft') || k.has('arrowright');
      const vert = k.has('e') || k.has('q');
      if (move) {
        const speed = 2.5 * fp.speedMul * fast * dt; // ~ tốc độ đi bộ (m/s), Shift = chạy
        // đi theo mặt phẳng ngang (không bay theo hướng ngẩng/cúi)
        const walk = new THREE.Vector3(Math.sin(fp.yaw), 0, Math.cos(fp.yaw));
        const right = new THREE.Vector3().crossVectors(walk, new THREE.Vector3(0, 1, 0)).normalize();
        if (k.has('w') || k.has('arrowup')) pos.addScaledVector(walk, speed);
        if (k.has('s') || k.has('arrowdown')) pos.addScaledVector(walk, -speed);
        if (k.has('d') || k.has('arrowright')) pos.addScaledVector(right, speed);
        if (k.has('a') || k.has('arrowleft')) pos.addScaledVector(right, -speed);
      }
      if (vert) {
        // E nâng / Q hạ độ cao mắt, Q cho phép chìm xuyên sàn; khi thả phím mới xét lại sàn (xem dưới)
        const v = 2 * fp.speedMul * fast * dt;
        if (k.has('e')) pos.y += v;
        if (k.has('q')) { pos.y -= v; fpSunk = true; }
        fpVy = 0; fpPending = true; fpAir = false;
        fpApplyView();
        return;
      }
      const settling = fpTargetY !== null && Math.abs(fpTargetY - pos.y) > 1e-3;
      if (!move && !fpAir && !settling && !fpPending) return;
      // Vừa chìm bằng Q: nếu mặt sàn còn trong tầm FP_POP phía trên chân thì trồi lên; chìm sâu hơn thì chỉ xét sàn bên dưới.
      const usePop = (fpSunk && fpPending) || fpPopping;
      const fy = fpFloorY(usePop ? FP_POP : FP_STEP);
      fpPending = false; fpSunk = false;
      if (fy !== null) {
        const t = fy + FP_EYE;
        fpTargetY = t;
        if (pos.y > t + 1e-3) {
          // rơi có gia tốc: nhanh dần để từ độ cao lớn xuống sàn không phải chờ lâu (tối đa 30 m/s), theo hệ số tốc độ +/-
          fpVy = Math.min(fpVy + 15 * Math.max(1, fp.speedMul) * dt, 30 * Math.max(1, fp.speedMul));
          pos.y = Math.max(t, pos.y - fpVy * dt);
        } else if (pos.y < t - 1e-3) {
          pos.y += (t - pos.y) * Math.min(1, 12 * dt);    // leo bậc / trồi lên mượt
        }
        if (pos.y <= t + 1e-3) fpVy = 0;
        fpAir = pos.y > t + 1e-3;
        fpPopping = usePop && pos.y < t - 1e-3;
      } else {
        fpPopping = false;
        fpAir = false;                                    // không có sàn: giữ nguyên độ cao
        fpTargetY = pos.y;
      }
      fpApplyView();
    };
    c.firstPerson.enter = () => {
      if (fpActive) return;
      anim = null; rollAnim = null;
      c.world.updateMatrixWorld(true);
      fp.saved = {
        cam: camera, pos: camera.position.clone(), up: camera.up.clone(), target: controls.target.clone(),
        fov: perspCamera.fov, near: perspCamera.near, far: perspCamera.far,
      };
      if (camera === perspCamera) { fp.saved.pos.copy(perspCamera.position); }
      const d = camera.getWorldDirection(new THREE.Vector3());
      fp.yaw = Math.atan2(d.x, d.z);
      fp.pitch = 0; // bắt đầu nhìn ngang
      // Đặt người xem lên mặt đỡ gần nhất dưới tâm (sàn/địa hình) cao 1.7 m; không có thì ở ngay tâm.
      const eye = controls.target.clone();
      {
        const rc = new THREE.Raycaster();
        rc.set(eye.clone().add(new THREE.Vector3(0, Math.max(10, c.modelRadius * 4), 0)), new THREE.Vector3(0, -1, 0));
        (rc as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
        let best: THREE.Vector3 | null = null, bestD = Infinity;
        for (const l of c.layers.values()) {
          if (!l.holder.visible) continue;
          const h = l.selection.hitTest(rc, []);
          if (h && h.point && h.distance < bestD) { bestD = h.distance; best = h.point.clone(); }
        }
        if (best) eye.set(eye.x, best.y + FP_EYE, eye.z);
      }
      perspCamera.fov = 60;
      perspCamera.near = 0.05;
      perspCamera.far = Math.max(10000, c.modelRadius * 50);
      perspCamera.position.copy(eye);
      perspCamera.updateProjectionMatrix();
      setActiveCamera(perspCamera);
      controls.enabled = false;
      fpActive = true;
      miniShow();
      fpTargetY = eye.y;
      fpVy = 0; fpAir = false; fpPending = false; fpSunk = false; fpPopping = false;
      cubeNav.visible = false;
      if (cubeNav.isHovering) cubeNav.setHover(null);
      fp.last = performance.now();
      fpApplyView();
      fpDom.addEventListener('pointerdown', fpDown);
      window.addEventListener('pointermove', fpMove);
      window.addEventListener('pointerup', fpUp);
      window.addEventListener('keydown', fpKeyDown);
      window.addEventListener('keyup', fpKeyUp);
      window.addEventListener('blur', fpBlur);
    };
    c.firstPerson.exit = () => {
      if (!fpActive) return;
      fpActive = false;
      miniHide();
      if (fpToast) fpToast.style.opacity = '0';
      cubeNav.visible = true;
      fp.dragging = false;
      fp.keys.clear();
      fpDom.removeEventListener('pointerdown', fpDown);
      window.removeEventListener('pointermove', fpMove);
      window.removeEventListener('pointerup', fpUp);
      window.removeEventListener('keydown', fpKeyDown);
      window.removeEventListener('keyup', fpKeyUp);
      window.removeEventListener('blur', fpBlur);
      const sv = fp.saved;
      fp.saved = null;
      if (sv) {
        // trả perspCamera về thông số cũ, rồi quay lại camera trước đó (có thể là view ortho từ viewpoint)
        perspCamera.fov = sv.fov; perspCamera.near = sv.near; perspCamera.far = sv.far;
        perspCamera.updateProjectionMatrix();
        setActiveCamera(sv.cam);
        sv.cam.position.copy(sv.pos);
        sv.cam.up.copy(sv.up);
        sv.cam.lookAt(sv.target);
        controls.target.copy(sv.target);
      }
      controls.enabled = true;
      controls.update();
      invalidate();
    };

    renderer.setAnimationLoop(() => {
      frameCount++;
      const now = performance.now();
      const delta = now - lastFpsTime;
      if (delta >= 500) {
        if (delta < 3000) {
          const fps = Math.round((frameCount * 1000) / delta);
          if (fpsTextEl) fpsTextEl.textContent = `${fps} FPS`;
          if (fpsDotEl) {
            const color = fps >= 50 ? '#10b981' : fps >= 30 ? '#f59e0b' : '#ef4444';
            fpsDotEl.style.backgroundColor = color;
            fpsDotEl.style.boxShadow = `0 0 6px ${color}`;
            if (fpsTextEl) fpsTextEl.style.color = color;
          }
        }
        frameCount = 0;
        lastFpsTime = now;
      }

      if (fpActive) fpStep(now);

      if (anim) {
        const elapsed = performance.now() - anim.start;
        const t = Math.min(elapsed / anim.duration, 1);
        // easeInOutCubic: siêu mượt theo phong cách Autodesk
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        const curDir = anim.startDir.clone();
        if (anim.totalAngle > 1e-4) {
          curDir.applyAxisAngle(anim.rotAxis, anim.totalAngle * e);
        }
        const curPos = anim.center.clone().addScaledVector(curDir, anim.radius);

        const curUp = new THREE.Vector3();
        if (anim.startUp.dot(anim.targetUp) > 0.999) {
          curUp.copy(anim.targetUp);
        } else if (anim.startUp.dot(anim.targetUp) < -0.999) {
          curUp.copy(anim.startUp).applyAxisAngle(curDir, Math.PI * e).normalize();
        } else {
          curUp.copy(anim.startUp).lerp(anim.targetUp, e).normalize();
        }

        camera.position.copy(curPos);
        camera.up.copy(curUp);
        camera.lookAt(anim.center);
        controls.target.copy(anim.center);
        controls.update();
        dirty = true;

        if (t >= 1) {
          const finalPos = anim.center.clone().addScaledVector(anim.targetDir, anim.radius);
          camera.position.copy(finalPos);
          camera.up.copy(anim.targetUp);
          camera.lookAt(anim.center);
          controls.target.copy(anim.center);
          controls.update();
          anim = null;
        }
      } else if (rollAnim) {
        const elapsed = performance.now() - rollAnim.start;
        const t = Math.min(elapsed / rollAnim.duration, 1);
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        const currentAngle = rollAnim.totalAngle * e;
        const q = new THREE.Quaternion().setFromAxisAngle(rollAnim.axis, currentAngle);
        camera.up.copy(rollAnim.startUp).applyQuaternion(q).normalize();
        camera.lookAt(controls.target);
        controls.update();
        dirty = true;

        if (t >= 1) {
          camera.up.copy(rollAnim.targetUp);
          camera.lookAt(controls.target);
          controls.update();
          rollAnim = null;
        }
      } else {
        controls.update();                       // có damping: phát 'change' khi còn đang trôi
      }

      if (fpActive && miniDirty && !dirty) { miniDirty = false; miniDraw(); }   // pan/zoom minimap: không dựng lại cảnh chính
      if (!dirty) return;
      dirty = false;
      // Giảm độ đậm cạnh khi zoom xa để tránh mảng đen dày đặc, giữ rõ khi soi gần
      const viewDist = camera.position.distanceTo(controls.target);
      const fadeT = THREE.MathUtils.clamp((viewDist - 5) / Math.max(20, c.modelRadius * 0.8), 0, 1);
      const edgeAlpha = THREE.MathUtils.lerp(0.85, 0.45, fadeT);
      for (const l of c.layers.values()) {
        if (l.holder.visible && !l.data.sheet && !l.data.plan) l.model.setEdgeOpacity(edgeAlpha);
      }
      renderer.render(scene, camera);
      measure.updateAll();
      if (fpActive) { miniDirty = false; miniDraw(); }
      cubeNav.syncToCamera(camera);
      const prevClips = renderer.clippingPlanes;
      if (prevClips.length) renderer.clippingPlanes = [];
      cubeNav.render(renderer);
      if (prevClips.length) renderer.clippingPlanes = prevClips;

      const currentAligned = cubeNav.alignedFace;
      if (currentAligned !== lastAlignedFace) {
        lastAlignedFace = currentAligned;
        cbs.current.onFaceAlignedChange?.(currentAligned);
      }
    });

    // Click (không kéo) -> chọn; Ctrl/Shift+Click -> chọn thêm / bỏ chọn; Shift+Drag -> khoanh vùng chọn.
    const dom = renderer.domElement;
    const boxEl = document.createElement('div');
    boxEl.style.cssText = 'position:absolute;pointer-events:none;display:none;z-index:20;border:1.5px solid #ff9800;background:rgba(255,152,0,0.12);';
    el.appendChild(boxEl);

    const raycaster = new THREE.Raycaster();
    (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;   // BVH dừng ở giao điểm đầu
    let down: { x: number; y: number } | null = null;
    let boxSelecting = false;
    const onDown = (e: PointerEvent) => {
      if (performance.now() - lastUIActionTime < 500) {
        down = null;
        return;
      }
      if (anim) anim = null; // Huỷ animation nếu người dùng tương tác chuột
      if (rollAnim) rollAnim = null;
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      if (down && e.shiftKey) {
        const rect = dom.getBoundingClientRect();
        if (!cubeNav.isOver(e.clientX - rect.left, e.clientY - rect.top)) {
          boxSelecting = true;
          controls.enabled = false;
          e.stopPropagation();
        }
      }

      // Thích ứng tốc độ pan khi camera ở rất gần mô hình
      updatePanSpeed();
    };

    const onMove = (e: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (boxSelecting && down) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP_PX) {
          const x0 = down.x - rect.left, y0 = down.y - rect.top;
          boxEl.style.display = 'block';
          boxEl.style.left = `${Math.min(x0, x)}px`;
          boxEl.style.top = `${Math.min(y0, y)}px`;
          boxEl.style.width = `${Math.abs(x - x0)}px`;
          boxEl.style.height = `${Math.abs(y - y0)}px`;
          boxEl.style.borderStyle = e.clientX >= down.x ? 'solid' : 'dashed';
        }
        return;
      }

      if (cubeNav.isOver(x, y)) {
        cubeNav.setHover(cubeNav.pick(x, y));
        invalidate();
        dom.style.cursor = 'pointer';
        return;
      } else if (cubeNav.isHovering) {
        cubeNav.setHover(null);
        invalidate();
        dom.style.cursor = measure.isArmed ? 'crosshair' : '';
      }

      lastHoverPos = { x, y };
      if (
        measure.isArmed &&
        !interacting &&
        e.buttons === 0 &&
        !anim &&
        !rollAnim &&
        performance.now() >= measureCooldownUntil
      ) {
        measure.handleMove(x, y);
      }
    };
    const onLeave = () => {
      lastHoverPos = null;
      clearMeasureResumeTimer();
      if (measure.isArmed) measure.handleLeave();
    };
    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerleave', onLeave);

    const onUp = (e: PointerEvent) => {
      if (performance.now() - lastUIActionTime < 500 || anim || rollAnim) {
        down = null;
        if (boxSelecting) { boxSelecting = false; controls.enabled = true; boxEl.style.display = 'none'; }
        return;
      }
      const d = down;
      down = null;
      const wasBox = boxSelecting;
      if (wasBox) {
        boxSelecting = false;
        controls.enabled = true;
        boxEl.style.display = 'none';
      }
      if (!d || e.button !== 0) return;

      const rect = dom.getBoundingClientRect();
      const dragDist = Math.hypot(e.clientX - d.x, e.clientY - d.y);
      if (wasBox && dragDist > CLICK_SLOP_PX) {
        const x0 = Math.min(d.x, e.clientX) - rect.left, x1 = Math.max(d.x, e.clientX) - rect.left;
        const y0 = Math.min(d.y, e.clientY) - rect.top, y1 = Math.max(d.y, e.clientY) - rect.top;
        const ndcX0 = (x0 / rect.width) * 2 - 1, ndcX1 = (x1 / rect.width) * 2 - 1;
        const ndcY0 = -(y1 / rect.height) * 2 + 1, ndcY1 = -(y0 / rect.height) * 2 + 1;
        const crossing = e.clientX < d.x;
        const additive = e.ctrlKey || e.metaKey;
        c.world.updateMatrixWorld(true);
        const projScreen = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const mvp = new THREE.Matrix4();
        const invM = new THREE.Matrix4();
        const clipPlanes = c.renderer.clippingPlanes;
        for (const l of c.layers.values()) {
          if (!l.holder.visible) { if (!additive) l.selection.select(null); continue; }
          mvp.multiplyMatrices(projScreen, l.model.group.matrixWorld);
          const localPlanes = clipPlanes.length
            ? (invM.copy(l.model.group.matrixWorld).invert(), clipPlanes.map(p => p.clone().applyMatrix4(invM)))
            : [];
          const ids = l.selection.boxSelect(ndcX0, ndcY0, ndcX1, ndcY1, mvp, crossing, localPlanes);
          l.selection.selectMany(ids, additive);
        }
        reportSelection();
        return;
      }
      if (dragDist > CLICK_SLOP_PX) return;

      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      // Click vào ViewCube để xoay camera mượt mà
      if (cubeNav.isOver(x, y)) {
        const elemUnder = document.elementFromPoint(e.clientX, e.clientY);
        if (elemUnder && elemUnder.closest('.viewcube-overlay-container')) {
          return;
        }
        const hit = cubeNav.pick(x, y);
        if (hit) {
          snapView(hit.userData.dir);
        }
        return;
      }

      if (measure.isArmed) {
        clearMeasureResumeTimer();
        measure.handleClick(x, y, 1);
        return;
      }
      measure.clearSelection();

      raycaster.setFromCamera(new THREE.Vector2(
        ((x) / rect.width) * 2 - 1, -((y) / rect.height) * 2 + 1), camera);
      const clipPlanes = c.renderer.clippingPlanes;
      (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = !clipPlanes.length;
      let best: { l: LayerState; id: number; distance: number } | null = null;
      for (const l of c.layers.values()) {
        if (!l.holder.visible) continue;
        const h = l.selection.hitTest(raycaster, clipPlanes);
        if (h && (!best || h.distance < best.distance)) best = { l, ...h };
      }
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        if (best) toggleIn(best.l, best.id);
      } else {
        selectIn(best?.l ?? null, best?.id ?? null);
      }
    };
    const onDblClick = (e: MouseEvent) => {
      if (!measure.isArmed) return;
      const rect = dom.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (cubeNav.isOver(x, y)) return;
      measure.handleClick(x, y, 2);
    };
    dom.addEventListener('pointerdown', onDown, { capture: true });
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('dblclick', onDblClick);

    // Zoom theo con trỏ chuột chuẩn CAD/BIM: raycast tới bề mặt dưới chuột, zoom mượt mà,
    // tự động cập nhật tiêu cự (target) và cho phép đi xuyên qua tường/vỏ ống khi đã vào sát.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (fpActive) return; // 1st Person: không zoom, di chuyển bằng WASD
      if (anim) anim = null;
      if (rollAnim) rollAnim = null;
      beginInteraction(150);

      const rect = dom.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const mouseX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const mouseY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(new THREE.Vector2(mouseX, mouseY), camera);

      let hitDist: number | null = null;
      let hitPoint: THREE.Vector3 | null = null;
      const clipPlanes = c.renderer.clippingPlanes;
      (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = !clipPlanes.length;
      for (const l of c.layers.values()) {
        if (!l.holder.visible) continue;
        const h = l.selection.hitTest(raycaster, clipPlanes);
        if (h && (hitDist === null || h.distance < hitDist)) {
          hitDist = h.distance;
          if (h.point) hitPoint = h.point.clone();
        }
      }

      const isZoomIn = e.deltaY < 0;
      const zoomFactor = Math.min(Math.max(Math.abs(e.deltaY) / 100, 0.1), 2.0);
      if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
        const scale = Math.pow(1.15, zoomFactor);
        const o = camera as THREE.OrthographicCamera;
        const oldZoom = o.zoom;
        o.zoom = THREE.MathUtils.clamp(oldZoom * (isZoomIn ? scale : 1 / scale), 0.001, 1000);
        // zoom bám theo con trỏ: giữ điểm dưới chuột đứng yên trên màn hình
        const k = o.zoom / oldZoom;
        if (k !== 1) {
          const rightV = new THREE.Vector3().setFromMatrixColumn(o.matrixWorld, 0).normalize();
          const upV = new THREE.Vector3().setFromMatrixColumn(o.matrixWorld, 1).normalize();
          const shift = rightV.multiplyScalar(mouseX * (o.right - o.left) / 2 / oldZoom)
            .add(upV.multiplyScalar(mouseY * (o.top - o.bottom) / 2 / oldZoom))
            .multiplyScalar(1 - 1 / k);
          o.position.add(shift);
          controls.target.add(shift);
        }
        o.updateProjectionMatrix();
        controls.update();
        invalidate();
        return;
      }
      const rayDir = raycaster.ray.direction.clone().normalize();
      const forward = camera.getWorldDirection(new THREE.Vector3()).normalize();
      const s = Math.max(0.01, c.modelRadius);
      const throughDist = Math.min(0.15, s * 0.05);
      const minFocalDist = Math.min(0.5, s * 0.15);
      const pushTargetDist = Math.min(1.5, s * 0.5);
      const skyMinDist = Math.min(1.0, s * 0.3);
      const skyMaxDist = Math.max(10.0, s * 2.0);

      if (hitDist !== null && hitPoint !== null) {
        if (isZoomIn) {
          if (hitDist > throughDist) {
            const step = Math.min(hitDist * 0.25 * zoomFactor, hitDist - throughDist * 0.15);
            camera.position.addScaledVector(rayDir, step);
            const newFocalDist = Math.max(minFocalDist, hitDist - step);
            controls.target.copy(camera.position).addScaledVector(forward, newFocalDist);
          } else {
            // Đã sát bề mặt mà người dùng vẫn muốn zoom tới -> cho phép xuyên qua để vào trong ống/phòng
            const step = Math.max(throughDist, hitDist * 0.5) * zoomFactor;
            camera.position.addScaledVector(rayDir, step);
            controls.target.copy(camera.position).addScaledVector(forward, pushTargetDist);
          }
        } else {
          const step = Math.max(hitDist * 0.25 * zoomFactor, throughDist);
          camera.position.addScaledVector(rayDir, -step);
          const targetDist = camera.position.distanceTo(controls.target);
          if (targetDist < pushTargetDist * 0.65) {
            controls.target.copy(camera.position).addScaledVector(forward, pushTargetDist);
          }
        }
      } else {
        // Vùng trời / không gian trống: tịnh tiến cả camera và target theo hướng tia chuột
        const curDist = camera.position.distanceTo(controls.target);
        const effectiveDist = Math.max(skyMinDist, Math.min(curDist, skyMaxDist));
        const step = effectiveDist * 0.2 * zoomFactor;
        if (isZoomIn) {
          camera.position.addScaledVector(rayDir, step);
          controls.target.addScaledVector(rayDir, step);
        } else {
          camera.position.addScaledVector(rayDir, -step);
          controls.target.addScaledVector(rayDir, -step);
        }
      }

      // Giữ panSpeed luôn nhạy khi khoảng cách tiêu cự gần
      updatePanSpeed();
      const newDist = camera.position.distanceTo(controls.target);

      // Dynamic Near Plane: giữ Early-Z khi nhìn xa và hạ xuống khi soi cận cảnh
      const approxDist = hitDist !== null ? (isZoomIn ? Math.max(throughDist * 0.25, hitDist * 0.75) : hitDist) : newDist;
      updateCameraNear(approxDist);

      controls.update();
      invalidate();
    };
    dom.addEventListener('wheel', onWheel, { passive: false, capture: true });

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (measure.handleKeyDown(e)) return;
      const h = handleRef.current;
      if (e.key === 'Escape') h.clearSelection();
      else if (e.key === 'h' || e.key === 'H') e.shiftKey ? h.showAll() : h.hideSelected();
      else if (e.key === 'i' || e.key === 'I') h.isolateSelected();
      else if (e.key === 'f' || e.key === 'F') h.fitToView?.();
    };
    window.addEventListener('keydown', onKey);

    ctx.current = c;
    // Hook gỡ lỗi (chỉ dev): điều khiển camera / chọn object từ console
    if (import.meta.env.DEV) (window as unknown as { __viewer?: unknown }).__viewer = c;
    return () => {
      if (idleTimer != null) clearTimeout(idleTimer);
      clearMeasureResumeTimer();
      renderer.setAnimationLoop(null);
      ro.disconnect();
      window.removeEventListener('keydown', onKey);
      dom.removeEventListener('pointerdown', onDown, { capture: true } as EventListenerOptions);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('dblclick', onDblClick);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerleave', onLeave);
      if (boxEl.parentNode) boxEl.parentNode.removeChild(boxEl);
      dom.removeEventListener('wheel', onWheel, { capture: true } as EventListenerOptions);
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('end', onControlsEnd);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      c.firstPerson.exit();
      measure.dispose();
      cubeNav.dispose();
      clearCaps();
      envTex.dispose(); pmrem.dispose();
      for (const l of c.layers.values()) { l.selection.dispose(); l.model.dispose(); }
      renderer.dispose();
      el.removeChild(dom);
      ctx.current = null;
    };
  }, []);

  // handle dùng trong phím tắt (đọc qua ref để không phụ thuộc vòng đời effect)
  const handleRef = useRef<ViewerHandle>(null as unknown as ViewerHandle);
  handleRef.current = {
    hideSelected: () => {
      const c = ctx.current;
      if (!c) return;
      for (const l of c.layers.values()) l.selection.hideSelected();
    },
    isolateSelected: () => {
      const c = ctx.current;
      if (!c) return;
      const hasSel = [...c.layers.values()].some(l => l.selection.selectedIds.size > 0);
      if (!hasSel) return;
      for (const l of c.layers.values()) {
        if (l.selection.selectedIds.size > 0) l.selection.isolateSelected();
        else l.model.isolate(new Set());
      }
      reportHidden();
      c.invalidate();
    },
    showAll: () => { const c = ctx.current; if (c) for (const l of c.layers.values()) l.selection.showAll(); },
    clearSelection: () => selectIn(null, null),
    fillSelected: color => {
      const c = ctx.current;
      if (!c) return;
      for (const l of c.layers.values()) l.selection.setSelectedColor(color);
    },
    clearSelectedColor: () => {
      const c = ctx.current;
      if (!c) return;
      for (const l of c.layers.values()) l.selection.setSelectedColor(null);
    },
    clearAllColors: () => {
      const c = ctx.current;
      if (!c) return;
      for (const l of c.layers.values()) l.selection.clearAllColors();
    },
    finishMeasure: () => {
      ctx.current?.measure.finishActive(true);
    },
    deleteSelectedMeasure: () => {
      ctx.current?.measure.deleteSelected();
    },
    clearAllMeasures: () => {
      ctx.current?.measure.clearAll();
    },
    fitToView: () => {
      const c = ctx.current;
      if (!c) return;
      const box = new THREE.Box3();
      for (const l of c.layers.values()) {
        if (l.holder.visible) box.expandByObject(l.holder);
      }
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const r = Math.max(size.x, size.y, size.z) || 1;
      const center = box.getCenter(new THREE.Vector3());
      c.modelRadius = r;
      c.controls.target.copy(center);
      c.camera.position.set(center.x + r * 0.55, center.y + r * 0.75, center.z + r * 0.75);
      applyCameraRange(c, c.camera, r, true);
      c.controls.update();
      c.invalidate();
    },
    home: () => {
      const c = ctx.current;
      if (!c) return;
      c.snapView(new THREE.Vector3(1, 1, 1).normalize());
    },
    stepView: dir => {
      ctx.current?.stepView(dir);
    },
    rollView: dir => {
      ctx.current?.rollView(dir);
    },
    setOrientation: dir => {
      const c = ctx.current;
      if (!c) return;
      let targetDir = new THREE.Vector3(1, 1, 1).normalize();
      switch (dir) {
        case 'top': targetDir = new THREE.Vector3(0, 1, 0); break;
        case 'bottom': targetDir = new THREE.Vector3(0, -1, 0); break;
        case 'front': targetDir = new THREE.Vector3(0, 0, 1); break;
        case 'back': targetDir = new THREE.Vector3(0, 0, -1); break;
        case 'right': targetDir = new THREE.Vector3(1, 0, 0); break;
        case 'left': targetDir = new THREE.Vector3(-1, 0, 0); break;
        case 'iso':
        default:
          targetDir = new THREE.Vector3(1, 1, 1).normalize();
          break;
      }
      c.snapView(targetDir);
    },
    selectEntity: (key, id) => {
      const c = ctx.current;
      if (!c) return;
      const l = c.layers.get(key);
      if (l) selectIn(l, id);
    },
    applyViewpoint: vp => {
      const c = ctx.current;
      if (!c) return;
      c.world.updateMatrixWorld(true);
      const toWorld = (p: { x: number; y: number; z: number }) =>
        new THREE.Vector3(p.x / 1000, p.y / 1000, p.z / 1000).applyMatrix4(c.world.matrixWorld);
      const toWorldDir = (v: { x: number; y: number; z: number }) =>
        new THREE.Vector3(v.x, v.y, v.z).applyQuaternion(c.world.quaternion).normalize();
      const resolveTarget = (vpPos: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, eye: THREE.Vector3) => {
        const len = Math.hypot(dir.x, dir.y, dir.z);
        const diff = Math.hypot(dir.x - vpPos.x, dir.y - vpPos.y, dir.z - vpPos.z);
        if (len > 10 && diff > 10) return toWorld(dir);
        return eye.clone().addScaledVector(toWorldDir(dir), Math.max(1, c.modelRadius));
      };

      c.renderer.clippingPlanes = (vp.clipping_planes ?? []).map(cp =>
        new THREE.Plane().setFromNormalAndCoplanarPoint(toWorldDir(cp.direction), toWorld(cp.location)),
      );
      c.updateSectionCaps();

      if (vp.orthogonal_camera) {
        const oc = vp.orthogonal_camera;
        c.setActiveCamera(c.orthoCamera);
        const eye = toWorld(oc.view_point);
        const target = resolveTarget(oc.view_point, oc.direction, eye);
        const up = toWorldDir(oc.up_vector);
        const aspect = c.size[0] / Math.max(1, c.size[1]);
        const halfH = (oc.field_height || oc.field_width || 10000) / 2000;
        const halfW = halfH * aspect;
        c.orthoCamera.left = -halfW;
        c.orthoCamera.right = halfW;
        c.orthoCamera.top = halfH;
        c.orthoCamera.bottom = -halfH;
        c.orthoCamera.zoom = 1;
        c.orthoCamera.near = -Math.max(1000, c.modelRadius * 20);
        c.orthoCamera.far = Math.max(10000, c.modelRadius * 50);
        c.orthoCamera.position.copy(eye);
        c.orthoCamera.up.copy(up);
        c.orthoCamera.lookAt(target);
        c.orthoCamera.updateProjectionMatrix();
        c.controls.target.copy(target);
        c.controls.update();
        c.invalidate();
      } else if (vp.perspective_camera) {
        const pc = vp.perspective_camera;
        c.setActiveCamera(c.perspCamera);
        const eye = toWorld(pc.view_point);
        const target = resolveTarget(pc.view_point, pc.direction, eye);
        const up = toWorldDir(pc.up_vector);
        c.perspCamera.fov = pc.field_of_view || 40;
        c.perspCamera.near = Math.min(0.25, Math.max(0.001, c.modelRadius * 0.02));
        c.perspCamera.far = Math.max(c.modelRadius * 50, 10000);
        c.perspCamera.position.copy(eye);
        c.perspCamera.up.copy(up);
        c.perspCamera.lookAt(target);
        c.perspCamera.updateProjectionMatrix();
        c.controls.target.copy(target);
        c.controls.update();
        c.invalidate();
      }
    },
  };

  // --- tương phản (bộ lọc trên canvas: áp lên cả cạnh/kính, không cần dựng lại cảnh)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.renderer.domElement.style.filter = contrast === 1 ? '' : `contrast(${contrast})`;
  }, [contrast]);

  // --- nền
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.scene.background = new THREE.Color(light ? 0xffffff : 0x1b1e24);
    c.invalidate();
  }, [light]);

  // --- đồng bộ layer: tạo / thay / gỡ SceneModel theo (key, data); cập nhật hiện/ẩn
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    const wanted = new Map(layers.map(l => [l.key, l]));
    // còn giữ lại layer nào từ trước không? Không (mở file mới thay toàn bộ) -> đặt lại gốc + camera theo file mới.
    // Có (thêm file chồng, dựng lại lưới khi đổi tùy chọn) -> giữ nguyên gốc và camera.
    const keepsAny = [...c.layers.keys()].some(k => wanted.has(k));
    let changed = false;

    for (const [key, st] of c.layers) {
      const w = wanted.get(key);
      if (w && w.data === st.data) continue;
      // bị gỡ hoặc dựng lại lưới (đổi tùy chọn kính / màu debug)
      if (c.active === st) { c.active = null; cbs.current.onSelect?.(null); }
      c.world.remove(st.holder);
      st.selection.dispose();
      st.model.dispose();
      c.layers.delete(key);
      changed = true;
    }
    if (!keepsAny) { c.anchored = false; c.world.position.set(0, 0, 0); setSheetControls(c, false); }

    for (const l of layers) {
      if (c.layers.has(l.key)) continue;
      const s = l.unitMM / 1000;               // số mét của 1 đơn vị file
      const model = new SceneModel(l.data);
      const holder = new THREE.Group();
      holder.scale.setScalar(s);
      holder.add(model.group);
      c.world.add(holder);
      const st: LayerState = { key: l.key, name: l.name, data: l.data, holder, model, selection: null as unknown as SelectionController };
      st.selection = new SelectionController(model, {
        onSelect: () => reportSelection(),
        onHiddenChange: () => reportHidden(),
        invalidate: c.invalidate,
      }, s);
      st.selection.setResolution(...c.size);
      model.setEdgesVisible(edges);
      c.layers.set(l.key, st);
      changed = true;

      // kích thước của riêng layer (m), theo trục file: Box3 trong hệ `world` rồi đổi (x, z, y) -> (dài, rộng, cao)
      c.world.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(holder);
      const size = box.getSize(new THREE.Vector3());
      cbs.current.onLayerSize?.(l.key, [size.x, size.z, size.y]);

      if (!c.anchored) {
        // Layer đầu tiên quyết định gốc chung (các file chồng sau giữ nguyên toạ độ dự án) và vị trí camera
        const center = box.getCenter(new THREE.Vector3());
        c.world.position.sub(center);
        const r = Math.max(size.x, size.y, size.z) || 1;
        c.modelRadius = r;
        // file bản vẽ (sheet): nhìn thẳng từ trên xuống, trục Y của giấy hướng lên màn hình (y file = −z Three)
        if (l.data.sheet || l.data.plan) { c.camera.position.set(0, r * 1.1, r * 0.002); setSheetControls(c, true); }
        else c.camera.position.set(r * .55, r * .75, r * .75);
        applyCameraRange(c, c.camera, r, true);
        c.controls.target.set(0, 0, 0);
        c.controls.maxDistance = Math.max(r * 20, 5000);
        c.controls.minDistance = Math.min(0.01, Math.max(0.0005, r * 0.001));
        c.controls.update();
        c.anchored = true;
      }
      c.world.updateMatrixWorld(true);         // mesh con tắt matrixAutoUpdate nên phải cập nhật tường minh
      if (!isLowMemoryDevice()) model.warmBvh();   // điện thoại: BVH dựng lúc chọn lần đầu (dựng sẵn cho file lớn tốn thêm trăm MB RAM)
    }
    for (const l of layers) {
      const st = c.layers.get(l.key);
      if (st && st.holder.visible !== l.visible) {
        st.holder.visible = l.visible;
        if (!l.visible && c.active === st) selectIn(null, null);
        changed = true;
      }
    }
    if (changed) { reportHidden(); c.invalidate(); }
  }, [layers, edges]);

  // --- tô sáng cả model của file được chọn tên
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    for (const l of c.layers.values()) l.model.setHighlight(l.key === highlightKey);
    c.invalidate();
  }, [highlightKey, layers]);

  // --- cạnh
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    for (const l of c.layers.values()) l.model.setEdgesVisible(edges);
    c.invalidate();
  }, [edges]);

  // --- điều khiển tương tác (Orbit / Pan / Zoom tách riêng chuẩn Autodesk)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    const dom = c.renderer.domElement;
    if (navCommand === 'pan') {
      c.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
      dom.style.cursor = 'grab';
    } else if (navCommand === 'zoom') {
      c.controls.mouseButtons = { LEFT: THREE.MOUSE.DOLLY, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.controls.touches = { ONE: THREE.TOUCH.DOLLY_PAN, TWO: THREE.TOUCH.DOLLY_PAN };
      dom.style.cursor = 'zoom-in';
    } else if (navCommand === 'measure') {
      c.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      dom.style.cursor = 'crosshair';
    } else {
      c.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      dom.style.cursor = 'default';
    }
    if (firstPerson) {
      if (navCommand !== 'measure') dom.style.cursor = 'grab';
    }
    if (navCommand === 'measure') {
      c.measure.activate();
    } else {
      c.measure.deactivate();
    }
    // Zoom chuột con lăn luôn dùng chung được
    c.controls.enableZoom = true;
  }, [navCommand, firstPerson]);

  // --- 1st Person (camera perspective, đi bộ) — độc lập với công cụ đang chọn nên đo được khi đang đi
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (firstPerson) c.firstPerson.enter(); else c.firstPerson.exit();
  }, [firstPerson]);

  // --- đơn vị & độ chính xác thước đo
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.measure.setUnit(measureUnit);
    c.measure.setPrecision(measurePrecision);
  }, [measureUnit, measurePrecision]);

  // --- mặt phẳng cắt (Section Cut)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (!sectionType) {
      c.renderer.clippingPlanes = [];
    } else {
      const normal = sectionType === 'x' ? new THREE.Vector3(-1, 0, 0)
        : sectionType === 'y' ? new THREE.Vector3(0, -1, 0)
          : new THREE.Vector3(0, 0, -1);
      c.renderer.clippingPlanes = [new THREE.Plane(normal, 0)];
    }
    c.updateSectionCaps();
    c.invalidate();
  }, [sectionType]);

  return (
    <div ref={mountRef} className="viewer">
      <div
        ref={measureLayerRef}
        id="measure-markup-layer"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 12 }}
      />
      <div className="viewer-fps-badge" title="Tốc độ khung hình (FPS)">
        <span ref={fpsDotRef} className="fps-dot" />
        <span ref={fpsRef} className="fps-value">-- FPS</span>
      </div>
    </div>
  );
});

export default Viewer;
