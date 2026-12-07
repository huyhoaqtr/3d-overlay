import { DEFAULT_PERFORMANCE_OPTIONS, type OverlayPosition, type PerformanceOptions, type ViewOptions } from 'vsfx-viewer';

export type { NavCommand, SectionType } from 'vsfx-viewer';

/** màu highlight đối tượng đang chọn (dạng chuỗi '#rrggbb' cho input màu) */
export interface DemoSelectionStyle {
  fillColor: string;
  fillOpacity: number;
  edgeColor: string;
}

export const DEFAULT_DEMO_SELECTION_STYLE: DemoSelectionStyle = { fillColor: '#ff9800', fillOpacity: 0.35, edgeColor: '#ff9800' };
export const DEFAULT_DEMO_PERFORMANCE: Required<PerformanceOptions> = { ...DEFAULT_PERFORMANCE_OPTIONS };

/** tuỳ chọn hiển thị của demo: tuỳ chọn dựng lưới + ẩn / hiện đồng hồ FPS, hệ trục XYZ, vị trí lớp phủ, màu chọn */
export interface DisplayOptions extends ViewOptions {
  showFps: boolean;
  showAxes: boolean;
  /** vị trí lớp phủ; trường bỏ trống = mặc định của package */
  cubePosition: OverlayPosition;
  fpsPosition: OverlayPosition;
  axesPosition: OverlayPosition;
  selectionStyle: DemoSelectionStyle;
  performance: Required<PerformanceOptions>;
  zoomSpeed: number;
}

export type ActiveTab = 'views' | 'sheets' | 'viewpoints' | 'overlay' | 'modelBrowser' | 'properties' | 'settings' | null;

export type ViewOrientation = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';
