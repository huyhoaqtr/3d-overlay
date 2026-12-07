/* vsfx-viewer — khung nhìn three.js cho file ODA Visualize (.vsfx), không phụ thuộc framework:
 *   createViewer(container) -> khung nhìn (orbit / pan / zoom, ViewCube, 1st Person, mặt cắt, bung, đo, chọn / ẩn / cô lập, viewpoint)
 *   VsfxWorkerClient        -> đọc + dựng lưới .vsfx trong Web Worker (dùng khi tự quản nhiều layer)
 * Component React nằm ở `vsfx-viewer/react`; CSS ở `vsfx-viewer/style.css`. Mọi module khác trong package là nội bộ. */
import './style.css';

// --- khung nhìn
export { createViewer } from './viewer/createViewer';
export type { OpenOptions, OpenResult, ViewerOptions, VsfxViewer } from './viewer/createViewer';

// --- lệnh gắn với một ref `{ current: ViewerHandle | null }` (vd. ref của <Viewer> React)
export { createViewerCommands } from './viewer/commands';
export type { HandleRef, OrientationDir, RollViewDir, StepViewDir, ViewerCommands } from './viewer/commands';

// --- parser .vsfx (worker)
export { AbortedError, VsfxWorkerClient, unitLabel } from './vsfx';
export type {
  BuildOptions,
  LoadStage,
  MeshData,
  ModelSummary,
  SelectionInfo,
  SelectionStyle,
  SheetView,
  Vec3,
  ViewOptions,
  VsfxFormat,
} from './vsfx';

// --- kiểu công khai
export { DEFAULT_PERFORMANCE_OPTIONS } from './viewer/types';
export type {
  CameraSnapshot,
  FirstPersonInvertLook,
  ModifyChange,
  ModifyMode,
  ModifyState,
  PerformanceOptions,
  ViewLayer,
  ViewerCallbacks,
  ViewerHandle,
  ViewerProps,
} from './viewer/types';
export type { NavCommand, SectionType } from './types/nav';
export type { OverlayCorner, OverlayPosition } from './viewport/overlayPosition';
export type { MeasurePrecision, MeasureState, MeasureUnit } from './measure/measureManager';
export { MARKUP_BASIC_COLORS, MARKUP_WIDTH_STEPS } from './types/markup';
export type { MarkupItem, MarkupLineType, MarkupPoint, MarkupStyle, MarkupTool } from './types/markup';
export { VIEWER_CURSORS, getMarkupCursor } from './viewer/cursors';
export type {
  ClippingPlaneData,
  OrthogonalCameraData,
  PerspectiveCameraData,
  SavedLayerState,
  SavedMeasurePath,
  SavedSectionState,
  Viewpoint,
  ViewerStateSnapshot,
  VpVec3,
} from './types/viewpoint';
