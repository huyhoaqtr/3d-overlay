import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Viewer, type ViewLayer, type ViewerHandle } from 'vsfx-viewer/react';
import { AbortedError, VsfxWorkerClient } from 'vsfx-viewer';
import type { CameraSnapshot, LoadStage, MeshData, ModelSummary, SelectionInfo, Vec3, ViewOptions } from 'vsfx-viewer';
import { useIsMobile } from '../../hooks/useIsMobile';
import { CloseIcon, HomeIcon, OrbitIcon, PanIcon, UploadIcon, ZoomIcon } from '../ui/Icons';
import { LoadingOverlay } from './LoadingOverlay';
import type { LayerView } from '../panels/OverlayPanel';

export interface CompareInitialModel {
  name: string;
  data: MeshData;
  summary: ModelSummary;
  size: Vec3 | null;
}

interface CompareWorkspaceProps {
  samples: string[];
  /** Trả về hàm tải buffer .vsfx theo tên file trong danh sách samples (file trên server ODA) */
  fetchSample: (name: string) => () => Promise<ArrayBuffer>;
  initialModelA?: CompareInitialModel | null;
  viewOptions: ViewOptions & { zoomSpeed?: number };
  onExit: () => void;
}

interface PaneState {
  layerKey: number;
  name: string;
  loading: boolean;
  stage: LoadStage;
  error: string | null;
  data: MeshData | null;
  summary: ModelSummary | null;
  size: Vec3 | null;
}

function findMatchingEntity(
  target: MeshData | null,
  info: SelectionInfo,
): number | null {
  if (!target) return null;
  if (info.handle && !info.handle.startsWith('#')) {
    const idx = target.handles.indexOf(info.handle);
    if (idx >= 0) return idx;
  }
  if (info.id >= 0 && info.id < target.entities.length && target.entities[info.id] === info.name) {
    return info.id;
  }
  return null;
}

function checkModelsCompatible(a: PaneState, b: PaneState): boolean {
  if (!a.data || !b.data || !a.summary || !b.summary) return false;
  if (a.summary.format !== b.summary.format) return false;

  // Kiểm tra trùng handle (dấu hiệu rõ nhất của 2 phiên bản cùng 1 model)
  const handlesA = new Set<string>();
  const limA = Math.min(a.data.handles.length, 300);
  for (let i = 0; i < limA; i++) {
    const h = a.data.handles[i];
    if (h) handlesA.add(h);
  }
  if (handlesA.size > 0) {
    const limB = Math.min(b.data.handles.length, 300);
    for (let i = 0; i < limB; i++) {
      const h = b.data.handles[i];
      if (h && handlesA.has(h)) return true;
    }
  }

  // Fallback: so sánh kích thước bao (bounding box) tương đương nhau
  if (a.size && b.size) {
    const magA = Math.hypot(a.size[0], a.size[1], a.size[2]);
    const magB = Math.hypot(b.size[0], b.size[1], b.size[2]);
    if (magA > 0 && magB > 0) {
      const ratio = Math.max(magA, magB) / Math.min(magA, magB);
      if (ratio <= 1.8) return true;
    }
  }
  return false;
}

