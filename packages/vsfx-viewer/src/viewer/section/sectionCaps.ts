import * as THREE from 'three';
import { copyPartTris, expandPartBox, triVertCount, type Batch, type EntityPart, type InstGroup, type PartRange, type SceneModel } from '../../vsfx/buildScene';
import { isLowMemoryDevice } from '../../vsfx/device';
import type { ViewerContext } from '../types';

/* Nắp mặt cắt (section cap): khi có mặt phẳng cắt, tô kín phần ruột khối đặc bị cắt bằng stencil + tấm sọc vàng/đen.
 *
 * Stencil đếm chẵn/lẻ mặt trước/sau của các khối kín cắt qua mặt phẳng. Trước đây mỗi lần cập nhật CHÉP lại toàn bộ tam giác
 * (không index, 36 byte/tam giác) của các khối đó hai lần (từng entity rồi gộp) và tải lên GPU một geometry mới; còn hộp bao entity
 * thì tính lại bằng cách quét mọi đỉnh của model. MP14-CTD…_250619.vsfx, mặt cắt Z giữa công trình: nắp 7 triệu tam giác, ~1 s và
 * ~480 MB cấp phát MỖI lần (kéo mặt cắt gọi 7 lần/giây) -> iPad tràn RAM.
 * Bây giờ:
 * - hộp bao (chỉ phần đặc) + số tam giác + "khối kín?" của entity tính một lần cho mỗi model (kín: lười, lần đầu entity chạm mặt cắt);
 * - phần nướng KHÔNG chép đỉnh: mesh stencil dùng CHUNG thuộc tính position của batch (đã có trên GPU), chỉ có index riêng gồm các đoạn
 *   của entity bị cắt (2–4 byte/đỉnh tam giác, chép thẳng từ index gốc). Mẫu lặp: InstancedMesh trên hình học mẫu + ma trận các instance bị cắt;
 * - buffer index / ma trận giữ lại giữa các lần cập nhật (ghi đè + drawRange, chỉ cấp phát lại khi phải lớn hơn) -> kéo không sinh rác;
 * - chỉ khi đang bung (explode: offset trên GPU, mesh stencil không có shader bung) mới chép đỉnh của phần nướng, cũng vào buffer dùng lại;
 * - máy ít RAM: đang kéo mà nắp quá lớn thì tạm ẩn nắp, dựng lúc thả; quá trần thì bỏ nắp. */

const LOW_MEM = isLowMemoryDevice();
/** đang kéo (máy ít RAM): nắp nhiều tam giác hơn thì tạm ẩn nắp, dựng khi thả — giữ khung hình mượt (MP14 giữa công trình: 7 triệu tam giác, 2 lượt stencil) */
const DRAG_MAX_TRIS = LOW_MEM ? 3_000_000 : Infinity;
/** trần cứng số tam giác nắp (máy ít RAM): vượt thì không vẽ nắp. Bộ nhớ nắp giờ nhỏ (MP14: ~14 MB index + 26 MB position batch bị ghim) nên trần này chủ yếu chặn chi phí vẽ */
const MAX_TRIS = LOW_MEM ? 12_000_000 : Infinity;
/** bộ đệm tạm (kiểm tra khối kín) lớn hơn ngưỡng này thì trả lại sau mỗi lần cập nhật */
const SCRATCH_KEEP = 1 << 20;

const solid = (b: Batch) => b.kind !== 'wire' && b.kind !== 'glass';

/** Thông tin entity cố định của một model (vị trí gốc, hệ `model.group`). */
interface CapInfo {
  /** entity có phần đặc */
  ids: Uint32Array;
  /** hộp bao phần đặc, 6 số mỗi mục của `ids` */
  boxes: Float32Array;
  /** số tam giác phần đặc */
  tris: Float64Array;
  /** khối kín? −1 chưa biết, 0 hở, 1 kín (theo chỉ số trong `ids`) */
  closed: Int8Array;
}
const infoCache = new WeakMap<SceneModel, CapInfo>();

