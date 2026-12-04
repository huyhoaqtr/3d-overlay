import type { ViewOptions } from 'vsfx-viewer';

export type { NavCommand, SectionType } from 'vsfx-viewer';

/** tuỳ chọn hiển thị của demo: tuỳ chọn dựng lưới + ẩn / hiện đồng hồ FPS, hệ trục XYZ */
export interface DisplayOptions extends ViewOptions {
  showFps: boolean;
  showAxes: boolean;
}

export type ActiveTab = 'views' | 'viewpoints' | 'overlay' | 'modelBrowser' | 'properties' | 'settings' | null;

export type ViewOrientation = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';
