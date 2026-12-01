import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { createViewerEngine } from '../viewer/engine';
import { createViewerHandle } from '../viewer/handle';
import { syncLayers } from '../viewer/layerSync';
import { applyNavMode } from '../viewer/navMode';
import { createSelectionApi } from '../viewer/selectionApi';
import type { ViewerCallbacks, ViewerContext, ViewerHandle, ViewerProps } from '../viewer/types';

export type { ViewLayer, ViewerHandle } from '../viewer/types';

/* Khung nhìn Three.js. Engine (renderer/camera/controls, tương tác, 1st Person, minimap…) nằm ở `src/viewer/` và chỉ được tạo một
 * lần khi mount; component này nối props React vào engine bằng các effect nhỏ. Mỗi file là một layer (SceneModel riêng), tất cả
 * quy về mét trong một gốc chung để chồng lên nhau. Chọn xuyên mọi layer (giao điểm gần nhất). Chỉ render khi có thay đổi
 * (camera, kích thước, tùy chọn, chọn/ẩn) nên lúc đứng yên GPU nghỉ. */
const Viewer = forwardRef<ViewerHandle, ViewerProps>(function Viewer(
  {
    layers,
    highlightKey,
    edges,
    light,
    contrast,
    navCommand = 'orbit',
    firstPerson = false,
    sectionType = null,
    measureUnit = 'm',
    measurePrecision = 'Auto',
    onLayerSize,
    onSelect,
    onHiddenChange,
    onFaceAlignedChange,
    onMeasureStateChange,
  },
  ref,
) {
  const mountRef = useRef<HTMLDivElement>(null);
  const measureLayerRef = useRef<HTMLDivElement>(null);
  const fpsRef = useRef<HTMLSpanElement>(null);
  const fpsDotRef = useRef<HTMLSpanElement>(null);
  const ctx = useRef<ViewerContext | null>(null);

  // callback giữ trong ref để đổi callback không làm dựng lại scene
  const cbs = useRef<ViewerCallbacks>({});
  cbs.current = { onSelect, onHiddenChange, onLayerSize, onFaceAlignedChange, onMeasureStateChange };

  const selection = useMemo(() => createSelectionApi(() => ctx.current, () => cbs.current), []);
  const handle = useMemo(() => createViewerHandle(() => ctx.current, selection), [selection]);
  useImperativeHandle(ref, () => handle, [handle]);

  // --- khởi tạo / dọn dẹp engine
  useEffect(() => {
    const el = mountRef.current;
    const measureEl = measureLayerRef.current;
    if (!el || !measureEl) return;
    const engine = createViewerEngine({
      el,
      measureEl,
      fps: { text: fpsRef.current, dot: fpsDotRef.current },
      selection,
      callbacks: () => cbs.current,
      getHandle: () => handle,
    });
    ctx.current = engine.ctx;
    return () => {
      engine.dispose();
      ctx.current = null;
    };
  }, [selection, handle]);

  // --- tương phản (bộ lọc trên canvas: áp lên cả cạnh/kính, không cần dựng lại cảnh)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.renderer.domElement.style.filter = contrast === 1 ? '' : `contrast(${contrast})`;
  }, [contrast]);

  // --- nền
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.scene.background = new THREE.Color(light ? 0xffffff : 0x1b1e24);
    c.invalidate();
  }, [light]);

  // --- đồng bộ layer: tạo / thay / gỡ SceneModel theo (key, data); cập nhật hiện/ẩn
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    syncLayers(c, layers, edges, selection, () => cbs.current);
  }, [layers, edges, selection]);

  // --- tô sáng cả model của file được chọn tên
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    for (const l of c.layers.values()) l.model.setHighlight(l.key === highlightKey);
    c.invalidate();
  }, [highlightKey, layers]);

  // --- cạnh
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    for (const l of c.layers.values()) l.model.setEdgesVisible(edges);
    c.invalidate();
  }, [edges]);

  // --- điều khiển tương tác (Orbit / Pan / Zoom tách riêng chuẩn Autodesk)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    applyNavMode(c, navCommand, firstPerson);
  }, [navCommand, firstPerson]);

  // --- 1st Person (camera perspective, đi bộ) — độc lập với công cụ đang chọn nên đo được khi đang đi
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (firstPerson) c.firstPerson.enter(); else c.firstPerson.exit();
  }, [firstPerson]);

  // --- đơn vị & độ chính xác thước đo
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.measure.setUnit(measureUnit);
    c.measure.setPrecision(measurePrecision);
  }, [measureUnit, measurePrecision]);

  // --- mặt phẳng cắt (Section Cut)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (!sectionType) {
      c.renderer.clippingPlanes = [];
    } else {
      const normal = sectionType === 'x' ? new THREE.Vector3(-1, 0, 0)
        : sectionType === 'y' ? new THREE.Vector3(0, -1, 0)
          : new THREE.Vector3(0, 0, -1);
      c.renderer.clippingPlanes = [new THREE.Plane(normal, 0)];
    }
    c.updateSectionCaps();
    c.invalidate();
  }, [sectionType]);

  return (
    <div ref={mountRef} className="viewer">
      <div
        ref={measureLayerRef}
        id="measure-markup-layer"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 12 }}
      />
      <div className="viewer-fps-badge" title="Tốc độ khung hình (FPS)">
        <span ref={fpsDotRef} className="fps-dot" />
        <span ref={fpsRef} className="fps-value">-- FPS</span>
      </div>
    </div>
  );
});

export default Viewer;
