import * as THREE from 'three';
import type { Viewpoint } from '../types/viewpoint';
import type { ViewerContext } from './types';

/** Áp một viewpoint (BCF-style, toạ độ mm của file): mặt phẳng cắt + camera trực giao hoặc phối cảnh. */
export function applyViewpoint(c: ViewerContext, vp: Viewpoint) {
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
}
