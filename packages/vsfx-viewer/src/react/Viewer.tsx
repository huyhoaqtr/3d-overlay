import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createViewer, type VsfxViewer } from '../viewer/createViewer';
import type { ViewerCallbacks, ViewerHandle, ViewerProps } from '../viewer/types';

/** tên các lệnh của `ViewerHandle` — handle của ref gọi chuyển tiếp vào `VsfxViewer` hiện tại */
const HANDLE_METHODS = [
  'hideSelected', 'isolateSelected', 'showAll', 'clearSelection', 'fitToView', 'zoomToSelection', 'home', 'setOrientation', 'stepView',
  'rollView', 'selectEntity', 'selectEntities', 'hideEntities', 'showEntities', 'applyViewpoint', 'captureViewpoint',
  'getCameraSnapshot', 'applyCameraSnapshot', 'fillSelected', 'clearSelectedColor', 'clearAllColors', 'finishMeasure',
  'deleteSelectedMeasure', 'clearAllMeasures', 'resetTools',
  'setModifyMode', 'setModifyNav', 'setModifyPosition', 'setModifyRotation', 'setModifyScale',
  'duplicateSelected', 'deleteSelectedEntities', 'modifyUndo', 'modifyRedo', 'clearModifyChanges', 'getModifyChanges',
  'setPerformanceOptions', 'setZoomSpeed', 'setFirstPersonInvertLook',
] as const satisfies readonly (keyof ViewerHandle)[];

/**
 * Khung nhìn .vsfx cho React: bọc `createViewer` (lõi không phụ thuộc React). Props được đẩy vào khung nhìn qua các
 * hàm `set…`; ref trả về `ViewerHandle` (fit, home, hướng nhìn, chọn / ẩn, viewpoint, đo…).
 * Phần tử gốc phủ kín phần tử cha (`position: absolute; inset: 0`) — cha cần có kích thước và `position` khác static.
 */
