import type { RefObject } from 'react';
import type { Viewpoint } from '../types/viewpoint';
import type { CameraSnapshot, ViewerHandle } from './types';

export type OrientationDir = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';
export type StepViewDir = 'up' | 'down' | 'left' | 'right';
export type RollViewDir = 'ccw' | 'cw';

/**
 * Tạo tập hàm command độc lập gắn với `ref` của `<Viewer />` để dự án khác gọi trực tiếp
 * (thay cho việc truy cập `ref.current?.method()` rải rác).
 */
export function createViewerCommands(ref: RefObject<ViewerHandle | null>) {
  const h = () => ref.current;
  return {
    hideSelected: () => h()?.hideSelected(),
    isolateSelected: () => h()?.isolateSelected(),
    showAll: () => h()?.showAll(),
    clearSelection: () => h()?.clearSelection(),
    fitToView: () => h()?.fitToView?.(),
    home: () => h()?.home?.(),
    setOrientation: (dir: OrientationDir) => h()?.setOrientation?.(dir),
    stepView: (dir: StepViewDir) => h()?.stepView?.(dir),
    rollView: (dir: RollViewDir) => h()?.rollView?.(dir),
    selectEntity: (key: number, entityId: number) => h()?.selectEntity?.(key, entityId),
    applyViewpoint: (vp: Viewpoint, unitMM?: number) => h()?.applyViewpoint?.(vp, unitMM),
    captureViewpoint: (description?: string): Viewpoint | null => h()?.captureViewpoint?.(description) ?? null,
    getCameraSnapshot: (): CameraSnapshot | null => h()?.getCameraSnapshot?.() ?? null,
    applyCameraSnapshot: (snap: CameraSnapshot) => h()?.applyCameraSnapshot?.(snap),
    fillSelected: (color: number) => h()?.fillSelected?.(color),
    clearSelectedColor: () => h()?.clearSelectedColor?.(),
    clearAllColors: () => h()?.clearAllColors?.(),
    finishMeasure: () => h()?.finishMeasure?.(),
    deleteSelectedMeasure: () => h()?.deleteSelectedMeasure?.(),
    clearAllMeasures: () => h()?.clearAllMeasures?.(),
    resetTools: () => h()?.resetTools?.(),
  };
}

export type ViewerCommands = ReturnType<typeof createViewerCommands>;
