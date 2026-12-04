import * as THREE from 'three';
import type { SceneModel } from '../vsfx/buildScene';
import { edgeRange, partEdges, partTris } from '../vsfx/buildScene';
import type { SelectionController } from '../vsfx/selection';

export type SnapType = 'vertex' | 'edge' | 'face';

export interface SnapResult {
  point: [number, number, number];
  snapType: SnapType;
  /** World-space endpoints of the snapped edge when snapType === 'edge' */
  snapEdge?: [[number, number, number], [number, number, number]];
  debug?: {
    tris: number;
    edges: number;
    nearestVertexPx: number | null;
    nearestEdgePx: number | null;
  };
}

export interface SnapLayer {
  holder: THREE.Group;
  model: SceneModel;
  selection: SelectionController;
}

const COPLANAR_COS_THRESHOLD = Math.cos((5 * Math.PI) / 180);
const DEFAULT_SNAP_RADIUS_PX = 8;
/** số tia kiểm tra che khuất tối đa cho ứng viên đỉnh (và riêng cho ứng viên cạnh) mỗi lần snap */
const MAX_VIS_RAYS = 12;
/** trần số tam giác gom quanh điểm trúng mỗi lần snap: nhìn xa vùng dày đặc (MP14: 8 px ≈ vài mét, ~400k tam giác trong cầu dò) thì gom thêm
 *  cũng không làm snap chính xác hơn, chỉ tốn ~0.5 s mỗi lần rê chuột */
const MAX_SNAP_TRIS = 60_000;

const _proj = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _testPt = new THREE.Vector3();
const _clipPt = new THREE.Vector3();
const _edgeAB = new THREE.Vector3();
const _edgeAC = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _triBox = new THREE.Box3();
const _localPoint = new THREE.Vector3();
const _localSphere = new THREE.Sphere();
const _invMatrix = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _box = new THREE.Box3();

function projectToScreen(
  point: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number,
): [number, number] | null {
  _proj.copy(point).project(camera);
  if (!Number.isFinite(_proj.x) || !Number.isFinite(_proj.y) || _proj.z > 1) {
    return null;
  }
  const sx = (_proj.x * 0.5 + 0.5) * width;
  const sy = (-_proj.y * 0.5 + 0.5) * height;
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  return [sx, sy];
}

function makePointKey(p: [number, number, number], invPrecision: number): string {
  return `${Math.round(p[0] * invPrecision)}_${Math.round(p[1] * invPrecision)}_${Math.round(p[2] * invPrecision)}`;
}

/**
 * Closest point on 3D segment [a, b] to ray (origin + s * dir, s >= 0).
 */
function closestPointOnSegmentToRay(
  origin: [number, number, number],
  dir: [number, number, number],
  a: [number, number, number],
  b: [number, number, number],
): [number, number, number] {
  const d2x = b[0] - a[0];
  const d2y = b[1] - a[1];
  const d2z = b[2] - a[2];
  const rx = origin[0] - a[0];
  const ry = origin[1] - a[1];
  const rz = origin[2] - a[2];
  const e = d2x * d2x + d2y * d2y + d2z * d2z;

  if (e < 1e-12) return [a[0], a[1], a[2]];

  const c = dir[0] * rx + dir[1] * ry + dir[2] * rz;
  const f = d2x * rx + d2y * ry + d2z * rz;
  const bCoef = dir[0] * d2x + dir[1] * d2y + dir[2] * d2z;
  const denom = e - bCoef * bCoef;

  let s = 0;
  if (Math.abs(denom) > 1e-12) {
    s = Math.max(0, (bCoef * f - c * e) / denom);
  }

  let t = (bCoef * s + f) / e;
  if (t < 0) {
    t = 0;
  } else if (t > 1) {
    t = 1;
  }

  return [a[0] + d2x * t, a[1] + d2y * t, a[2] + d2z * t];
}

function isPointClipped(
  x: number,
  y: number,
  z: number,
  clippingPlanes: readonly THREE.Plane[],
): boolean {
  if (!clippingPlanes.length) return false;
  _clipPt.set(x, y, z);
  for (let i = 0; i < clippingPlanes.length; i++) {
    if (clippingPlanes[i].distanceToPoint(_clipPt) < 0) return true;
  }
  return false;
}

/**
 * Computes custom vertex -> feature-edge -> face snap point in world coordinates (meters).
 */
