import * as THREE from 'three';
import { VsfxWorkerClient } from '../vsfx';
import type { LoadStage, ModelSummary, SelectionStyle } from '../vsfx';
import type { MeasurePrecision, MeasureUnit } from '../measure/measureManager';
import type { NavCommand, SectionType } from '../types/nav';
import { CUBE_CONTROLS_THEMES } from '../viewport/viewCubeControls';
import type { OverlayPosition } from '../viewport/overlayPosition';
import { createViewerEngine } from './engine';
import { createViewerHandle } from './handle';
import { syncLayers } from './layerSync';
import { applyNavMode } from './navMode';
import { createSelectionApi } from './selectionApi';
import type { FirstPersonInvertLook, ViewerCallbacks, ViewerContext, ViewerHandle, ViewLayer } from './types';

/** Tuỳ chọn hiển thị / điều hướng của khung nhìn; đổi sau bằng các hàm `set…` của `VsfxViewer`. */
export interface ViewerOptions extends ViewerCallbacks {
  /** màu nền (CSS), mặc định '#1b1e24' */
  background?: string;
  /** hiện cạnh (mặc định true) */
  edges?: boolean;
  /** độ tương phản hình (1 = mặc định) */
  contrast?: number;
  /** công cụ điều hướng / thao tác (mặc định 'orbit') */
  navCommand?: NavCommand;
  firstPerson?: boolean;
  sectionType?: SectionType;
  /** mức bung 0..1 */
  explode?: number;
  /** ẩn ViewCube (vd. bản vẽ 2D) */
  hideCube?: boolean;
  measureUnit?: MeasureUnit;
  measurePrecision?: MeasurePrecision;
  /** tỉ lệ điểm ảnh tối đa của canvas (mặc định 2) */
  maxPixelRatio?: number;
  /** hiện nút quanh ViewCube: mũi tên sang mặt kề + xoay 90° (mặc định true) */
  viewCubeControls?: boolean;
  /** bảng màu nút quanh ViewCube (mặc định 'light') */
  viewCubeTheme?: 'light' | 'dark';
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
  /** hệ số tốc độ zoom (1 = mặc định) */
  zoomSpeed?: number;
  /** đảo chiều xoay góc nhìn khi kéo chuột ở chế độ First Person (mặc định `false`) */
  firstPersonInvertLook?: FirstPersonInvertLook;
}

/** Tuỳ chọn của `VsfxViewer.open`. */
export interface OpenOptions {
  /** dựng vật liệu kính trong suốt (mặc định true) */
  glass?: boolean;
  /** tô màu ngẫu nhiên theo đối tượng để gỡ lỗi (mặc định false) */
  debugColors?: boolean;
  /** tên hiển thị của layer (mặc định tên File nếu có) */
  name?: string;
  /** true = chồng thêm lên các layer đang có (overlay); mặc định thay toàn bộ */
  append?: boolean;
  onProgress?: (stage: LoadStage) => void;
}

/** Kết quả `VsfxViewer.open`. */
export interface OpenResult {
  key: number;
  summary: ModelSummary;
}