export const Viewer = forwardRef<ViewerHandle, ViewerProps>(function Viewer(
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
    viewCubeControls = true,
    showFps = true,
    showAxes = true,
    cubePosition,
    fpsPosition,
    axesPosition,
    selectionStyle,
    performance,
    zoomSpeed = 1,
    firstPersonInvertLook = true,
    measureUnit = 'm',
    measurePrecision = 'Auto',
    onLayerSize,
    onSelect,
    onHiddenChange,
    onFaceAlignedChange,
    onMeasureStateChange,
    onCameraSync,
    onModifyStateChange,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<VsfxViewer | null>(null);
  const [viewer, setViewer] = useState<VsfxViewer | null>(null);

  // callback giữ mới nhất, đổi callback không dựng lại khung nhìn
  const cbs = useRef<ViewerCallbacks>({});
  cbs.current = { onSelect, onHiddenChange, onLayerSize, onFaceAlignedChange, onMeasureStateChange, onCameraSync, onModifyStateChange };

  const bgRef = useRef('');
  bgRef.current = light ? '#ffffff' : '#1b1e24';

  const [handle] = useState<ViewerHandle>(() => {
    const h: Record<string, unknown> = {};
    for (const m of HANDLE_METHODS) {
      h[m] = (...args: unknown[]) => {
        const v = viewerRef.current;
        const r = v ? (v[m] as (...a: unknown[]) => unknown)(...args) : undefined;
        return r === undefined && (m === 'captureViewpoint' || m === 'getCameraSnapshot') ? null : r;
      };
    }
    return h as unknown as ViewerHandle;
  });
  useImperativeHandle(ref, () => handle, [handle]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const v = createViewer(el, { background: bgRef.current });   // nền ban đầu theo prop `light`, tránh nháy nền tối
    // các callback đọc qua ref nên luôn gọi bản mới nhất
    v.setCallbacks({
      onSelect: i => cbs.current.onSelect?.(i),
      onHiddenChange: h => cbs.current.onHiddenChange?.(h),
      onLayerSize: (k, s) => cbs.current.onLayerSize?.(k, s),
      onFaceAlignedChange: f => cbs.current.onFaceAlignedChange?.(f),
      onMeasureStateChange: s => cbs.current.onMeasureStateChange?.(s),
      onCameraSync: s => cbs.current.onCameraSync?.(s),
      onModifyStateChange: s => cbs.current.onModifyStateChange?.(s),
    });
    viewerRef.current = v;
    setViewer(v);
    return () => {
      viewerRef.current = null;
      setViewer(null);
      v.dispose();
    };
  }, []);

  // --- nối props vào khung nhìn (cùng thứ tự và phụ thuộc như các effect trước đây)
  useEffect(() => {
    viewer?.setBackground(bgRef.current);
    viewer?.setViewCubeTheme(light ? 'light' : 'dark');
  }, [viewer, light]);
  useEffect(() => { viewer?.setContrast(contrast); }, [viewer, contrast]);
  useEffect(() => { viewer?.setZoomSpeed?.(zoomSpeed); }, [viewer, zoomSpeed]);
  const fpInvertKey = typeof firstPersonInvertLook === 'boolean'
    ? firstPersonInvertLook
    : `${!!firstPersonInvertLook?.x}:${!!firstPersonInvertLook?.y}`;
  useEffect(() => { viewer?.setFirstPersonInvertLook?.(firstPersonInvertLook); }, [viewer, fpInvertKey]);
  useEffect(() => { viewer?.setLayers(layers); }, [viewer, layers]);
  useEffect(() => { viewer?.setHighlight(highlightKey); }, [viewer, highlightKey]);
  useEffect(() => { viewer?.setEdges(edges); }, [viewer, edges]);
  useEffect(() => { viewer?.setNavCommand(navCommand); }, [viewer, navCommand]);
  useEffect(() => { viewer?.setFirstPerson(firstPerson); }, [viewer, firstPerson]);
  useEffect(() => {
    viewer?.setMeasureUnit(measureUnit);
    viewer?.setMeasurePrecision(measurePrecision);
  }, [viewer, measureUnit, measurePrecision]);
  useEffect(() => { viewer?.setHideCube(hideCube); }, [viewer, hideCube]);
  useEffect(() => { viewer?.setViewCubeControls(viewCubeControls); }, [viewer, viewCubeControls]);
  useEffect(() => { viewer?.setShowFps(showFps); }, [viewer, showFps]);
  useEffect(() => { viewer?.setShowAxes(showAxes); }, [viewer, showAxes]);
  // so theo giá trị (corner/x/y) để object literal mới mỗi lần render không gây cập nhật thừa
  useEffect(() => { viewer?.setCubePosition(cubePosition); },
    [viewer, cubePosition?.corner, cubePosition?.x, cubePosition?.y]);
  useEffect(() => { viewer?.setFpsPosition(fpsPosition); },
    [viewer, fpsPosition?.corner, fpsPosition?.x, fpsPosition?.y]);
  useEffect(() => { viewer?.setAxesPosition(axesPosition); },
    [viewer, axesPosition?.corner, axesPosition?.x, axesPosition?.y]);
  useEffect(() => { viewer?.setSelectionStyle(selectionStyle); },
    [viewer, selectionStyle?.fillColor, selectionStyle?.fillOpacity, selectionStyle?.edgeColor]);
  useEffect(() => { if (performance) viewer?.setPerformanceOptions?.(performance); },
    [
      viewer,
      performance?.dynamicResolution,
      performance?.interactingPixelRatio,
      performance?.smallFeatureCulling,
      performance?.smallFeatureMinPx,
      performance?.hideEdgesOnInteract,
      performance?.progressiveRendering,
      performance?.frameBudgetMs,
      performance?.frontToBackSort,
      performance?.instancedLod,
      performance?.instancedLodPx,
      performance?.occlusionCulling,
    ]);
  useEffect(() => { viewer?.setExplode(explode); }, [viewer, explode]);
  useEffect(() => { viewer?.setSectionType(sectionType); }, [viewer, sectionType]);

  return <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />;
});

export default Viewer;