export function computeSnapPoint(params: {
  camera: THREE.Camera;
  raycaster: THREE.Raycaster;
  layers: Iterable<SnapLayer>;
  clippingPlanes?: readonly THREE.Plane[];
  screenX: number;
  screenY: number;
  width: number;
  height: number;
  radiusPx?: number;
}): SnapResult | null {
  const {
    camera,
    raycaster,
    layers,
    clippingPlanes = [],
    screenX,
    screenY,
    width,
    height,
    radiusPx = DEFAULT_SNAP_RADIUS_PX,
  } = params;

  if (width <= 0 || height <= 0) return null;

  const raycastAt = (sx: number, sy: number) => {
    const ndcX = (sx / width) * 2 - 1;
    const ndcY = -(sy / height) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    (raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = !clippingPlanes.length;

    let hit: { distance: number; point: THREE.Vector3 } | null = null;
    for (const l of layers) {
      if (!l.holder.visible) continue;
      const h = l.selection.hitTest(raycaster, clippingPlanes);
      if (h && h.point && (!hit || h.distance < hit.distance)) {
        hit = { distance: h.distance, point: h.point };
      }
    }
    return hit;
  };

  let centerHit = raycastAt(screenX, screenY);
  let bestHit = centerHit;

  // If the cursor is just outside a corner/edge over empty space, probe
  // around the snap radius so outer corners and edges still snap cleanly.
  if (!bestHit) {
    const probeR = radiusPx * 0.7;
    const offsets: [number, number][] = [
      [probeR, 0],
      [-probeR, 0],
      [0, probeR],
      [0, -probeR],
      [probeR * 0.7, probeR * 0.7],
      [-probeR * 0.7, probeR * 0.7],
      [probeR * 0.7, -probeR * 0.7],
      [-probeR * 0.7, -probeR * 0.7],
    ];
    for (const [dx, dy] of offsets) {
      const probe = raycastAt(screenX + dx, screenY + dy);
      if (probe && (!bestHit || probe.distance < bestHit.distance)) {
        bestHit = probe;
      }
    }
    // Restore center raycaster for closestPointOnSegmentToRay and depth checks
    const ndcX = (screenX / width) * 2 - 1;
    const ndcY = -(screenY / height) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  }

  if (!bestHit) return null;

  const rayOrigin: [number, number, number] = [
    raycaster.ray.origin.x,
    raycaster.ray.origin.y,
    raycaster.ray.origin.z,
  ];
  const rayDir: [number, number, number] = [
    raycaster.ray.direction.x,
    raycaster.ray.direction.y,
    raycaster.ray.direction.z,
  ];

  // World-space pixel size at the hit distance
  let pxToWorld = 0.005;
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const persp = camera as THREE.PerspectiveCamera;
    pxToWorld =
      (2 * bestHit.distance * Math.tan(THREE.MathUtils.degToRad(persp.fov) / 2)) /
      Math.max(1, height);
  } else if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const ortho = camera as THREE.OrthographicCamera;
    pxToWorld =
      (ortho.top - ortho.bottom) / Math.max(1e-6, ortho.zoom) / Math.max(1, height);
  }

  let worldSearchRadius = Math.max(pxToWorld * radiusPx * 2.5, 1e-4);
  let depthTolerance = Math.max(worldSearchRadius * 2.5, bestHit.distance * 0.02);

  // Grazing-angle footprint probe (mirrors snapGeometry.js):
  // when viewing a surface at a shallow angle, 20px on screen can span much
  // further in 3D world space than pxToWorld * radiusPx.
  const probeOffsets: [number, number][] = [
    [radiusPx, 0],
    [-radiusPx, 0],
    [0, radiusPx],
    [0, -radiusPx],
  ];
  // Trần nới bán kính: camera trực giao đặt gốc tia rất xa (near âm hàng km) nên `bestHit.distance * 1.5` gần như không chặn;
  // probe trúng vật khác ở xa (khung nhìn dày đặc) làm cầu dò phình ra hàng chục mét -> gom hàng triệu tam giác (vài giây, ~1 GB rác mỗi lần rê chuột).
  const maxSearchRadius = worldSearchRadius * 2;
  for (const [dx, dy] of probeOffsets) {
    const pHit = raycastAt(screenX + dx, screenY + dy);
    if (!pHit) continue;
    const dist3D = pHit.point.distanceTo(bestHit.point);
    if (dist3D < bestHit.distance * 1.5 && dist3D <= maxSearchRadius * 2) {
      worldSearchRadius = Math.min(maxSearchRadius, Math.max(worldSearchRadius, dist3D * 1.2));
      const pDepth =
        (pHit.point.x - rayOrigin[0]) * rayDir[0] +
        (pHit.point.y - rayOrigin[1]) * rayDir[1] +
        (pHit.point.z - rayOrigin[2]) * rayDir[2];
      depthTolerance = Math.max(depthTolerance, pDepth - bestHit.distance + worldSearchRadius * 0.5);
    }
  }
  // Restore center raycaster after probing
  raycaster.setFromCamera(
    new THREE.Vector2((screenX / width) * 2 - 1, -(screenY / height) * 2 + 1),
    camera,
  );

  const maxCandidateDepth = bestHit.distance + depthTolerance;
  const invPrecision = 1 / Math.max(worldSearchRadius * 1e-3, 1e-5);

  const depthAlongRay = (x: number, y: number, z: number) =>
    (x - rayOrigin[0]) * rayDir[0] +
    (y - rayOrigin[1]) * rayDir[1] +
    (z - rayOrigin[2]) * rayDir[2];

  // Tia kiểm tra che khuất: cùng pixel cho cùng kết quả -> nhớ theo pixel; và giới hạn số tia mỗi lượt (đỉnh rồi cạnh). Trước đây mỗi ứng viên một tia
  // (đỉnh chung của nhiều tam giác lặp lại): MP14, chỗ dày đặc toàn ứng viên bị che -> 8 467 tia, 34 s một lần rê chuột.
  const visCache = new Map<number, { distance: number } | null>();
  let visRaysLeft = MAX_VIS_RAYS;
  const isPointOccluded = (pt: [number, number, number], sp: [number, number]): boolean => {
    const key = Math.round(sp[0]) * 65536 + Math.round(sp[1]);
    let visHit = visCache.get(key);
    if (visHit === undefined) {
      if (visRaysLeft <= 0) return true;   // hết lượt: coi như bị che (rơi về snap cạnh / mặt)
      visRaysLeft--;
      visHit = raycastAt(Math.round(sp[0]), Math.round(sp[1]));
      visCache.set(key, visHit);
    }
    if (!visHit) return false;
    const ptDist = Math.hypot(
      pt[0] - rayOrigin[0],
      pt[1] - rayOrigin[1],
      pt[2] - rayOrigin[2],
    );
    const eps = Math.max(pxToWorld * 4, ptDist * 0.004);
    return visHit.distance < ptDist - eps;
  };

  interface SnapCandidate {
    point: [number, number, number];
    sp: [number, number];
    dist: number;
    edge?: [[number, number, number], [number, number, number]];
  }
  const vertexCandidates: SnapCandidate[] = [];
  let nearestVertexPx = Infinity;

  interface CollectedTri {
    a: [number, number, number];
    b: [number, number, number];
    c: [number, number, number];
    normal: [number, number, number];
  }
  const collectedTris: CollectedTri[] = [];
  const wireSegments: Array<[[number, number, number], [number, number, number]]> = [];

  const testVertex = (vx: number, vy: number, vz: number) => {
    if (isPointClipped(vx, vy, vz, clippingPlanes)) return;
    const d = depthAlongRay(vx, vy, vz);
    if (d <= 0 || d > maxCandidateDepth) return;
    _testPt.set(vx, vy, vz);
    const sp = projectToScreen(_testPt, camera, width, height);
    if (!sp) return;
    const dist = Math.hypot(sp[0] - screenX, sp[1] - screenY);
    if (dist < nearestVertexPx) nearestVertexPx = dist;
    if (dist <= radiusPx) {
      vertexCandidates.push({ point: [vx, vy, vz], sp, dist });
    }
  };

  const searchSphere = new THREE.Sphere(bestHit.point.clone(), worldSearchRadius);
  for (const l of layers) {
    if (!l.holder.visible) continue;

    /** Tam giác / đoạn của một entity (đọc qua helper chung nên gồm cả mẫu lặp instancing); `instOnly`: chỉ phần instance (phần nướng đã quét bằng BVH). */
    const collectEntity = (layer: typeof l, id: number, wOff: THREE.Vector3, instOnly: boolean) => {
      const gMat = layer.model.group.matrixWorld;
      for (const part of layer.model.parts.get(id) ?? []) {
        const { batch, range } = part;
        if (instOnly && !part.inst) continue;
        if (batch.kind === 'glass' && batch.opacity === 0) continue;
        if (batch.kind === 'wire') {
          if (!range.eCount) continue;
          const pts = partEdges(part);
          for (let i = 0; i + 5 < pts.length; i += 6) {
            _vA.set(pts[i], pts[i + 1], pts[i + 2]).applyMatrix4(gMat).add(wOff);
            _vC.set(pts[i + 3], pts[i + 4], pts[i + 5]).applyMatrix4(gMat).add(wOff);
            const pA: [number, number, number] = [_vA.x, _vA.y, _vA.z];
            const pB: [number, number, number] = [_vC.x, _vC.y, _vC.z];
            testVertex(pA[0], pA[1], pA[2]);
            testVertex(pB[0], pB[1], pB[2]);
            wireSegments.push([pA, pB]);
          }
          continue;
        }
        if (collectedTris.length >= MAX_SNAP_TRIS) return;
        const t = partTris(part);
        for (let k = 0; k + 8 < t.length && collectedTris.length < MAX_SNAP_TRIS; k += 9) {
          _vA.set(t[k], t[k + 1], t[k + 2]).applyMatrix4(gMat).add(wOff);
          _vB.set(t[k + 3], t[k + 4], t[k + 5]).applyMatrix4(gMat).add(wOff);
          _vC.set(t[k + 6], t[k + 7], t[k + 8]).applyMatrix4(gMat).add(wOff);
          // chỉ tam giác chạm cầu dò (như shapecast phần nướng): entity lớn / dày tam giác chỉ cần chạm hộp bao là trước đây gom HẾT
          // (MP14: 446k tam giác, 2 s một lần rê chuột)
          _triBox.makeEmpty().expandByPoint(_vA).expandByPoint(_vB).expandByPoint(_vC);
          if (!_triBox.intersectsSphere(searchSphere)) continue;
          const pA: [number, number, number] = [_vA.x, _vA.y, _vA.z];
          const pB: [number, number, number] = [_vB.x, _vB.y, _vB.z];
          const pC: [number, number, number] = [_vC.x, _vC.y, _vC.z];
          testVertex(pA[0], pA[1], pA[2]);
          testVertex(pB[0], pB[1], pB[2]);
          testVertex(pC[0], pC[1], pC[2]);
          _edgeAB.subVectors(_vB, _vA);
          _edgeAC.subVectors(_vC, _vA);
          _normal.crossVectors(_edgeAB, _edgeAC);
          const nLen = _normal.length();
          if (nLen > 1e-12) {
            _normal.divideScalar(nLen);
            collectedTris.push({ a: pA, b: pB, c: pC, normal: [_normal.x, _normal.y, _normal.z] });
          }
        }
      }
    };

    if (l.model.explodeFactor !== 0 && l.model.isGpuExplode) {
      const gMat = l.model.group.matrixWorld;
      const gOrigin = new THREE.Vector3(0, 0, 0).applyMatrix4(gMat);
      const wOff = new THREE.Vector3();
      l.selection.forEachEntityInSphere(bestHit.point, worldSearchRadius, (id, off) => {
        if (off) {
          wOff.set(off[0], off[1], off[2]).applyMatrix4(gMat).sub(gOrigin);
        } else {
          wOff.set(0, 0, 0);
        }
        collectEntity(l, id, wOff, false);
      });
      continue;
    }

    // BVH chỉ cần cho batch chạm cầu dò (trước đây: mọi batch có cầu bao bị tia giữa cắt qua)
    l.model.ensureBvhInSphere(searchSphere);
    // mẫu lặp (instancing): không nằm trong batch nướng -> tìm theo hộp bao đối tượng quanh điểm trúng
    if (l.model.instGroups.length) {
      const zero = new THREE.Vector3();
      l.selection.forEachEntityInSphere(bestHit.point, worldSearchRadius, id => collectEntity(l, id, zero, true));
    }

    for (const batch of l.model.batches) {
      if (batch.kind === 'glass' && batch.opacity === 0) continue;

      if (batch.kind === 'wire') {
        const mat = batch.lines.matrixWorld;
        _invMatrix.copy(mat).invert();
        _localPoint.copy(bestHit.point).applyMatrix4(_invMatrix);
        _scale.setFromMatrixScale(mat);
        const minScale = Math.max(1e-6, Math.min(_scale.x, _scale.y, _scale.z));
        const localRadius = worldSearchRadius / minScale;
        _localSphere.set(_localPoint, localRadius);

        if (!batch.lines.geometry.boundingBox) batch.lines.geometry.computeBoundingBox();
        if (batch.lines.geometry.boundingBox) {
          _box.copy(batch.lines.geometry.boundingBox).expandByScalar(localRadius);
          if (!_box.containsPoint(_localPoint)) continue;
        }

        for (const r of batch.ranges) {
          if (!r.eCount || l.model.isHidden(r.entity)) continue;
          const pts = edgeRange(batch, r.eStart, r.eCount);
          for (let i = 0; i + 5 < pts.length; i += 6) {
            _vA.set(pts[i], pts[i + 1], pts[i + 2]);
            _vC.set(pts[i + 3], pts[i + 4], pts[i + 5]);
            if (
              _localSphere.distanceToPoint(_vA) > localRadius &&
              _localSphere.distanceToPoint(_vC) > localRadius
            ) {
              continue;
            }
            _vA.applyMatrix4(mat);
            _vC.applyMatrix4(mat);
            const pA: [number, number, number] = [_vA.x, _vA.y, _vA.z];
            const pB: [number, number, number] = [_vC.x, _vC.y, _vC.z];
            testVertex(pA[0], pA[1], pA[2]);
            testVertex(pB[0], pB[1], pB[2]);
            wireSegments.push([pA, pB]);
          }
        }
        continue;
      }

      const bvh = (batch.mesh.geometry as THREE.BufferGeometry & { boundsTree?: { shapecast: (cb: unknown) => void } }).boundsTree;
      if (!bvh) continue;

      const mat = batch.mesh.matrixWorld;
      _invMatrix.copy(mat).invert();
      _localPoint.copy(bestHit.point).applyMatrix4(_invMatrix);
      _scale.setFromMatrixScale(mat);
      const minScale = Math.max(1e-6, Math.min(_scale.x, _scale.y, _scale.z));
      const localRadius = worldSearchRadius / minScale;
      _localSphere.set(_localPoint, localRadius);

      bvh.shapecast({
        intersectsBounds: (box: THREE.Box3) => box.intersectsSphere(_localSphere),
        intersectsTriangle: (tri: { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3 }, triIndex: number) => {
          // lá BVH chạm cầu nhưng tam giác thì chưa chắc: lọc theo hộp tam giác (MP14 vùng ống dày đặc: 400k -> vài chục nghìn tam giác)
          _triBox.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
          if (!_triBox.intersectsSphere(_localSphere)) return false;
          if (collectedTris.length >= MAX_SNAP_TRIS) return true;   // đủ trần: dừng duyệt cây
          const id = l.model.entityAt(batch, triIndex);
          if (id == null || l.model.isHidden(id)) return false;

          _vA.copy(tri.a).applyMatrix4(mat);
          _vB.copy(tri.b).applyMatrix4(mat);
          _vC.copy(tri.c).applyMatrix4(mat);

          const pA: [number, number, number] = [_vA.x, _vA.y, _vA.z];
          const pB: [number, number, number] = [_vB.x, _vB.y, _vB.z];
          const pC: [number, number, number] = [_vC.x, _vC.y, _vC.z];

          testVertex(pA[0], pA[1], pA[2]);
          testVertex(pB[0], pB[1], pB[2]);
          testVertex(pC[0], pC[1], pC[2]);

          _edgeAB.subVectors(_vB, _vA);
          _edgeAC.subVectors(_vC, _vA);
          _normal.crossVectors(_edgeAB, _edgeAC);
          const nLen = _normal.length();
          if (nLen > 1e-12) {
            _normal.divideScalar(nLen);
            collectedTris.push({
              a: pA,
              b: pB,
              c: pC,
              normal: [_normal.x, _normal.y, _normal.z],
            });
          }
          return false;
        },
      });
    }
  }

  vertexCandidates.sort((a, b) => a.dist - b.dist);
  let bestVertex: [number, number, number] | null = null;
  let bestVertexDist = Infinity;
  for (const cand of vertexCandidates) {
    if (!isPointOccluded(cand.point, cand.sp)) {
      bestVertex = cand.point;
      bestVertexDist = cand.dist;
      break;
    }
  }

  if (bestVertex) {
    return {
      point: bestVertex,
      snapType: 'vertex',
      debug: {
        tris: collectedTris.length,
        edges: 0,
        nearestVertexPx: Math.round(bestVertexDist * 10) / 10,
        nearestEdgePx: null,
      },
    };
  }

  // Edge snap: detect feature edges (dihedral angle > 5 deg or boundary) + wire segments
  interface EdgeEntry {
    count: number;
    a: [number, number, number];
    b: [number, number, number];
    normals: [number, number, number][];
  }
  const edgeMap = new Map<string, EdgeEntry>();
  const registerEdge = (
    a: [number, number, number],
    b: [number, number, number],
    normal: [number, number, number],
  ) => {
    const kA = makePointKey(a, invPrecision);
    const kB = makePointKey(b, invPrecision);
    const key = kA < kB ? `${kA}|${kB}` : `${kB}|${kA}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.normals.push(normal);
    } else {
      edgeMap.set(key, { count: 1, a, b, normals: [normal] });
    }
  };

  for (const tri of collectedTris) {
    registerEdge(tri.a, tri.b, tri.normal);
    registerEdge(tri.b, tri.c, tri.normal);
    registerEdge(tri.c, tri.a, tri.normal);
  }

  const candidateEdges: Array<[[number, number, number], [number, number, number]]> = [...wireSegments];
  for (const edge of edgeMap.values()) {
    if (edge.count === 1 || edge.count >= 3) {
      candidateEdges.push([edge.a, edge.b]);
    } else if (edge.count === 2) {
      const [n1, n2] = edge.normals;
      const dot = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
      if (dot < COPLANAR_COS_THRESHOLD) {
        candidateEdges.push([edge.a, edge.b]);
      }
    }
  }

  const edgeCandidates: SnapCandidate[] = [];
  let nearestEdgePx = Infinity;

  for (const [a, b] of candidateEdges) {
    const pt = closestPointOnSegmentToRay(rayOrigin, rayDir, a, b);
    if (isPointClipped(pt[0], pt[1], pt[2], clippingPlanes)) continue;
    const d = depthAlongRay(pt[0], pt[1], pt[2]);
    if (d <= 0 || d > maxCandidateDepth) continue;
    _vA.set(pt[0], pt[1], pt[2]);
    const sp = projectToScreen(_vA, camera, width, height);
    if (!sp) continue;
    const dist = Math.hypot(sp[0] - screenX, sp[1] - screenY);
    if (dist < nearestEdgePx) nearestEdgePx = dist;
    if (dist <= radiusPx) {
      edgeCandidates.push({ point: pt, sp, dist, edge: [a, b] });
    }
  }

  edgeCandidates.sort((a, b) => a.dist - b.dist);
  visRaysLeft = MAX_VIS_RAYS;
  let bestEdgePoint: [number, number, number] | null = null;
  let bestEdgePair: [[number, number, number], [number, number, number]] | undefined;
  for (const cand of edgeCandidates) {
    if (!isPointOccluded(cand.point, cand.sp)) {
      bestEdgePoint = cand.point;
      bestEdgePair = cand.edge;
      break;
    }
  }

  const debug = {
    tris: collectedTris.length,
    edges: candidateEdges.length,
    nearestVertexPx: Number.isFinite(nearestVertexPx) ? Math.round(nearestVertexPx * 10) / 10 : null,
    nearestEdgePx: Number.isFinite(nearestEdgePx) ? Math.round(nearestEdgePx * 10) / 10 : null,
  };

  if (bestEdgePoint) {
    return { point: bestEdgePoint, snapType: 'edge', snapEdge: bestEdgePair, debug };
  }

  if (!centerHit) return null;

  return {
    point: [centerHit.point.x, centerHit.point.y, centerHit.point.z],
    snapType: 'face',
    debug,
  };
}

/**
 * Fallback unsnapped 3D point on a plane facing the camera through `anchorPoint`
 * (used so the rubber-band preview line follows the cursor over empty space).
 */
export function getUnsnappedPointOnPlane(params: {
  camera: THREE.Camera;
  raycaster: THREE.Raycaster;
  screenX: number;
  screenY: number;
  width: number;
  height: number;
  anchorPoint: [number, number, number] | null;
  fallbackTarget: THREE.Vector3;
}): [number, number, number] | null {
  const { camera, raycaster, screenX, screenY, width, height, anchorPoint, fallbackTarget } = params;
  if (width <= 0 || height <= 0) return null;

  const ndcX = (screenX / width) * 2 - 1;
  const ndcY = -(screenY / height) * 2 + 1;
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

  const planeOrigin = anchorPoint
    ? _vA.set(anchorPoint[0], anchorPoint[1], anchorPoint[2])
    : _vA.copy(fallbackTarget);
  const camDir = camera.getWorldDirection(_vB);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, planeOrigin);
  const out = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, out)) return null;
  return [out.x, out.y, out.z];
}
