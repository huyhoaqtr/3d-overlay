import * as THREE from 'three';
import { posRange } from '../../vsfx/buildScene';
import type { ViewerContext } from '../types';

/** Nắp mặt cắt (section cap): khi có mặt phẳng cắt, tô kín phần ruột khối đặc bị cắt bằng stencil + tấm sọc vàng/đen. */
export function createSectionCaps(c: ViewerContext) {
  const clear = () => {
    const mats = new Set<THREE.Material>();
    c.capGroup.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach(mt => mats.add(mt));
        else mats.add(m.material);
      }
      if (m.userData.ownGeo && m.geometry) m.geometry.dispose();
    });
    mats.forEach(mt => mt.dispose());
    c.capGroup.clear();
  };
  const update = () => {
    clear();
    const planes = c.renderer.clippingPlanes;
    if (!planes.length) return;
    c.world.updateMatrixWorld(true);
    const capSize = Math.max(1000, c.modelRadius * 10);
    const zAxis = new THREE.Vector3(0, 0, 1);
    const invM = new THREE.Matrix4();
    const tmpV = new THREE.Vector3();

    for (let pi = 0; pi < planes.length; pi++) {
      const plane = planes[pi];
      const orderBase = 10 + pi * 3;
      const stencilBackMat = new THREE.MeshBasicMaterial({
        side: THREE.BackSide, colorWrite: false, depthWrite: false, depthTest: false,
        stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp,
      });
      const stencilFrontMat = new THREE.MeshBasicMaterial({
        side: THREE.FrontSide, colorWrite: false, depthWrite: false, depthTest: false,
        stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp,
      });

      for (const l of c.layers.values()) {
        if (!l.holder.visible) continue;
        invM.copy(l.model.group.matrixWorld).invert();
        const localPlane = plane.clone().applyMatrix4(invM);
        const chunks: Float32Array[] = [];
        let totalFloats = 0;

        for (const [id, parts] of l.model.parts) {
          if (l.model.isHidden(id)) continue;
          let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
          let hasOpaque = false;
          for (const { batch, range } of parts) {
            if (batch.kind === 'wire' || batch.kind === 'glass') continue;
            hasOpaque = true;
            const p = posRange(batch, range.vStart, range.vCount);
            for (let i = 0; i < p.length; i += 3) {
              const x = p[i], y = p[i + 1], z = p[i + 2];
              if (x < mnx) mnx = x; if (x > mxx) mxx = x;
              if (y < mny) mny = y; if (y > mxy) mxy = y;
              if (z < mnz) mnz = z; if (z > mxz) mxz = z;
            }
          }
          if (!hasOpaque || mnx > mxx) continue;
          // Bỏ qua entity không cắt qua mặt phẳng cắt
          let minD = Infinity, maxD = -Infinity;
          for (let k = 0; k < 8; k++) {
            tmpV.set(k & 1 ? mxx : mnx, k & 2 ? mxy : mny, k & 4 ? mxz : mnz);
            const d = localPlane.distanceToPoint(tmpV);
            if (d < minD) minD = d;
            if (d > maxD) maxD = d;
          }
          if (minD > 0 || maxD < 0) continue;

          // Định lý phân kỳ: khối kín luôn có tổng vector pháp tuyến có trọng số diện tích = 0; mặt hở (cây, mũi tên) có tỉ lệ > 0.02 -> bỏ qua
          let sx = 0, sy = 0, sz = 0, totalA = 0;
          const entityArrays: Float32Array[] = [];
          for (const { batch, range } of parts) {
            if (batch.kind === 'wire' || batch.kind === 'glass') continue;
            const p = posRange(batch, range.vStart, range.vCount);
            entityArrays.push(p);
            for (let i = 0; i + 8 < p.length; i += 9) {
              const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
              const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
              const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
              sx += nx; sy += ny; sz += nz;
              totalA += Math.hypot(nx, ny, nz);
            }
          }
          if (!totalA || Math.hypot(sx, sy, sz) > totalA * 0.02) continue;
          for (const p of entityArrays) { chunks.push(p); totalFloats += p.length; }
        }

        if (!totalFloats) continue;
        const merged = new Float32Array(totalFloats);
        let off = 0;
        for (const ch of chunks) { merged.set(ch, off); off += ch.length; }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(merged, 3));

        const proxy = new THREE.Group();
        proxy.matrixAutoUpdate = false;
        proxy.matrix.copy(l.model.group.matrixWorld);
        const back = new THREE.Mesh(geo, stencilBackMat);
        const front = new THREE.Mesh(geo, stencilFrontMat);
        back.userData.ownGeo = true;
        back.raycast = () => { }; front.raycast = () => { };
        back.renderOrder = orderBase; front.renderOrder = orderBase;
        proxy.add(back, front);
        c.capGroup.add(proxy);
      }
      const capGeo = new THREE.PlaneGeometry(capSize, capSize);
      const capMat = new THREE.ShaderMaterial({
        uniforms: {
          uBase: { value: new THREE.Color(0xfcad03) },
          uStripe: { value: new THREE.Color(0x000000) },
        },
        vertexShader: `
          void main() {
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uBase;
          uniform vec3 uStripe;
          void main() {
            float d = mod(gl_FragCoord.x + gl_FragCoord.y, 9.0);
            vec3 col = d < 1.5 ? uStripe : uBase;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }
        `,
        side: THREE.DoubleSide,
        stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ZeroStencilOp, stencilZFail: THREE.ZeroStencilOp, stencilZPass: THREE.ZeroStencilOp,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      });
      const capMesh = new THREE.Mesh(capGeo, capMat);
      capMesh.userData.ownGeo = true;
      plane.coplanarPoint(capMesh.position);
      capMesh.position.addScaledVector(plane.normal, 1e-4);
      capMesh.quaternion.setFromUnitVectors(zAxis, plane.normal);
      capMesh.renderOrder = orderBase + 1;
      capMesh.raycast = () => { };
      c.capGroup.add(capMesh);
    }
  };

  return { update, clear };
}
