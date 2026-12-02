import { Canvas } from '@react-three/fiber';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createViewerHandle } from '../viewer/handle';
import { syncLayers } from '../viewer/layerSync';
import { applyNavMode } from '../viewer/navMode';
import { ViewerScene } from '../viewer/r3f/ViewerScene';
import { createSelectionApi } from '../viewer/selectionApi';
import { isLowMemoryDevice } from '../vsfx/device';
import type { ViewerCallbacks, ViewerContext, ViewerHandle, ViewerProps } from '../viewer/types';

export type { ViewLayer, ViewerHandle } from '../viewer/types';

/* Khung nhìn Three.js trên React Three Fiber. `<Canvas>` (R3F) lo renderer, kích thước và vòng lặp; engine của Viewer
 * (camera/controls, tương tác, 1st Person, minimap…) nằm ở `src/viewer/`, chạy trong `ViewerScene` bên dưới Canvas và báo
 * ngữ cảnh `ViewerContext` ra đây (`onEngine`). Các effect nhỏ dưới đây nối props React vào ngữ cảnh đó.
 * Mỗi file là một layer (SceneModel riêng), tất cả quy về mét trong một gốc chung để chồng lên nhau. Chọn xuyên mọi layer
 * (giao điểm gần nhất). Chỉ dựng lại cảnh khi có thay đổi (camera, kích thước, tùy chọn, chọn/ẩn) nên lúc đứng yên GPU nghỉ. */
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
    explode = 0,
    hideCube = false,
    measureUnit = 'm',
    measurePrecision = 'Auto',
    onLayerSize,
    onSelect,
    onHiddenChange,
    onFaceAlignedChange,
    onMeasureStateChange,
    onCameraSync,
  },
  ref,
) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [measureEl, setMeasureEl] = useState<HTMLDivElement | null>(null);
  const fpsRef = useRef<HTMLSpanElement>(null);
  const fpsDotRef = useRef<HTMLSpanElement>(null);

  // ngữ cảnh engine: ref cho các getter (handle, chọn), state để effect chạy lại khi engine sẵn sàng
  const ctx = useRef<ViewerContext | null>(null);
  const [engine, setEngine] = useState<ViewerContext | null>(null);
  const onEngine = useCallback((c: ViewerContext | null) => { ctx.current = c; setEngine(c); }, []);

  // callback giữ trong ref để đổi callback không làm dựng lại scene
  const cbs = useRef<ViewerCallbacks>({});
  cbs.current = { onSelect, onHiddenChange, onLayerSize, onFaceAlignedChange, onMeasureStateChange, onCameraSync };

  const selection = useMemo(() => createSelectionApi(() => ctx.current, () => cbs.current), []);
  const handle = useMemo(() => createViewerHandle(() => ctx.current, selection), [selection]);
  useImperativeHandle(ref, () => handle, [handle]);

  const fps = useMemo(() => ({
    get text() { return fpsRef.current; },
    get dot() { return fpsDotRef.current; },
  }), []);
  const getCallbacks = useCallback(() => cbs.current, []);
  const getHandle = useCallback(() => handle, [handle]);

  // --- tương phản (bộ lọc trên canvas: áp lên cả cạnh/kính, không cần dựng lại cảnh)
  useEffect(() => {
    if (!engine) return;
    engine.renderer.domElement.style.filter = contrast === 1 ? '' : `contrast(${contrast})`;
  }, [engine, contrast]);

  // --- đồng bộ layer: tạo / thay / gỡ SceneModel theo (key, data); cập nhật hiện/ẩn
  useEffect(() => {
    if (!engine) return;
    syncLayers(engine, layers, edges, selection, getCallbacks);
  }, [engine, layers, edges, selection, getCallbacks]);

  // --- tô sáng cả model của file được chọn tên
  useEffect(() => {
    if (!engine) return;
    for (const l of engine.layers.values()) l.model.setHighlight(l.key === highlightKey);
    engine.invalidate();
  }, [engine, highlightKey, layers]);

  // --- cạnh
  useEffect(() => {
    if (!engine) return;
    for (const l of engine.layers.values()) l.model.setEdgesVisible(edges);
    engine.invalidate();
  }, [engine, edges]);

  // --- điều khiển tương tác (Orbit / Pan / Zoom tách riêng chuẩn Autodesk)
  useEffect(() => {
    if (!engine) return;
    applyNavMode(engine, navCommand, firstPerson);
  }, [engine, navCommand, firstPerson]);

  // --- 1st Person (camera perspective, đi bộ) — độc lập với công cụ đang chọn nên đo được khi đang đi
  useEffect(() => {
    if (!engine) return;
    if (firstPerson) engine.firstPerson.enter(); else engine.firstPerson.exit();
  }, [engine, firstPerson]);

  // --- đơn vị & độ chính xác thước đo
  useEffect(() => {
    if (!engine) return;
    engine.measure.setUnit(measureUnit);
    engine.measure.setPrecision(measurePrecision);
  }, [engine, measureUnit, measurePrecision]);

  // --- ViewCube: ẩn ở bản vẽ 2D (1st Person tự ẩn / hiện nó trong engine)
  useEffect(() => {
    if (!engine) return;
    engine.cubeNav.visible = !hideCube && !engine.state.fpActive;
    engine.invalidate();
  }, [engine, hideCube, layers]);

  // --- bung mô hình (Explode): theo slider; gọi lại khi danh sách layer đổi để layer mới thêm vào cũng được bung theo mức hiện tại
  useEffect(() => {
    if (!engine) return;
    engine.explode.set(explode);
  }, [engine, explode, layers]);

  // --- mặt phẳng cắt (Section Cut): tay nắm kéo / xoay nằm trong engine (`engine.section`)
  useEffect(() => {
    if (!engine) return;
    engine.section.setType(sectionType);
  }, [engine, sectionType]);

  return (
    <div ref={setHost} className="viewer">
      {host && measureEl && (
        <Canvas
          flat                                   // không tone mapping (R3F mặc định ACES) — giữ màu như renderer thuần
          frameloop="always"                     // engine tự giữ cờ `dirty` và chỉ dựng khi cần (xem ViewerScene)
          resize={{ scroll: false, debounce: 0 }}
          dpr={isLowMemoryDevice() ? 1.5 : Math.min(window.devicePixelRatio, 2)}
          gl={{ antialias: true, powerPreference: 'high-performance' }}
        >
          <ViewerScene
            background={light ? '#ffffff' : '#1b1e24'}
            onEngine={onEngine}
            host={host}
            measureEl={measureEl}
            fps={fps}
            selection={selection}
            callbacks={getCallbacks}
            getHandle={getHandle}
          />
        </Canvas>
      )}
      <div
        ref={setMeasureEl}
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
