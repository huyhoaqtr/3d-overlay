import * as THREE from 'three';
import type { SelectionApi } from './selectionApi';
import { fitView, goHome, zoomToSelection } from './viewFit';
import { applyViewpoint, captureViewpoint } from './viewpoint';
import type { ViewerContext, ViewerHandle } from './types';

/** Các lệnh của khung nhìn (chọn/ẩn/cô lập, tô màu, đo, góc nhìn, viewpoint). */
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
      c.explode.set(0);
      c.modify.clearAll();
      c.modify.setActive(false);
      c.renderer.clippingPlanes = [];
      c.updateSectionCaps();
      selection.selectIn(null, null);
      c.invalidate();
    },
    setModifyMode: mode => { getCtx()?.modify.setMode(mode); },
    setModifyNav: nav => { getCtx()?.modify.setNav(nav); },
    setModifyPosition: (x, y, z) => { getCtx()?.modify.setPosition(x, y, z); },
    setModifyRotation: (rx, ry, rz) => { getCtx()?.modify.setRotation(rx, ry, rz); },
    setModifyScale: (sx, sy, sz) => { getCtx()?.modify.setScale(sx, sy, sz); },
    duplicateSelected: () => { getCtx()?.modify.duplicate(); },
    deleteSelectedEntities: () => { getCtx()?.modify.deleteSelected(); },
    modifyUndo: () => { getCtx()?.modify.undo(); },
    modifyRedo: () => { getCtx()?.modify.redo(); },
    clearModifyChanges: () => { getCtx()?.modify.clearAll(); },
    getModifyChanges: () => getCtx()?.modify.exportChanges() ?? [],
    setPerformanceOptions: opts => {
      const c = getCtx();
      if (!c) return;
      c.perf = { ...c.perf, ...opts };
      if (!c.perf.dynamicResolution) c.setInteractingDpr(false);
      c.renderer.setOpaqueSort(
        c.perf.frontToBackSort
          ? (a, b) => (a.groupOrder - b.groupOrder) || (a.renderOrder - b.renderOrder) || (a.z - b.z) || (a.material.id - b.material.id) || (a.id - b.id)
          : null,
      );
      if (!c.perf.instancedLod) {
        for (const l of c.layers.values()) l.model.updateInstancedLod(c.camera, false, c.perf.instancedLodPx, c.size[1]);
      }
      if (!c.perf.occlusionCulling) {
        for (const l of c.layers.values()) l.model.updateOcclusion(c.renderer, false);
      }
      c.invalidate();
    },
    setZoomSpeed: speed => {
      const c = getCtx();
      if (!c) return;
      const s = Math.max(0.05, Number.isFinite(speed) ? speed : 1);
      c.zoomSpeed = s;
      c.controls.zoomSpeed = s;
    },
    setFirstPersonInvertLook: invert => {
      getCtx()?.firstPerson.setInvertLook(invert);
    },
    fitToView: () => {
      const c = getCtx();
      if (c) fitView(c);
    },
    zoomToSelection: () => {
      const c = getCtx();
      return c ? zoomToSelection(c) : false;
    },
    home: () => {
      const c = getCtx();
      if (c) goHome(c);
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
      let targetDir = new THREE.Vector3(-1, 1, 1).normalize();
      switch (dir) {
        case 'top': targetDir = new THREE.Vector3(0, 1, 0); break;
        case 'bottom': targetDir = new THREE.Vector3(0, -1, 0); break;
        case 'front': targetDir = new THREE.Vector3(0, 0, 1); break;
        case 'back': targetDir = new THREE.Vector3(0, 0, -1); break;
        case 'right': targetDir = new THREE.Vector3(1, 0, 0); break;
        case 'left': targetDir = new THREE.Vector3(-1, 0, 0); break;
        case 'iso':
        default:
          targetDir = new THREE.Vector3(-1, 1, 1).normalize();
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
    selectEntities: (key, ids) => {
      const c = getCtx();
      if (!c) return;
      const l = c.layers.get(key);
      if (l) selection.selectManyIn(l, ids);
    },
    hideEntities: (key, ids) => {
      const c = getCtx();
      if (!c) return;
      const l = c.layers.get(key);
      if (!l) return;
      l.model.hide(ids);
      selection.reportHidden();
      c.invalidate();
    },
    showEntities: (key, ids) => {
      const c = getCtx();
      if (!c) return;
      const l = c.layers.get(key);
      if (!l) return;
      l.model.show(ids);
      selection.reportHidden();
      c.invalidate();
    },
    applyViewpoint: (vp, unitMM) => {
      const c = getCtx();
      if (!c) return;
      applyViewpoint(c, vp, unitMM);
      selection.reportHidden();
    },
    captureViewpoint: description => {
      const c = getCtx();
      return c ? captureViewpoint(c, description) : null;
    },
    getCameraSnapshot: () => {
      const c = getCtx();
      if (!c) return null;
      const isOrtho = c.camera === c.orthoCamera;
      return {
        pos: [c.camera.position.x, c.camera.position.y, c.camera.position.z],
        target: [c.controls.target.x, c.controls.target.y, c.controls.target.z],
        up: [c.camera.up.x, c.camera.up.y, c.camera.up.z],
        zoom: c.camera.zoom,
        isOrtho,
        orthoHalf: c.orthoCamera.top,
      };
    },
    applyCameraSnapshot: snap => {
      const c = getCtx();
      if (!c) return;
      c.state.anim = null;
      c.state.rollAnim = null;
      c.state.suppressCameraSync = true;
      const targetCam = snap.isOrtho ? c.orthoCamera : c.perspCamera;
      if (c.camera !== targetCam) c.setActiveCamera(targetCam);
      c.camera.position.set(snap.pos[0], snap.pos[1], snap.pos[2]);
      c.camera.up.set(snap.up[0], snap.up[1], snap.up[2]);
      c.controls.target.set(snap.target[0], snap.target[1], snap.target[2]);
      if (snap.isOrtho) {
        const aspect = c.size[0] / Math.max(1, c.size[1]);
        c.orthoCamera.top = snap.orthoHalf;
        c.orthoCamera.bottom = -snap.orthoHalf;
        c.orthoCamera.left = -snap.orthoHalf * aspect;
        c.orthoCamera.right = snap.orthoHalf * aspect;
      }
      c.camera.zoom = snap.zoom;
      c.camera.updateProjectionMatrix();
      const prevDamp = c.controls.enableDamping;
      c.controls.enableDamping = false;
      c.controls.update();
      c.controls.enableDamping = prevDamp;
      c.invalidate();
    },
  };
}
