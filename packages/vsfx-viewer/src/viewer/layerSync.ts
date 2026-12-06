import * as THREE from 'three';
import { SceneModel, SelectionController } from '../vsfx';
import { isLowMemoryDevice } from '../vsfx/device';
import { goHome } from './viewFit';
import { applyCameraRange, flatFit, setOrthoHalf, setSheetControls } from './cameraUtils';
import type { SelectionApi } from './selectionApi';
import type { LayerState, ViewLayer, ViewerCallbacks, ViewerContext } from './types';

/**
 * Đồng bộ danh sách layer React → scene: tạo / thay / gỡ SceneModel theo (key, data); cập nhật hiện/ẩn.
 * Layer đầu tiên quyết định gốc chung và vị trí camera; các file chồng sau giữ nguyên toạ độ dự án.
 */
export function syncLayers(
  c: ViewerContext,
  layers: ViewLayer[],
  edges: boolean,
  selection: SelectionApi,
  callbacks: () => ViewerCallbacks,
) {
  const wanted = new Map(layers.map(l => [l.key, l]));
  // còn giữ lại layer nào từ trước không? Không (mở file mới thay toàn bộ) -> đặt lại gốc + camera theo file mới.
  // Có (thêm file chồng, dựng lại lưới khi đổi tùy chọn) -> giữ nguyên gốc và camera.
  const keepsAny = [...c.layers.keys()].some(k => wanted.has(k));
  let changed = false;

  for (const [key, st] of c.layers) {
    const w = wanted.get(key);
    if (w && w.data === st.data) continue;
    // bị gỡ hoặc dựng lại lưới (đổi tùy chọn kính / màu debug)
    if (c.active === st) { c.active = null; callbacks().onSelect?.(null); }
    c.world.remove(st.holder);
    st.selection.dispose();
    st.model.dispose();
    c.layers.delete(key);
    changed = true;
  }
  if (!keepsAny) { c.anchored = false; c.world.position.set(0, 0, 0); setSheetControls(c, false); }

  for (const l of layers) {
    if (c.layers.has(l.key)) continue;
    const s = l.unitMM / 1000;               // số mét của 1 đơn vị file
    const model = new SceneModel(l.data, c.invalidate);
    model.setEnvironment(c.envMap);
    const holder = new THREE.Group();
    holder.scale.setScalar(s);
    holder.add(model.group);
    c.world.add(holder);
    const st: LayerState = { key: l.key, name: l.name, data: l.data, holder, model, selection: null as unknown as SelectionController };
    st.selection = new SelectionController(model, {
      onSelect: () => selection.reportSelection(),
      onHiddenChange: () => selection.reportHidden(),
      invalidate: c.invalidate,
    }, s);
    st.selection.setResolution(...c.size);
    st.selection.setStyle(c.selectionStyle);
    model.setEdgesVisible(edges);
    c.layers.set(l.key, st);
    changed = true;

    // kích thước của riêng layer (m), theo trục file: Box3 trong hệ `world` rồi đổi (x, z, y) -> (dài, rộng, cao)
    c.world.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    callbacks().onLayerSize?.(l.key, [size.x, size.z, size.y]);

    if (!c.anchored) {
      const prev = (c as any).__framed ? { pos: c.camera.position.clone(), tgt: c.controls.target.clone(), zoom: (c.camera as THREE.OrthographicCamera).zoom } : null;   // đã có khung nhìn trước đó (đổi sheet): hoạt ảnh mượt thay vì nhảy
      // Layer đầu tiên quyết định gốc chung (các file chồng sau giữ nguyên toạ độ dự án) và vị trí camera
      const center = box.getCenter(new THREE.Vector3());
      c.world.position.sub(center);
      const r = Math.max(size.x, size.y, size.z) || 1;
      c.modelRadius = r;
      // file bản vẽ (sheet): nhìn thẳng từ trên xuống, trục Y của giấy hướng lên màn hình (y file = −z Three)
      if (l.data.sheet || l.data.plan) { c.camera.position.set(0, r * 1.1, r * 0.002); setSheetControls(c, true); }
      else c.camera.position.set(-1, 1, 1).normalize().multiplyScalar(r * 1.2);   // góc iso (-1,1,1) TOP-LEFT-FRONT, cùng hướng với nút Home
      applyCameraRange(c, c.camera, r, true);
      const flat = l.data.sheet || l.data.plan;
      const fit = flat ? flatFit(size, new THREE.Vector3(), c.size[0], c.size[1]) : null;   // bản vẽ: vừa khít cả tờ trong vùng nhìn thực tế (trừ thanh công cụ)
      if (fit) { setOrthoHalf(c, fit.half); c.camera.position.z += fit.center.z; }
      c.controls.target.set(0, 0, fit ? fit.center.z : 0);
      c.controls.maxDistance = Math.max(r * 20, 5000);
      c.controls.minDistance = Math.min(0.01, Math.max(0.0005, r * 0.001));
      c.controls.update();
      c.anchored = true;
      (c as any).__framed = true;
      if (prev && flat) {   // trả camera về chỗ cũ rồi bay mượt tới khung vừa tờ mới (cùng hoạt ảnh nút Home)
        c.camera.position.copy(prev.pos); c.controls.target.copy(prev.tgt);
        (c.camera as THREE.OrthographicCamera).zoom = prev.zoom; c.camera.updateProjectionMatrix(); c.controls.update();
        c.world.updateMatrixWorld(true);
        goHome(c);
      }
    }
    c.world.updateMatrixWorld(true);         // mesh con tắt matrixAutoUpdate nên phải cập nhật tường minh
    if (!isLowMemoryDevice()) model.warmBvh();   // điện thoại: BVH dựng lúc chọn lần đầu (dựng sẵn cho file lớn tốn thêm trăm MB RAM)
  }
  for (const l of layers) {
    const st = c.layers.get(l.key);
    if (st && st.holder.visible !== l.visible) {
      st.holder.visible = l.visible;
      if (!l.visible && c.active === st) selection.selectIn(null, null);
      changed = true;
    }
  }
  if (changed) { selection.reportHidden(); c.invalidate(); }
}
