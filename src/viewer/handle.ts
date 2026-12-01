import * as THREE from 'three';
import { applyCameraRange } from './cameraUtils';
import type { SelectionApi } from './selectionApi';
import { applyViewpoint } from './viewpoint';
import type { ViewerContext, ViewerHandle } from './types';

/** Các thao tác mà App gọi vào Viewer (chọn/ẩn/cô lập, tô màu, đo, góc nhìn, viewpoint). */
export function createViewerHandle(getCtx: () => ViewerContext | null, selection: SelectionApi): ViewerHandle {
  return {
    hideSelected: () => {
      const c = getCtx();
      if (!c) return;
      for (const l of c.layers.values()) l.selection.hideSelected();
    },
    isolateSelected: () => {
      const c = getCtx();
      if (!c) return;
      const hasSel = [...c.layers.values()].some(l => l.selection.selectedIds.size > 0);
      if (!hasSel) return;
      for (const l of c.layers.values()) {
        if (l.selection.selectedIds.size > 0) l.selection.isolateSelected();
        else l.model.isolate(new Set());
      }
      selection.reportHidden();
      c.invalidate();
    },
    showAll: () => { const c = getCtx(); if (c) for (const l of c.layers.values()) l.selection.showAll(); },
    clearSelection: () => selection.selectIn(null, null),
    fillSelected: color => {
      const c = getCtx();
      if (!c) return;
      for (const l of c.layers.values()) l.selection.setSelectedColor(color);
    },
    clearSelectedColor: () => {
      const c = getCtx();
      if (!c) return;
      for (const l of c.layers.values()) l.selection.setSelectedColor(null);
    },
    clearAllColors: () => {
      const c = getCtx();
      if (!c) return;
      for (const l of c.layers.values()) l.selection.clearAllColors();
    },
    finishMeasure: () => {
      getCtx()?.measure.finishActive(true);
    },
    deleteSelectedMeasure: () => {
      getCtx()?.measure.deleteSelected();
    },
    clearAllMeasures: () => {
      getCtx()?.measure.clearAll();
    },
    resetTools: () => {
      const c = getCtx();
      if (!c) return;
      c.measure.clearAll();
      c.section.setType(null);
      c.renderer.clippingPlanes = [];
      c.updateSectionCaps();
      selection.selectIn(null, null);
      c.invalidate();
    },
    fitToView: () => {
      const c = getCtx();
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
      const c = getCtx();
      if (!c) return;
      c.snapView(new THREE.Vector3(1, 1, 1).normalize());
    },
    stepView: dir => {
      getCtx()?.stepView(dir);
    },
    rollView: dir => {
      getCtx()?.rollView(dir);
    },
    setOrientation: dir => {
      const c = getCtx();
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
      const c = getCtx();
      if (!c) return;
      const l = c.layers.get(key);
      if (l) selection.selectIn(l, id);
    },
    applyViewpoint: vp => {
      const c = getCtx();
      if (!c) return;
      applyViewpoint(c, vp);
    },
  };
}
