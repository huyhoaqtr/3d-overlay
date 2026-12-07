import type * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SceneModel, SelectionController, SelectionStyle } from '../vsfx';
import type { MeshData, SelectionInfo, Vec3 } from '../vsfx';
import type { CubeNavigator } from '../viewport/cubeNavigator';
import type { AxisGizmo } from '../viewport/axisGizmo';
import type { FpsMeter } from '../viewport/fpsMeter';
import type { OverlayPosition } from '../viewport/overlayPosition';
import type { NavCommand, SectionType } from '../types/nav';
import type { Viewpoint } from '../types/viewpoint';
import type { MeasureManager, MeasurePrecision, MeasureState, MeasureUnit } from '../measure/measureManager';
import type { FirstPersonController } from './firstPerson/controller';
import type { SectionTool } from './section/sectionTool';
import type { ExplodeTool } from './explode';
import type { CursorManager } from './cursors';
import type { ModifyTool } from './modify/modifyTool';

export type ModifyMode = 'translate' | 'rotate' | 'scale';

/** Đảo chiều xoay góc nhìn khi kéo chuột ở chế độ First Person (`true` = đảo cả ngang/dọc; mặc định `false`). */
export type FirstPersonInvertLook = boolean | { x?: boolean; y?: boolean };

/** Tuỳ chọn tối ưu hiệu năng khi điều hướng (orbit / pan / zoom / 1st person) cho model lớn. */
export interface PerformanceOptions {
  /** Hạ tạm DPR (pixel ratio) khi đang điều hướng để giảm tải GPU trên màn hình độ phân giải cao. */
  dynamicResolution?: boolean;
  /** DPR mục tiêu khi đang điều hướng (mặc định 1). */
  interactingPixelRatio?: number;
  /** Ẩn tạm các chunk / nhóm instance có kích thước chiếu lên màn hình nhỏ hơn ngưỡng px khi đang điều hướng. */
  smallFeatureCulling?: boolean;
  /** Ngưỡng kích thước màn hình (px) cho small-feature culling (mặc định 3). */
  smallFeatureMinPx?: number;
  /** Ẩn tạm đường viền cạnh (edges) khi đang điều hướng để giảm ~50% draw call. */
  hideEdgesOnInteract?: boolean;
  /** Tự động điều chỉnh mức chi tiết theo ngân sách thời gian mỗi frame (`frameBudgetMs`) và hiện dần lại khi dừng. */
  progressiveRendering?: boolean;
  /** Ngân sách thời gian mục tiêu mỗi khung hình (ms) khi bật progressiveRendering (mặc định 16). */
  frameBudgetMs?: number;
  /** Sắp xếp vẽ vật liệu đục từ gần tới xa để tận dụng Early-Z trên GPU. */
  frontToBackSort?: boolean;
  /** Chuyển các nhóm `InstancedMesh` có mẫu phức tạp ở xa camera sang hộp bao đơn giản (12 tam giác). */
  instancedLod?: boolean;
  /** Ngưỡng kích thước màn hình (px) cho của 1 instance để chuyển sang LOD hộp bao (mặc định 24). */
  instancedLodPx?: number;
  /** Bật WebGL2 Hardware Occlusion Culling (ẩn các chunk bị che khuất hoàn toàn sau tường). */
  occlusionCulling?: boolean;
}

export const DEFAULT_PERFORMANCE_OPTIONS: Required<PerformanceOptions> = {
  dynamicResolution: false,
  interactingPixelRatio: 1,
  smallFeatureCulling: false,
  smallFeatureMinPx: 3,
  hideEdgesOnInteract: false,
  progressiveRendering: true,
  frameBudgetMs: 16,
  frontToBackSort: false,
  instancedLod: false,
  instancedLodPx: 24,
  occlusionCulling: false,
};
export interface ModifyChange {
  kind: 'transform' | 'duplicate' | 'delete';
  layerKey: number;
  handle: string;
  sourceHandle: string;
  name: string;
  /** Ma trận biến đổi delta 4×4 (column-major, hệ Three.js Z-up, mét) so với vị trí gốc ban đầu (chỉ gồm tịnh tiến + xoay). */
  matrix?: number[];
  /** Tỷ lệ Scale [sx, sy, sz] theo hệ local của đối tượng quanh `initCenter` (chỉ có khi khác [1, 1, 1]). */
  scale?: [number, number, number];
  /** Tâm ban đầu [x, y, z] của đối tượng trong không gian world (mét) để làm gốc Scale. */
  initCenter?: [number, number, number];
}