function capInfo(model: SceneModel): CapInfo {
  let info = infoCache.get(model);
  if (info) return info;
  const ids: number[] = [], boxes: number[] = [], tris: number[] = [];
  const mn = [0, 0, 0], mx = [0, 0, 0];
  for (const [id, parts] of model.parts) {
    mn[0] = mn[1] = mn[2] = Infinity; mx[0] = mx[1] = mx[2] = -Infinity;
    let t = 0;
    for (const p of parts) {
      if (!solid(p.batch)) continue;
      expandPartBox(p, mn, mx);
      t += triVertCount(p.range) / 3;
    }
    if (!(mn[0] <= mx[0]) || !t) continue;
    ids.push(id); boxes.push(mn[0], mn[1], mn[2], mx[0], mx[1], mx[2]); tris.push(t);
  }
  info = { ids: Uint32Array.from(ids), boxes: Float32Array.from(boxes), tris: Float64Array.from(tris), closed: new Int8Array(ids.length).fill(-1) };
  infoCache.set(model, info);
  return info;
}

let scratch = new Float32Array(0);
/** Định lý phân kỳ: khối kín luôn có tổng vector pháp tuyến có trọng số diện tích = 0; mặt hở (cây, mũi tên) có tỉ lệ > 0.02 -> không làm nắp. */
function isClosed(parts: EntityPart[]): boolean {
  let sx = 0, sy = 0, sz = 0, totalA = 0;
  for (const part of parts) {
    if (!solid(part.batch)) continue;
    const n = triVertCount(part.range) * 3;
    if (scratch.length < n) scratch = new Float32Array(n);
    copyPartTris(part, scratch, 0);
    const p = scratch;
    for (let i = 0; i + 8 < n; i += 9) {
      const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
      const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      sx += nx; sy += ny; sz += nz;
      totalA += Math.hypot(nx, ny, nz);
    }
  }
  return totalA > 0 && Math.hypot(sx, sy, sz) <= totalA * 0.02;
}

const noRaycast = () => { };
const grow = (need: number, max: number) => Math.min(max, Math.max(need, Math.ceil(need * 1.25)));

/** Mesh stencil của một batch nướng: chung position với batch, index riêng (dùng lại giữa các lần cập nhật). */
interface BatchCap { geo: THREE.BufferGeometry; idx: THREE.BufferAttribute; back: THREE.Mesh; front: THREE.Mesh }
/** Mesh stencil của một nhóm instance: InstancedMesh trên hình học mẫu, ma trận riêng (dùng lại). */
interface InstCap { attr: THREE.InstancedBufferAttribute; meshes: THREE.InstancedMesh[] }
/** Phần nướng khi đang bung: đỉnh chép (đã cộng offset bung). */
interface CopyCap { geo: THREE.BufferGeometry; pos: THREE.BufferAttribute; back: THREE.Mesh; front: THREE.Mesh }
interface LayerCap { proxy: THREE.Group; batches: Map<Batch, BatchCap>; insts: Map<InstGroup, InstCap>; copy: CopyCap | null }
interface PlaneCap { group: THREE.Group; backMat: THREE.Material; frontMat: THREE.Material; capMesh: THREE.Mesh; layers: Map<SceneModel, LayerCap> }

/** Bỏ geometry stencil dùng chung position với batch: tháo position trước để renderer chỉ xoá buffer index của nó, không xoá buffer đỉnh của batch. */
function disposeShared(geo: THREE.BufferGeometry) {
  geo.deleteAttribute('position');
  geo.dispose();
}
function pin(b: Batch, d: 1 | -1) {
  b.capPins = (b.capPins ?? 0) + d;
  // batch đã bị paging GPU giải phóng: mesh stencil đã tải lại position -> trả lại buffer đó khi không còn dùng
  if (d < 0 && !b.capPins && b.resident === false) b.mesh.geometry.dispose();
}