export const CompareWorkspace: React.FC<CompareWorkspaceProps> = ({
  samples,
  fetchSample,
  initialModelA,
  viewOptions,
  onExit,
}) => {
  const isMobile = useIsMobile(768);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerARef = useRef<ViewerHandle>(null);
  const viewerBRef = useRef<ViewerHandle>(null);
  const clientARef = useRef<VsfxWorkerClient | null>(null);
  const clientBRef = useRef<VsfxWorkerClient | null>(null);
  const fileInputARef = useRef<HTMLInputElement>(null);
  const fileInputBRef = useRef<HTMLInputElement>(null);
  const nextKeyRef = useRef(1);

  const [split, setSplit] = useState(0.5);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const defaultA = initialModelA?.name ?? samples[0] ?? '';
  const defaultB = samples.find(s => s !== defaultA) ?? defaultA;

  const [paneA, setPaneA] = useState<PaneState>(() => ({
    layerKey: nextKeyRef.current++,
    name: defaultA,
    loading: false,
    stage: 'decompress',
    error: null,
    data: initialModelA?.data ?? null,
    summary: initialModelA?.summary ?? null,
    size: initialModelA?.size ?? null,
  }));

  const [paneB, setPaneB] = useState<PaneState>(() => ({
    layerKey: nextKeyRef.current++,
    name: defaultB,
    loading: false,
    stage: 'decompress',
    error: null,
    data: null,
    summary: null,
    size: null,
  }));

  const [syncCamera, setSyncCamera] = useState(true);
  const [syncSelection, setSyncSelection] = useState(true);
  const [navCommand, setNavCommand] = useState<'orbit' | 'pan' | 'zoom'>('orbit');
  const [selNote, setSelNote] = useState<string | null>(null);
  const suppressSelRef = useRef(false);

  const handleReset = useCallback(() => {
    setSplit(0.5);
    setNavCommand('orbit');
    setSelNote(null);
    suppressSelRef.current = true;
    queueMicrotask(() => {
      suppressSelRef.current = false;
    });
    viewerARef.current?.resetTools?.();
    viewerBRef.current?.resetTools?.();
    // Khi syncCamera đang bật, chỉ gọi home() trên khung A để A dẫn động mượt sang khung B, tránh 2 animation triệt tiêu nhau
    viewerARef.current?.home?.();
    if (!syncCamera) {
      viewerBRef.current?.home?.();
    }
  }, [syncCamera]);

  const compatible = useMemo(() => checkModelsCompatible(paneA, paneB), [paneA, paneB]);

  // Giữ syncCamera luôn bật; khi 2 model cùng hệ và vừa nạp xong khung B thì căn camera khung B theo khung A
  useEffect(() => {
    setSyncCamera(true);
    setSyncSelection(compatible);
    if (compatible && paneA.data && paneB.data) {
      const snap = viewerARef.current?.getCameraSnapshot?.();
      if (snap) viewerBRef.current?.applyCameraSnapshot?.(snap);
    }
  }, [paneA.layerKey, paneB.layerKey, compatible, paneA.data, paneB.data]);

  const loadIntoPane = useCallback(
    async (side: 'A' | 'B', name: string, readBuf: () => Promise<ArrayBuffer | Blob>) => {
      const clientRef = side === 'A' ? clientARef : clientBRef;
      const setPane = side === 'A' ? setPaneA : setPaneB;
      clientRef.current?.terminate();
      const client = new VsfxWorkerClient();
      clientRef.current = client;
      const layerKey = nextKeyRef.current++;

      setPane({
        layerKey,
        name,
        loading: true,
        stage: 'decompress',
        error: null,
        data: null,
        summary: null,
        size: null,
      });

      try {
        const buf = await readBuf();
        if (clientRef.current !== client) return;
        const summary = await client.load(buf, stage => {
          if (clientRef.current === client) setPane(prev => ({ ...prev, stage }));
        });
        if (clientRef.current !== client) return;
        const data = await client.build(
          { glass: viewOptions.glass, debugColors: viewOptions.debugColors },
          stage => {
            if (clientRef.current === client) setPane(prev => ({ ...prev, stage }));
          },
        );
        if (clientRef.current !== client) return;
        setPane(prev => ({ ...prev, loading: false, summary, data }));
      } catch (err) {
        if (err instanceof AbortedError) return;
        if (clientRef.current !== client) return;
        setPane(prev => ({ ...prev, loading: false, error: err instanceof Error ? err.message : String(err) }));
      }
    },
    [viewOptions.debugColors, viewOptions.glass],
  );

  // Nạp model ban đầu cho khung A (nếu chưa có) và khung B
  useEffect(() => {
    if (!initialModelA && defaultA) {
      loadIntoPane('A', defaultA, fetchSample(defaultA));
    }
    if (defaultB) {
      loadIntoPane('B', defaultB, fetchSample(defaultB));
    }
    return () => {
      clientARef.current?.terminate();
      clientBRef.current?.terminate();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cập nhật splitter khi kéo chuột/cảm ứng
  const onSplitterPointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    setDraggingSplit(true);
    const onMove = (ev: PointerEvent) => {
      const box = containerRef.current?.getBoundingClientRect();
      if (!box) return;
      const raw = isMobile
        ? (ev.clientY - box.top) / Math.max(1, box.height)
        : (ev.clientX - box.left) / Math.max(1, box.width);
      setSplit(Math.min(0.82, Math.max(0.18, raw)));
    };
    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [isMobile]);

  const layersA = useMemo<ViewLayer[]>(
    () => (paneA.data && paneA.summary ? [{ key: paneA.layerKey, name: paneA.name, data: paneA.data, unitMM: paneA.summary.unitMM, visible: true }] : []),
    [paneA.data, paneA.layerKey, paneA.name, paneA.summary],
  );
  const layersB = useMemo<ViewLayer[]>(
    () => (paneB.data && paneB.summary ? [{ key: paneB.layerKey, name: paneB.name, data: paneB.data, unitMM: paneB.summary.unitMM, visible: true }] : []),
    [paneB.data, paneB.layerKey, paneB.name, paneB.summary],
  );

  const toOverlayLayers = (p: PaneState): LayerView[] =>
    p.loading
      ? [{ key: p.layerKey, name: p.name, status: { state: 'loading', name: p.name, stage: p.stage }, summary: p.summary, building: false, visible: true, size: p.size }]
      : [];

  const handleCameraSync = useCallback(
    (from: 'A' | 'B', snap: CameraSnapshot) => {
      if (!syncCamera) return;
      const other = from === 'A' ? viewerBRef.current : viewerARef.current;
      if (!other) return;
      if (!compatible && paneA.size && paneB.size) {
        const fromSize = from === 'A' ? paneA.size : paneB.size;
        const toSize = from === 'A' ? paneB.size : paneA.size;
        const magFrom = Math.hypot(fromSize[0], fromSize[1], fromSize[2]);
        const magTo = Math.hypot(toSize[0], toSize[1], toSize[2]);
        if (magFrom > 0 && magTo > 0) {
          const k = magTo / magFrom;
          other.applyCameraSnapshot?.({
            ...snap,
            pos: [snap.pos[0] * k, snap.pos[1] * k, snap.pos[2] * k],
            target: [snap.target[0] * k, snap.target[1] * k, snap.target[2] * k],
            orthoHalf: snap.orthoHalf * k,
          });
          return;
        }
      }
      other.applyCameraSnapshot?.(snap);
    },
    [syncCamera, compatible, paneA.size, paneB.size],
  );

  const handleSelect = useCallback(
    (from: 'A' | 'B', info: SelectionInfo | null) => {
      if (!syncSelection || suppressSelRef.current) return;
      const otherPane = from === 'A' ? paneB : paneA;
      const otherRef = from === 'A' ? viewerBRef.current : viewerARef.current;
      if (!otherRef) return;

      suppressSelRef.current = true;
      queueMicrotask(() => {
        suppressSelRef.current = false;
      });

      if (!info) {
        setSelNote(null);
        otherRef.clearSelection();
        return;
      }

      const matched = findMatchingEntity(otherPane.data, info);
      if (matched !== null) {
        setSelNote(`Đã đồng bộ: ${info.handle ? `#${info.handle}` : info.name ?? ''}`);
        otherRef.selectEntity?.(otherPane.layerKey, matched);
      } else {
        setSelNote(`Không có ${info.handle ? `#${info.handle}` : info.name ?? 'đối tượng'} ở Model ${from === 'A' ? 'B' : 'A'}`);
        otherRef.clearSelection();
      }
    },
    [paneA, paneB, syncSelection],
  );

  const handlePickSample = (side: 'A' | 'B', sampleName: string) => {
    if (!sampleName) return;
    loadIntoPane(side, sampleName, fetchSample(sampleName));
  };

  const handlePickLocalFile = (side: 'A' | 'B', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    loadIntoPane(side, file.name, async () => file);
  };

  const renderPaneHeader = (side: 'A' | 'B', pane: PaneState, fileRef: React.RefObject<HTMLInputElement>) => (
    <div className="compare-pane-badge">
      <span className={`compare-tag ${side === 'A' ? 'tag-a' : 'tag-b'}`}>{side}</span>
      <select
        className="compare-model-select"
        value={samples.includes(pane.name) ? pane.name : '__local__'}
        onChange={e => handlePickSample(side, e.target.value)}
        title={`Chọn mô hình cho khung ${side}`}
      >
        {!samples.includes(pane.name) && <option value="__local__">{pane.name}</option>}
        {samples.map(s => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>
      <button
        type="button"
        className="compare-upload-btn"
        onClick={() => fileRef.current?.click()}
        title={`Mở file .vsfx từ máy cho khung ${side}`}
      >
        <UploadIcon size={13} />
      </button>
      <input ref={fileRef} type="file" accept=".vsfx" style={{ display: 'none' }} onChange={e => handlePickLocalFile(side, e)} />
      {pane.loading && <span className="compare-loading-dot" title="Đang tải mô hình..." />}
      {pane.error && <span className="compare-error-text" title={pane.error}>Lỗi</span>}
    </div>
  );

  return (
    <div ref={containerRef} className={`compare-workspace ${isMobile ? 'vertical' : 'horizontal'} ${draggingSplit ? 'dragging' : ''}`}>
      {/* Thông báo tương thích / đồng bộ phía trên dock */}
      {(selNote || (paneA.data && paneB.data)) && (
        <div className="compare-status-strip">
          {paneA.data && paneB.data && (
            <span className={`compare-compat-pill ${compatible ? 'ok' : 'diff'}`} title={compatible ? 'Hai mô hình có cùng hệ toạ độ / phiên bản' : 'Hai mô hình khác kích thước hoặc cấu trúc'}>
              <span className="compat-dot" />
              <span>{compatible ? 'Cùng hệ' : 'Khác model'}</span>
            </span>
          )}
          {selNote && <span className="compare-sel-toast-inline">{selNote}</span>}
        </div>
      )}

      {/* Thanh dock đồng bộ style với toàn app */}
      <div className="autodesk-bottom-bar-wrapper">
        <div className="dock-groups-row">
          <div className="autodesk-main-toolbar dock-group">
            <button
              type="button"
              className={`tool-cmd-btn ${navCommand === 'zoom' ? 'active' : ''}`}
              onClick={() => setNavCommand('zoom')}
              title="Phóng to / Thu nhỏ (Zoom)"
            >
              <ZoomIcon size={20} />
              <span className="cmd-label">Zoom</span>
            </button>

            <button
              type="button"
              className={`tool-cmd-btn ${navCommand === 'pan' ? 'active' : ''}`}
              onClick={() => setNavCommand('pan')}
              title="Trượt khung nhìn (Pan)"
            >
              <PanIcon size={20} />
              <span className="cmd-label">Pan</span>
            </button>

            <button
              type="button"
              className={`tool-cmd-btn ${navCommand === 'orbit' ? 'active' : ''}`}
              onClick={() => setNavCommand('orbit')}
              title="Xoay mô hình (Orbit)"
            >
              <OrbitIcon size={20} />
              <span className="cmd-label">Orbit</span>
            </button>

            <button
              type="button"
              className="tool-cmd-btn"
              onClick={handleReset}
              title="Đặt lại góc nhìn, lựa chọn và tỷ lệ 50/50"
            >
              <HomeIcon size={20} />
              <span className="cmd-label">Reset</span>
            </button>
          </div>

          <div className="autodesk-main-toolbar dock-group">
            <button
              type="button"
              className="tool-cmd-btn"
              onClick={onExit}
              title="Thoát chế độ Compare"
            >
              <CloseIcon size={20} />
              <span className="cmd-label">Close</span>
            </button>
          </div>
        </div>
      </div>

      {/* Khung A */}
      <div
        className="compare-pane"
        style={isMobile ? { height: `${split * 100}%`, width: '100%' } : { width: `${split * 100}%`, height: '100%' }}
      >
        {renderPaneHeader('A', paneA, fileInputARef)}
        <Viewer
          ref={viewerARef}
          viewCubeControls={false}
          showFps={false}
          layers={layersA}
          highlightKey={null}
          edges={viewOptions.edges}
          light={viewOptions.light}
          contrast={viewOptions.contrast}
          zoomSpeed={viewOptions.zoomSpeed}
          navCommand={navCommand}
          onLayerSize={(_k, size) => setPaneA(p => ({ ...p, size }))}
          onSelect={info => handleSelect('A', info)}
          onCameraSync={snap => handleCameraSync('A', snap)}
        />
        <LoadingOverlay layers={toOverlayLayers(paneA)} />
      </div>

      {/* Thanh kéo Splitter */}
      <div
        className={`compare-splitter ${isMobile ? 'vertical' : 'horizontal'}`}
        onPointerDown={onSplitterPointerDown}
        onDoubleClick={() => setSplit(0.5)}
        title="Kéo để thay đổi tỷ lệ (nhấp đúp để chia đều 50/50)"
      >
        <div className="compare-splitter-grip" />
      </div>

      {/* Khung B */}
      <div className="compare-pane" style={{ flex: 1 }}>
        {renderPaneHeader('B', paneB, fileInputBRef)}
        <Viewer
          ref={viewerBRef}
          viewCubeControls={false}
          showFps={false}
          layers={layersB}
          highlightKey={null}
          edges={viewOptions.edges}
          light={viewOptions.light}
          contrast={viewOptions.contrast}
          zoomSpeed={viewOptions.zoomSpeed}
          navCommand={navCommand}
          onLayerSize={(_k, size) => setPaneB(p => ({ ...p, size }))}
          onSelect={info => handleSelect('B', info)}
          onCameraSync={snap => handleCameraSync('B', snap)}
        />
        <LoadingOverlay layers={toOverlayLayers(paneB)} />
      </div>
    </div>
  );
};