export interface ModifyState {
  active: boolean;
  mode: ModifyMode;
  selectedCount: number;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  canUndo: boolean;
  canRedo: boolean;
  hasEdits: boolean;
}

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

/** Ảnh chụp camera dùng để đồng bộ giữa 2 khung nhìn trong chế độ Compare. */
export interface CameraSnapshot {
  pos: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  zoom: number;
  isOrtho: boolean;
  orthoHalf: number;
}

/** Lệnh chọn/ẩn/điều hướng/đo/viewpoint của khung nhìn (`VsfxViewer` và ref của `<Viewer>` React). */
export interface ViewerHandle {
  hideSelected(): void;
  isolateSelected(): void;
  showAll(): void;
  clearSelection(): void;
  /** giữ hướng nhìn, căn vừa khung toàn bộ mô hình đang hiện */
  fitToView?(): void;
  /** giữ hướng nhìn, căn vừa khung các đối tượng đang chọn; không chọn gì thì bỏ qua (trả `false`) */
  zoomToSelection?(): boolean;
  home?(): void;
  setOrientation?(dir: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso'): void;
  stepView?(dir: 'up' | 'down' | 'left' | 'right'): void;
  rollView?(dir: 'ccw' | 'cw'): void;
  selectEntity?(key: number, entityId: number): void;
  selectEntities?(key: number, entityIds: number[]): void;
  hideEntities?(key: number, entityIds: number[]): void;
  showEntities?(key: number, entityIds: number[]): void;
  applyViewpoint?(vp: Viewpoint, unitMM?: number): void;
  captureViewpoint?(description?: string): Viewpoint | null;
  getCameraSnapshot?(): CameraSnapshot | null;
  applyCameraSnapshot?(snap: CameraSnapshot): void;
  fillSelected?(color: number): void;
  clearSelectedColor?(): void;
  clearAllColors?(): void;
  finishMeasure?(): void;
  deleteSelectedMeasure?(): void;
  clearAllMeasures?(): void;
  /** xoá mọi công cụ/hành động đang bật trong khung nhìn: số đo, mặt phẳng cắt, đối tượng đang chọn (dùng khi đổi model) */
  resetTools?(): void;
  setModifyMode?(mode: ModifyMode): void;
  setModifyNav?(nav: 'orbit' | 'pan' | 'zoom' | null): void;
  setModifyPosition?(x: number, y: number, z: number): void;
  setModifyRotation?(rx: number, ry: number, rz: number): void;
  setModifyScale?(sx: number, sy: number, sz: number): void;
  duplicateSelected?(): void;
  deleteSelectedEntities?(): void;
  modifyUndo?(): void;
  modifyRedo?(): void;
  clearModifyChanges?(): void;
  getModifyChanges?(): ModifyChange[];
  setPerformanceOptions?(opts: PerformanceOptions): void;
  /** đặt hệ số tốc độ zoom (1 = mặc định) */
  setZoomSpeed?(speed: number): void;
  /** đảo chiều xoay góc nhìn khi kéo chuột ở chế độ First Person (mặc định `false`) */
  setFirstPersonInvertLook?(invert: FirstPersonInvertLook): void;
}

/** Props của component `<Viewer>` (`vsfx-viewer/react`). */
export interface ViewerProps {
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
  /** mức bung 0..1 (slider Explode) */
  explode?: number;
  /** ẩn ViewCube (bản vẽ 2D) */
  hideCube?: boolean;
  /** hiện nút quanh ViewCube: mũi tên sang mặt kề + xoay 90° (mặc định true) */
  viewCubeControls?: boolean;
  /** hiện đồng hồ FPS góc dưới-phải (mặc định true) */
  showFps?: boolean;
  /** hiện hệ trục XYZ góc dưới-trái (mặc định true) */
  showAxes?: boolean;
  /** vị trí ViewCube: góc + khoảng cách px (mặc định `{ corner: 'top-right', x: 12, y: 12 }`) */
  cubePosition?: OverlayPosition;
  /** vị trí đồng hồ FPS (mặc định `{ corner: 'bottom-right', x: 28 (18 khi khung ≤ 768 px), y: 60 }`) */
  fpsPosition?: OverlayPosition;
  /** vị trí hệ trục XYZ, ô 156×156 px (mặc định `{ corner: 'bottom-left', x: 16, y: 10 }`) */
  axesPosition?: OverlayPosition;
  /** màu highlight đối tượng đang chọn: `{ fillColor, fillOpacity, edgeColor }` (mặc định cam '#ff9800', phủ 0.35) */
  selectionStyle?: SelectionStyle;
  /** tuỳ chọn tối ưu hiệu năng khi điều hướng model lớn */
  performance?: PerformanceOptions;
  /** hệ số tốc độ zoom (1 = mặc định) */
  zoomSpeed?: number;
  /** đảo chiều xoay góc nhìn khi kéo chuột ở chế độ First Person (mặc định `false`) */
  firstPersonInvertLook?: FirstPersonInvertLook;
  measureUnit?: MeasureUnit;
  measurePrecision?: MeasurePrecision;
  /** kích thước (m) của từng layer, theo trục file (dài, rộng, cao) */
  onLayerSize?: (key: number, size: Vec3) => void;
  onSelect?: (info: SelectionInfo | null) => void;
  onHiddenChange?: (hasHidden: boolean) => void;
  onFaceAlignedChange?: (face: string | null) => void;
  onMeasureStateChange?: (state: MeasureState) => void;
  onCameraSync?: (snap: CameraSnapshot) => void;
  onModifyStateChange?: (state: ModifyState) => void;
}

/** Callback sự kiện của khung nhìn (chọn, ẩn, kích thước layer, đo, đồng bộ camera). */
export interface ViewerCallbacks {
  onSelect?: ViewerProps['onSelect'];
  onHiddenChange?: ViewerProps['onHiddenChange'];
  onLayerSize?: ViewerProps['onLayerSize'];
  onFaceAlignedChange?: ViewerProps['onFaceAlignedChange'];
  onMeasureStateChange?: ViewerProps['onMeasureStateChange'];
  onCameraSync?: ViewerProps['onCameraSync'];
  onModifyStateChange?: ViewerProps['onModifyStateChange'];
}

export interface LayerState {
  key: number;
  name: string;
  data: MeshData;
  /** nhóm scale đơn vị file -> mét, nằm trong `world` */
  holder: THREE.Group;
  model: SceneModel;
  selection: SelectionController;
}

export type ViewerCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

/** Đích tịnh tiến / zoom của hoạt ảnh góc nhìn, chạy song song với phần xoay (Home, Fit). */
export interface ViewAnimTarget {
  /** tâm nhìn cuối (target của OrbitControls) */
  center: THREE.Vector3;
  /** khoảng cách camera – tâm cuối */
  radius: number;
  /** ortho: nửa chiều cao khung nhìn cuối (zoom về 1); bỏ qua nếu camera là perspective */
  orthoHalf?: number;
  /** gọi một lần khi hoạt ảnh kết thúc (đặt near/far, bán kính mô hình…) */
  finish?: () => void;
}

/** Hoạt ảnh xoay camera tới một hướng nhìn (ViewCube, Home, Fit…), tuỳ chọn kèm dời tâm / đổi khoảng cách / zoom. */
export interface ViewAnim {
  to?: ViewAnimTarget;
  /** ortho: nửa chiều cao hiệu dụng (top / zoom) lúc bắt đầu */
  fromOrtho?: number;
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

/** Hoạt ảnh lăn camera quanh trục nhìn (nút xoay 90° của ViewCube). */
export interface RollAnim {
  start: number;
  duration: number;
  axis: THREE.Vector3;
  startUp: THREE.Vector3;
  targetUp: THREE.Vector3;
  totalAngle: number;
}

/** Trạng thái thay đổi liên tục, dùng chung giữa các module của engine. */
export interface ViewerState {
  /** cần vẽ lại khung hình kế tiếp (render-on-demand) */
  dirty: boolean;
  anim: ViewAnim | null;
  rollAnim: RollAnim | null;
  /** thời điểm thao tác UI gần nhất (chặn click lọt từ nút/ViewCube xuống canvas) */
  lastUIActionTime: number;
  /** đang ở chế độ 1st Person */
  fpActive: boolean;
  /** hệ số co kích thước người/tốc độ của 1st Person theo cỡ model (1 = cỡ công trình thật, nhỏ hơn cho vật thể bé) */
  fpScale: number;
  /** bỏ qua phát sự kiện onCameraSync ở khung hình kế tiếp (tránh vòng lặp khi nhận sync từ khung nhìn khác) */
  suppressCameraSync?: boolean;
  /** thời gian render (ms) của khung hình gần nhất */
  lastRenderMs?: number;
}

export interface ViewerLights {
  ambient: THREE.AmbientLight;
  main: THREE.DirectionalLight;
}

/** Ngữ cảnh dùng chung của engine: mọi module nhận `c` này thay vì dùng biến cục bộ trong một closure khổng lồ. */
export interface ViewerContext {
  /** phần tử DOM chứa canvas + các lớp phủ */
  el: HTMLDivElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: ViewerCamera;
  perspCamera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  lights: ViewerLights;
  setActiveCamera: (cam: ViewerCamera) => void;
  /** gọi sau khi đổi camera đang dùng (lớp ngoài cần biết camera hiện tại) */
  onCameraChange?: (cam: ViewerCamera) => void;
  controls: OrbitControls;
  invalidate: () => void;
  state: ViewerState;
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
  axisGizmo: AxisGizmo;
  fpsMeter: FpsMeter;
  capGroup: THREE.Group;
  /** môi trường studio cho vật liệu PBR (kính) của các layer */
  envMap: THREE.Texture;
  /** màu highlight đối tượng đang chọn (áp cho mọi layer, kể cả layer nạp sau) */
  selectionStyle: SelectionStyle;
  /** cấu hình tối ưu hiệu năng khi điều hướng */
  perf: Required<PerformanceOptions>;
  /** hệ số tốc độ zoom (con lăn chuột + công cụ Zoom) */
  zoomSpeed: number;
  /** bật/tắt DPR thấp tạm thời khi đang điều hướng */
  setInteractingDpr: (on: boolean) => void;
  /** dựng lại nắp mặt cắt; `interactive` = đang kéo mặt cắt (nắp quá lớn trên máy ít RAM thì tạm ẩn, dựng khi thả) */
  updateSectionCaps: (opts?: { interactive?: boolean }) => void;
  /** mặt phẳng cắt có tay nắm (kéo / xoay) — X, Y, Z theo trục file */
  section: SectionTool;
  /** chỉnh sửa vị trí / xoay / tỉ lệ / nhân bản / xoá đối tượng */
  modify: ModifyTool;
  /** bung mô hình theo slider */
  explode: ExplodeTool;
  snapView: (dirWorld: THREE.Vector3, upOverride?: THREE.Vector3, duration?: number, to?: ViewAnimTarget) => void;
  stepView: (dir: 'up' | 'down' | 'left' | 'right') => void;
  rollView: (dir: 'ccw' | 'cw') => void;
  measure: MeasureManager;
  firstPerson: FirstPersonController;
  cursors: CursorManager;
}