/** Khung nhìn .vsfx: thao tác lệnh (`ViewerHandle`) + cập nhật tuỳ chọn + nạp file. */
export interface VsfxViewer extends Required<ViewerHandle> {
  /** phần tử `.viewer` do khung nhìn tạo bên trong container */
  readonly element: HTMLDivElement;
  /** danh sách layer đang hiển thị */
  readonly layers: readonly ViewLayer[];
  /** đọc + dựng lưới một file .vsfx trong worker rồi hiển thị */
  open(source: ArrayBuffer | Blob, options?: OpenOptions): Promise<OpenResult>;
  /** đặt toàn bộ danh sách layer (MeshData đã dựng sẵn bằng `VsfxWorkerClient`) */
  setLayers(layers: ViewLayer[]): void;
  /** tô sáng cả model của layer `key` (null = bỏ) */
  setHighlight(key: number | null): void;
  setBackground(color: string): void;
  setEdges(visible: boolean): void;
  setContrast(contrast: number): void;
  setNavCommand(cmd: NavCommand): void;
  setFirstPerson(on: boolean): void;
  setSectionType(type: SectionType): void;
  setExplode(amount: number): void;
  setHideCube(hide: boolean): void;
  /** bật / tắt nút quanh ViewCube (mũi tên sang mặt kề, xoay 90°) */
  setViewCubeControls(on: boolean): void;
  /** bảng màu nút quanh ViewCube theo nền sáng / tối */
  setViewCubeTheme(theme: 'light' | 'dark'): void;
  /** ẩn / hiện đồng hồ FPS */
  setShowFps(show: boolean): void;
  /** ẩn / hiện hệ trục XYZ */
  setShowAxes(show: boolean): void;
  /** đổi vị trí ViewCube; trường bỏ trống / `undefined` -> mặc định */
  setCubePosition(pos?: OverlayPosition | null): void;
  /** đổi vị trí đồng hồ FPS; trường bỏ trống / `undefined` -> mặc định */
  setFpsPosition(pos?: OverlayPosition | null): void;
  /** đổi vị trí hệ trục XYZ; trường bỏ trống / `undefined` -> mặc định */
  setAxesPosition(pos?: OverlayPosition | null): void;
  /** đổi màu highlight đối tượng đang chọn; trường bỏ trống / `undefined` -> mặc định */
  setSelectionStyle(style?: SelectionStyle | null): void;
  setMeasureUnit(unit: MeasureUnit): void;
  setMeasurePrecision(precision: MeasurePrecision): void;
  /** thay các callback sự kiện (onSelect, onMeasureStateChange…) */
  setCallbacks(callbacks: ViewerCallbacks): void;
  /** huỷ khung nhìn: dừng vòng lặp, giải phóng WebGL, gỡ DOM */
  dispose(): void;
}

let nextKey = 1;

/**
 * Tạo khung nhìn trong `container` (cần có kích thước và `position` khác static — phần tử `.viewer` bên trong phủ kín nó).
 * Tự tạo renderer WebGL, scene, đèn bán cầu và vòng lặp khung hình; engine chỉ vẽ lại khi có thay đổi (cờ `dirty`).
 */