export function createSectionCaps(c: ViewerContext) {
  const planesCap: PlaneCap[] = [];
  let cand = new Uint32Array(1024);

  const freeLayer = (lc: LayerCap) => {
    for (const [b, bc] of lc.batches) { disposeShared(bc.geo); pin(b, -1); }
    for (const ic of lc.insts.values()) for (const m of ic.meshes) m.dispose();   // InstancedMesh.dispose: xoá buffer ma trận; hình học mẫu giữ nguyên
    lc.copy?.geo.dispose();
    lc.proxy.removeFromParent();
  };
  const freePlane = (ps: PlaneCap) => {
    for (const lc of ps.layers.values()) freeLayer(lc);
    ps.backMat.dispose(); ps.frontMat.dispose();
    ps.capMesh.geometry.dispose(); (ps.capMesh.material as THREE.Material).dispose();
    ps.group.removeFromParent();
  };
  const clear = () => {
    for (const ps of planesCap) freePlane(ps);
    planesCap.length = 0;
    c.capGroup.clear();
    if (scratch.length > SCRATCH_KEEP) scratch = new Float32Array(0);
  };

  const newPlane = (pi: number): PlaneCap => {
    const orderBase = 10 + pi * 3;
    const backMat = new THREE.MeshBasicMaterial({
      side: THREE.BackSide, colorWrite: false, depthWrite: false, depthTest: false,
      stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp,
    });
    const frontMat = new THREE.MeshBasicMaterial({
      side: THREE.FrontSide, colorWrite: false, depthWrite: false, depthTest: false,
      stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp,
    });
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
    const capMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), capMat);
    capMesh.renderOrder = orderBase + 1;
    capMesh.raycast = noRaycast;
    const group = new THREE.Group();
    group.add(capMesh);
    c.capGroup.add(group);
    return { group, backMat, frontMat, capMesh, layers: new Map() };
  };

  const stencilPair = (ps: PlaneCap, geo: THREE.BufferGeometry, matrix: THREE.Matrix4 | null, order: number): [THREE.Mesh, THREE.Mesh] => {
    const back = new THREE.Mesh(geo, ps.backMat), front = new THREE.Mesh(geo, ps.frontMat);
    for (const m of [back, front]) {
      m.raycast = noRaycast;
      m.renderOrder = order;
      m.matrixAutoUpdate = false;
      if (matrix) m.matrix.copy(matrix);
    }
    return [back, front];
  };

  /** Entity (đặc, kín, đang hiện) có hộp bao cắt qua mặt phẳng -> `cand[from..]`; trả số entity và số tam giác. */
  const collect = (model: SceneModel, localPlane: THREE.Plane, from: number) => {
    const info = capInfo(model);
    const { ids, boxes, tris, closed } = info;
    const nx = localPlane.normal.x, ny = localPlane.normal.y, nz = localPlane.normal.z, w = localPlane.constant;
    let n = from, total = 0;
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      if (model.isHidden(id)) continue;
      const off = model.explodeOffset(id);
      const o = k * 6;
      let x0 = boxes[o], y0 = boxes[o + 1], z0 = boxes[o + 2], x1 = boxes[o + 3], y1 = boxes[o + 4], z1 = boxes[o + 5];
      if (off) { x0 += off[0]; x1 += off[0]; y0 += off[1]; y1 += off[1]; z0 += off[2]; z1 += off[2]; }
      // khoảng cách nhỏ / lớn nhất của 8 góc hộp tới mặt phẳng
      const dMin = (nx >= 0 ? nx * x0 : nx * x1) + (ny >= 0 ? ny * y0 : ny * y1) + (nz >= 0 ? nz * z0 : nz * z1) + w;
      const dMax = (nx >= 0 ? nx * x1 : nx * x0) + (ny >= 0 ? ny * y1 : ny * y0) + (nz >= 0 ? nz * z1 : nz * z0) + w;
      if (dMin > 0 || dMax < 0) continue;
      if (closed[k] < 0) closed[k] = isClosed(model.parts.get(id)!) ? 1 : 0;
      if (!closed[k]) continue;
      if (n >= cand.length) { const a = new Uint32Array(cand.length * 2); a.set(cand); cand = a; }
      cand[n++] = id;
      total += tris[k];
    }
    return { count: n - from, tris: total };
  };

  /** Dựng / cập nhật mesh stencil của một layer từ danh sách entity `cand[from, from + count)`. */
  const buildLayer = (ps: PlaneCap, pi: number, model: SceneModel, from: number, count: number) => {
    const order = 10 + pi * 3;
    let lc = ps.layers.get(model);
    if (!lc) {
      const proxy = new THREE.Group();
      proxy.matrixAutoUpdate = false;
      ps.group.add(proxy);
      lc = { proxy, batches: new Map(), insts: new Map(), copy: null };
      ps.layers.set(model, lc);
    }
    lc.proxy.matrix.copy(model.group.matrixWorld);
    lc.proxy.matrixWorldNeedsUpdate = true;
    const exploded = model.explodeFactor !== 0;   // GPU explode: đỉnh phần nướng chỉ dời trong shader -> chép đỉnh đã cộng offset

    // gom đoạn theo batch / instance theo nhóm
    const ranges = new Map<Batch, PartRange[]>();
    const insts = new Map<InstGroup, number[]>();
    const copyParts: EntityPart[] = [], copyIds: number[] = [];
    let copyFloats = 0;
    for (let k = from; k < from + count; k++) {
      const id = cand[k];
      for (const part of model.parts.get(id)!) {
        const b = part.batch;
        if (!solid(b)) continue;
        if (part.inst) {
          const g = part.inst.group;
          if (b !== g.parts.find(solid)) continue;   // mỗi instance một lần (các part của mẫu dùng chung ma trận)
          const list = insts.get(g);
          if (list) list.push(part.inst.index); else insts.set(g, [part.inst.index]);
        } else if (exploded) {
          copyParts.push(part); copyIds.push(id);
          copyFloats += triVertCount(part.range) * 3;
        } else {
          const list = ranges.get(b);
          if (list) list.push(part.range); else ranges.set(b, [part.range]);
        }
      }
    }

    // --- phần nướng: index riêng trên position chung
    for (const [b, bc] of lc.batches) if (!ranges.has(b)) { disposeShared(bc.geo); bc.back.removeFromParent(); bc.front.removeFromParent(); lc.batches.delete(b); pin(b, -1); }
    for (const [b, list] of ranges) {
      const src = b.vIndexOrig ?? b.vIndex;
      let need = 0;
      for (const r of list) need += r.iCount !== undefined ? (src ? r.iCount : 0) : r.vCount;
      let bc = lc.batches.get(b);
      if (bc && bc.idx.count < need) { disposeShared(bc.geo); bc.back.removeFromParent(); bc.front.removeFromParent(); lc.batches.delete(b); pin(b, -1); bc = undefined; }
      if (!bc) {
        const nVerts = (b.posQ ?? b.positions).length / 3;
        const cap = grow(need, src ? src.length : nVerts);
        const idx = new THREE.BufferAttribute(nVerts <= 65535 ? new Uint16Array(cap) : new Uint32Array(cap), 1);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', b.mesh.geometry.getAttribute('position'));
        geo.setIndex(idx);
        geo.boundingSphere = b.mesh.geometry.boundingSphere;   // cầu bao của cả batch (chứa phần nắp): không phải tính lại trên hàng triệu đỉnh
        const [back, front] = stencilPair(ps, geo, b.mesh.matrix, order);
        lc.proxy.add(back, front);
        bc = { geo, idx, back, front };
        lc.batches.set(b, bc);
        pin(b, 1);
      }
      const dst = bc.idx.array as Uint16Array | Uint32Array;
      let o = 0;
      for (const r of list) {
        if (r.iCount !== undefined) {
          if (!src) continue;
          dst.set(src.subarray(r.iStart!, r.iStart! + r.iCount), o); o += r.iCount;
        } else {
          for (let v = r.vStart, e = r.vStart + r.vCount; v < e; v++) dst[o++] = v;
        }
      }
      bc.idx.clearUpdateRanges(); bc.idx.addUpdateRange(0, o); bc.idx.needsUpdate = true;
      bc.geo.setDrawRange(0, o);
    }

    // --- mẫu lặp: InstancedMesh trên hình học mẫu, ma trận đang vẽ (đã gồm offset bung) của các instance bị cắt
    for (const [g, ic] of lc.insts) if (!insts.has(g)) { for (const m of ic.meshes) { m.dispose(); m.removeFromParent(); } lc.insts.delete(g); }
    for (const [g, list] of insts) {
      let ic = lc.insts.get(g);
      if (ic && ic.attr.count < list.length) { for (const m of ic.meshes) { m.dispose(); m.removeFromParent(); } lc.insts.delete(g); ic = undefined; }
      if (!ic) {
        const attr = new THREE.InstancedBufferAttribute(new Float32Array(grow(list.length, g.entityIds.length) * 16), 16);
        const meshes: THREE.InstancedMesh[] = [];
        for (const pb of g.parts) {
          if (!solid(pb)) continue;
          for (const mat of [ps.backMat, ps.frontMat]) {
            const im = new THREE.InstancedMesh(pb.mesh.geometry, mat, 0);
            im.instanceMatrix = attr;
            im.frustumCulled = false;
            im.raycast = noRaycast;
            im.renderOrder = order;
            im.matrixAutoUpdate = false;
            meshes.push(im);
          }
        }
        lc.proxy.add(...meshes);
        ic = { attr, meshes };
        lc.insts.set(g, ic);
      }
      const src = g.attr.array as Float32Array, dst = ic.attr.array as Float32Array;
      for (let i = 0; i < list.length; i++) dst.set(src.subarray(list[i] * 16, list[i] * 16 + 16), i * 16);
      ic.attr.clearUpdateRanges(); ic.attr.addUpdateRange(0, list.length * 16); ic.attr.needsUpdate = true;
      for (const m of ic.meshes) m.count = list.length;
    }

    // --- đang bung: chép đỉnh phần nướng (+ offset bung) vào buffer dùng lại
    if (lc.copy && lc.copy.pos.array.length < copyFloats) { lc.copy.geo.dispose(); lc.copy.back.removeFromParent(); lc.copy.front.removeFromParent(); lc.copy = null; }
    if (copyFloats && !lc.copy) {
      const pos = new THREE.BufferAttribute(new Float32Array(Math.ceil(copyFloats * 1.25 / 9) * 9), 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', pos);
      const [back, front] = stencilPair(ps, geo, null, order);
      back.frustumCulled = front.frustumCulled = false;
      lc.proxy.add(back, front);
      lc.copy = { geo, pos, back, front };
    }
    if (lc.copy) {
      const dst = lc.copy.pos.array as Float32Array;
      let o = 0;
      for (let i = 0; i < copyParts.length; i++) {
        const part = copyParts[i], n = triVertCount(part.range) * 3;
        copyPartTris(part, dst, o);
        const off = model.explodeOffset(copyIds[i]);
        if (off) for (let j = o; j < o + n; j += 3) { dst[j] += off[0]; dst[j + 1] += off[1]; dst[j + 2] += off[2]; }
        o += n;
      }
      lc.copy.pos.clearUpdateRanges(); lc.copy.pos.addUpdateRange(0, o); lc.copy.pos.needsUpdate = true;
      lc.copy.geo.setDrawRange(0, o / 3);
      lc.copy.back.visible = lc.copy.front.visible = o > 0;
    }
  };

  const invM = new THREE.Matrix4();
  const zAxis = new THREE.Vector3(0, 0, 1);
  /** `interactive`: đang kéo mặt cắt — nắp quá lớn (máy ít RAM) thì tạm ẩn thay vì dựng; lần gọi không có cờ (thả chuột, đổi ẩn/hiện…) dựng đầy đủ. */
  const update = (opts?: { interactive?: boolean }) => {
    const planes = c.renderer.clippingPlanes;
    if (!planes.length) { clear(); return; }
    while (planesCap.length > planes.length) freePlane(planesCap.pop()!);
    c.world.updateMatrixWorld(true);
    const capSize = Math.max(1000, c.modelRadius * 10);

    for (let pi = 0; pi < planes.length; pi++) {
      const plane = planes[pi];
      const ps = planesCap[pi] ??= newPlane(pi);
      const { capMesh } = ps;
      capMesh.scale.set(capSize, capSize, 1);
      plane.coplanarPoint(capMesh.position);
      capMesh.position.addScaledVector(plane.normal, 1e-4);
      capMesh.quaternion.setFromUnitVectors(zAxis, plane.normal);

      // 1) entity bị cắt của mọi layer đang hiện (rẻ: chỉ hộp bao) -> tổng số tam giác để quyết định có dựng không
      const jobs: { model: SceneModel; from: number; count: number }[] = [];
      let used = 0, tris = 0;
      for (const l of c.layers.values()) {
        if (!l.holder.visible) continue;
        invM.copy(l.model.group.matrixWorld).invert();
        const r = collect(l.model, plane.clone().applyMatrix4(invM), used);
        jobs.push({ model: l.model, from: used, count: r.count });
        used += r.count; tris += r.tris;
      }
      if (tris > MAX_TRIS || (opts?.interactive && tris > DRAG_MAX_TRIS)) {
        // quá lớn: tạm ẩn nắp (stencil cũ không còn khớp mặt phẳng mới); bỏ luôn buffer nếu vượt trần
        ps.group.visible = false;
        if (tris > MAX_TRIS) {
          for (const lc of ps.layers.values()) freeLayer(lc);
          ps.layers.clear();
          console.warn(`Nắp mặt cắt bỏ qua: ${Math.round(tris).toLocaleString()} tam giác > ${MAX_TRIS.toLocaleString()} (máy ít RAM)`);
        }
        continue;
      }
      ps.group.visible = true;
      // 2) dựng / cập nhật mesh stencil; layer không còn hiện thì trả buffer
      const live = new Set(jobs.map(j => j.model));
      for (const [m, lc] of ps.layers) if (!live.has(m)) { freeLayer(lc); ps.layers.delete(m); }
      for (const j of jobs) buildLayer(ps, pi, j.model, j.from, j.count);
    }
    if (scratch.length > SCRATCH_KEEP) scratch = new Float32Array(0);
  };

  return { update, clear };
}
