import * as THREE from 'three';
import type { SavedLayerState, SavedMeasurePath, SavedSectionState, Viewpoint } from '../types/viewpoint';
import type { ViewerContext } from './types';

/** Chụp toàn bộ trạng thái hiện tại trên viewer thành một Viewpoint (camera + cutting + hide/show + tô màu + measure + explode). */
export function captureViewpoint(c: ViewerContext, description = 'Viewpoint'): Viewpoint {
  c.world.updateMatrixWorld(true);
  const invWorld = c.world.matrixWorld.clone().invert();
  const invQuat = c.world.quaternion.clone().invert();

  const toLocalMM = (p: THREE.Vector3) => {
    const v = p.clone().applyMatrix4(invWorld).multiplyScalar(1000);
    return { x: v.x, y: v.y, z: v.z };
  };
  const toLocalDir = (d: THREE.Vector3) => {
    const v = d.clone().applyQuaternion(invQuat).normalize();
    return { x: v.x, y: v.y, z: v.z };
  };

  const secState = c.section.getState();
  let section: SavedSectionState | null = null;
  if (secState) {
    const lp = toLocalMM(new THREE.Vector3(...secState.point));
    const ln = toLocalDir(new THREE.Vector3(...secState.normal));
    section = { type: secState.type, point: [lp.x, lp.y, lp.z], normal: [ln.x, ln.y, ln.z] };
  }

  const layers: SavedLayerState[] = [];
  for (const l of c.layers.values()) {
    layers.push({
      name: l.name,
      hiddenIds: l.model.getHiddenIds(),
      colors: l.selection.getColors(),
    });
  }

  const measures: SavedMeasurePath[] = c.measure.exportPaths().map(pts => ({
    points: pts.map(pt => {
      const lp = toLocalMM(new THREE.Vector3(...pt));
      return [lp.x, lp.y, lp.z] as [number, number, number];
    }),
  }));

  const clipping_planes = (c.renderer.clippingPlanes ?? []).map(pl => ({
    location: toLocalMM(pl.coplanarPoint(new THREE.Vector3())),
    direction: toLocalDir(pl.normal),
  }));

  const cam = c.camera;
  const isOrtho = (cam as THREE.OrthographicCamera).isOrthographicCamera;
  const vp: Viewpoint = {
    guid: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `vp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    description,
    clipping_planes,
    viewer_state: {
      explode: c.explode.get(),
      section,
      layers,
      measures,
    },
    custom_fields: { timestamp: new Date().toISOString() },
  };

  if (isOrtho) {
    const oc = cam as THREE.OrthographicCamera;
    const zoom = oc.zoom || 1;
    vp.orthogonal_camera = {
      view_point: toLocalMM(oc.position),
      direction: toLocalMM(c.controls.target),
      up_vector: toLocalDir(oc.up),
      field_width: ((oc.right - oc.left) / zoom) * 1000,
      field_height: ((oc.top - oc.bottom) / zoom) * 1000,
    };
  } else {
    const pc = cam as THREE.PerspectiveCamera;
    vp.perspective_camera = {
      view_point: toLocalMM(pc.position),
      direction: toLocalMM(c.controls.target),
      up_vector: toLocalDir(pc.up),
      field_of_view: pc.fov,
    };
  }
  return vp;
}

/**
 * Áp một viewpoint: camera + mặt phẳng cắt + trạng thái viewer (explode, ẩn/hiện, tô màu, đo).
 * - Viewpoint lưu bởi `captureViewpoint` (có `viewer_state`) dùng đơn vị mm.
 * - Viewpoint từ server ODA (không có `viewer_state`) dùng đơn vị gốc của file (`unitMM`, vd IFC mm = 1, Revit feet = 304.8).
 */
export function applyViewpoint(c: ViewerContext, vp: Viewpoint, unitMM?: number) {
  c.world.updateMatrixWorld(true);
  // Quy đổi toạ độ viewpoint -> mét trong hệ local của `world`
  const camScale = vp.viewer_state
    ? 0.001
    : (unitMM ? unitMM / 1000 : (c.layers.values().next().value?.holder.scale.x ?? 0.001));
  const toWorld = (p: { x: number; y: number; z: number }, scale = camScale) =>
    new THREE.Vector3(p.x * scale, p.y * scale, p.z * scale).applyMatrix4(c.world.matrixWorld);
  const toWorldDir = (v: { x: number; y: number; z: number }) =>
    new THREE.Vector3(v.x, v.y, v.z).applyQuaternion(c.world.quaternion).normalize();
  const resolveTarget = (vpPos: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, eye: THREE.Vector3) => {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    const diff = Math.hypot(dir.x - vpPos.x, dir.y - vpPos.y, dir.z - vpPos.z);
    if (Math.abs(len - 1) < 1e-3 || (len * camScale <= 0.01 && diff * camScale <= 0.01)) {
      return eye.clone().addScaledVector(toWorldDir(dir), Math.max(1, c.modelRadius));
    }
    return toWorld(dir);
  };

  const vs = vp.viewer_state;
  if (vs) {
    if (vs.section) {
      const wp = toWorld({ x: vs.section.point[0], y: vs.section.point[1], z: vs.section.point[2] }, 0.001);
      const wn = toWorldDir({ x: vs.section.normal[0], y: vs.section.normal[1], z: vs.section.normal[2] });
      c.section.restore({ type: vs.section.type, point: [wp.x, wp.y, wp.z], normal: [wn.x, wn.y, wn.z] });
    } else {
      c.section.restore(null);
      if (vp.clipping_planes?.length) {
        c.renderer.clippingPlanes = vp.clipping_planes.map(cp =>
          new THREE.Plane().setFromNormalAndCoplanarPoint(toWorldDir(cp.direction), toWorld(cp.location)),
        );
        c.updateSectionCaps();
      }
    }

    c.explode.set(vs.explode ?? 0);

    if (vs.layers) {
      for (const l of c.layers.values()) {
        const saved = vs.layers.find(sl => sl.name === l.name) ?? (c.layers.size === 1 ? vs.layers[0] : undefined);
        if (saved) {
          l.model.setHiddenIds(saved.hiddenIds ?? []);
          l.selection.setColors(saved.colors ?? []);
        } else {
          l.model.showAll();
          l.selection.clearAllColors();
        }
      }
    }

    if (vs.measures) {
      c.measure.importPaths(
        vs.measures.map(m =>
          m.points.map(pt => {
            const w = toWorld({ x: pt[0], y: pt[1], z: pt[2] }, 0.001);
            return [w.x, w.y, w.z] as [number, number, number];
          }),
        ),
      );
    }
  } else {
    c.section.restore(null);
    c.renderer.clippingPlanes = (vp.clipping_planes ?? []).map(cp =>
      new THREE.Plane().setFromNormalAndCoplanarPoint(toWorldDir(cp.direction), toWorld(cp.location)),
    );
    c.updateSectionCaps();
  }

  if (vp.orthogonal_camera) {
    if (c.state.fpActive) c.firstPerson.exit();
    const oc = vp.orthogonal_camera;
    c.setActiveCamera(c.orthoCamera);
    const eye = toWorld(oc.view_point);
    const target = resolveTarget(oc.view_point, oc.direction, eye);
    const up = toWorldDir(oc.up_vector);
    const aspect = c.size[0] / Math.max(1, c.size[1]);
    const halfH = oc.field_height
      ? (oc.field_height * camScale) / 2
      : oc.field_width
        ? ((oc.field_width * camScale) / 2) / aspect
        : Math.max(5, c.modelRadius);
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
    if (c.state.fpActive) c.firstPerson.syncFromCamera();
    else c.firstPerson.enter(true);
    c.invalidate();
  }
}