export function createViewer(container: HTMLElement, options: ViewerOptions = {}): VsfxViewer {
  const {
    background = '#1b1e24',
    maxPixelRatio = 2,
    viewCubeControls = true,
    viewCubeTheme = 'light',
    showFps = true,
    showAxes = true,
    cubePosition,
    fpsPosition,
    axesPosition,
    selectionStyle,
    zoomSpeed = 1,
    firstPersonInvertLook = false,
    ...rest
  } = options;
  const opts = {
    edges: rest.edges ?? true,
    contrast: rest.contrast ?? 1,
    navCommand: rest.navCommand ?? ('orbit' as NavCommand),
    firstPerson: rest.firstPerson ?? false,
    sectionType: rest.sectionType ?? (null as SectionType),
    explode: rest.explode ?? 0,
    hideCube: rest.hideCube ?? false,
    measureUnit: rest.measureUnit ?? ('m' as MeasureUnit),
    measurePrecision: rest.measurePrecision ?? ('Auto' as MeasurePrecision),
    highlightKey: null as number | null,
  };
  let callbacks: ViewerCallbacks = {
    onSelect: rest.onSelect,
    onHiddenChange: rest.onHiddenChange,
    onLayerSize: rest.onLayerSize,
    onFaceAlignedChange: rest.onFaceAlignedChange,
    onMeasureStateChange: rest.onMeasureStateChange,
    onCameraSync: rest.onCameraSync,
    onModifyStateChange: rest.onModifyStateChange,
  };
  const getCallbacks = () => callbacks;
  let layers: ViewLayer[] = [];

  // --- DOM: .viewer (phủ container) chứa canvas WebGL + lớp phủ Measure; engine gắn thêm minimap + nút cảm ứng của 1st Person, khung chọn vùng
  const host = document.createElement('div');
  host.className = 'viewer';
  container.appendChild(host);

  // stencil: three mặc định tắt — cần cho viền vật được chọn (chỉ vẽ ngoài hình chiếu của vật) và nắp mặt cắt;
  // thiếu nó thì lượt vẽ viền (không kiểm tra độ sâu) phủ kín cả vật, lộ cả phần bị che
  const gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
  gl.toneMapping = THREE.NoToneMapping;
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.setPixelRatio(Math.min(window.devicePixelRatio, maxPixelRatio));
  gl.domElement.style.display = 'block';
  host.appendChild(gl.domElement);

  const measureEl = document.createElement('div');
  measureEl.id = 'measure-markup-layer';
  measureEl.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:12';
  host.appendChild(measureEl);

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xf1f5f9, 2.1);
  scene.add(hemi);

  let ctx: ViewerContext | null = null;
  const selection = createSelectionApi(() => ctx, getCallbacks);
  const handle = createViewerHandle(() => ctx, selection);

  const engine = createViewerEngine({
    gl, scene, host, measureEl, selection,
    callbacks: getCallbacks,
    getHandle: () => handle,
    setCamera: () => { /* engine tự quản camera; không có trạng thái camera bên ngoài cần đồng bộ */ },
  });
  const c = engine.ctx;
  ctx = c;

  let interactingDpr = false;
  const fitSize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    // tỉ lệ điểm ảnh đổi (kéo cửa sổ sang màn hình khác, zoom trình duyệt, hoặc dynamic resolution khi điều hướng)
    const basePr = Math.min(window.devicePixelRatio, maxPixelRatio);
    const pr = interactingDpr && c.perf.dynamicResolution
      ? Math.min(basePr, Math.max(0.5, c.perf.interactingPixelRatio))
      : basePr;
    const prChanged = Math.abs(pr - gl.getPixelRatio()) > 1e-3;
    const sizeChanged = c.size[0] !== w || c.size[1] !== h;
    if (prChanged) gl.setPixelRatio(pr);
    if (w > 0 && h > 0 && (prChanged || sizeChanged)) {
      gl.setSize(w, h, false);
      if (sizeChanged) engine.resize(w, h);
    }
  };
  c.setInteractingDpr = (on: boolean) => {
    if (interactingDpr === on) return;
    interactingDpr = on;
    fitSize();
    c.invalidate();
  };

  // --- áp tuỳ chọn (cùng thứ tự các effect của <Viewer> React trước đây)
  const applyContrast = () => { gl.domElement.style.filter = opts.contrast === 1 ? '' : `contrast(${opts.contrast})`; };
  const applyLayers = () => syncLayers(c, layers, opts.edges, selection, getCallbacks);
  const applyHighlight = () => {
    for (const l of c.layers.values()) l.model.setHighlight(l.key === opts.highlightKey);
    c.invalidate();
  };
  const applyEdges = () => {
    for (const l of c.layers.values()) l.model.setEdgesVisible(opts.edges);
    c.invalidate();
  };
  const applyNav = () => applyNavMode(c, opts.navCommand, opts.firstPerson);
  const applyFirstPerson = () => { if (opts.firstPerson) c.firstPerson.enter(); else c.firstPerson.exit(); };
  const applyMeasure = () => { c.measure.setUnit(opts.measureUnit); c.measure.setPrecision(opts.measurePrecision); };
  const applyCube = () => { c.cubeNav.visible = !opts.hideCube && !c.state.fpActive; c.invalidate(); };
  const applyExplode = () => c.explode.set(opts.explode);
  const applySection = () => c.section.setType(opts.sectionType);
  let userBg = background;
  const has2d = () => layers.some(l => l.visible && (l.data.sheet || l.data.plan));
  const applyBackground = (color = userBg) => {
    userBg = color;
    scene.background = new THREE.Color(has2d() ? '#ffffff' : userBg);
    c.invalidate();
  };
  const applyCubeControls = (on: boolean) => { c.cubeNav.controlsEnabled = on; c.invalidate(); };
  const applyCubeTheme = (t: 'light' | 'dark') => { c.cubeNav.setControlsTheme(CUBE_CONTROLS_THEMES[t]); c.invalidate(); };
  const applyShowFps = (on: boolean) => { c.fpsMeter.setVisible(on); c.invalidate(); };
  const applyShowAxes = (on: boolean) => { c.axisGizmo.setVisible(on); c.invalidate(); };
  const applyCubePosition = (p?: OverlayPosition | null) => { c.cubeNav.setPosition(p); c.invalidate(); };
  const applyFpsPosition = (p?: OverlayPosition | null) => { c.fpsMeter.setPosition(p); c.invalidate(); };
  const applyAxesPosition = (p?: OverlayPosition | null) => { c.axisGizmo.setPosition(p); c.invalidate(); };
  const applySelectionStyle = (s?: SelectionStyle | null) => {
    c.selectionStyle = { ...(s ?? {}) };
    for (const l of c.layers.values()) l.selection.setStyle(c.selectionStyle);
    c.invalidate();
  };

  fitSize();
  applyBackground(background);
  applyContrast();
  applyLayers();
  applyHighlight();
  applyEdges();
  applyNav();
  applyFirstPerson();
  applyMeasure();
  applyCube();
  applyExplode();
  applySection();
  applyCubeControls(viewCubeControls);
  applyCubeTheme(viewCubeTheme);
  applyShowFps(showFps);
  applyShowAxes(showAxes);
  applyCubePosition(cubePosition);
  applyFpsPosition(fpsPosition);
  applyAxesPosition(axesPosition);
  applySelectionStyle(selectionStyle);
  handle.setZoomSpeed?.(zoomSpeed);
  handle.setFirstPersonInvertLook?.(firstPersonInvertLook);

  // --- vòng lặp khung hình: theo dõi kích thước phần tử chứa, engine chỉ dựng khi `state.dirty`
  let raf = 0;
  let disposed = false;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    fitSize();
    engine.tick(now);
  };
  raf = requestAnimationFrame(loop);

  const setLayers = (next: ViewLayer[]) => {
    layers = next;
    applyLayers();
    applyBackground();
    applyHighlight();
    applyCube();
    applyExplode();
  };

  const viewer: VsfxViewer = {
    ...(handle as Required<ViewerHandle>),
    element: host,
    get layers() { return layers; },

    async open(source, o = {}) {
      const client = new VsfxWorkerClient();
      try {
        const summary = await client.load(source, o.onProgress);
        const data = await client.build({ glass: o.glass ?? true, debugColors: o.debugColors ?? false }, o.onProgress);
        if (disposed) throw new Error('VsfxViewer đã bị huỷ');
        const key = nextKey++;
        const name = o.name ?? (source instanceof File ? source.name : `layer ${key}`);
        const layer: ViewLayer = { key, name, data, unitMM: summary.unitMM, visible: true };
        setLayers(o.append ? [...layers, layer] : [layer]);
        return { key, summary };
      } finally {
        client.terminate();
      }
    },
    setLayers,
    setHighlight(key) { opts.highlightKey = key; applyHighlight(); },
    setBackground: applyBackground,
    setEdges(v) { opts.edges = v; applyLayers(); applyEdges(); },
    setContrast(v) { opts.contrast = v; applyContrast(); },
    setNavCommand(cmd) { opts.navCommand = cmd; applyNav(); },
    setFirstPerson(on) { opts.firstPerson = on; applyNav(); applyFirstPerson(); },
    setSectionType(t) { opts.sectionType = t; applySection(); },
    setExplode(v) { opts.explode = v; applyExplode(); },
    setHideCube(v) { opts.hideCube = v; applyCube(); },
    setMeasureUnit(u) { opts.measureUnit = u; applyMeasure(); },
    setMeasurePrecision(p) { opts.measurePrecision = p; applyMeasure(); },
    setViewCubeControls: applyCubeControls,
    setViewCubeTheme: applyCubeTheme,
    setShowFps: applyShowFps,
    setShowAxes: applyShowAxes,
    setCubePosition: applyCubePosition,
    setFpsPosition: applyFpsPosition,
    setAxesPosition: applyAxesPosition,
    setSelectionStyle: applySelectionStyle,
    setCallbacks(cbs) { callbacks = cbs; },

    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ctx = null;
      engine.dispose();
      scene.remove(hemi);
      gl.renderLists.dispose();
      gl.dispose();
      gl.forceContextLoss();
      host.remove();
    },
  };
  return viewer;
}
