import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Viewer, type ViewLayer, type ViewerHandle } from 'vsfx-viewer/react';
import { AbortedError, VsfxWorkerClient } from 'vsfx-viewer';
import type {
  MarkupItem,
  MarkupStyle,
  MarkupTool,
  MeasurePrecision,
  MeasureState,
  MeasureUnit,
  MeshData,
  ModelSummary,
  ModifyState,
  SelectionInfo,
  Vec3,
  Viewpoint,
} from 'vsfx-viewer';

import { useIsMobile } from './hooks/useIsMobile';
import { useResetScrollOnKeyboardClose } from './hooks/useResetScrollOnKeyboardClose';
import { Header } from './components/layout/Header';
import { BottomToolbar } from './components/layout/BottomToolbar';
import { MarkupToolbar } from './components/layout/MarkupToolbar';
import { ModifyToolbar, type IfcCacheStatus, type ModifyNav } from './components/layout/ModifyToolbar';
import { MarkupOverlay } from './components/viewport/MarkupOverlay';
import { SidePanelContainer } from './components/panels/SidePanelContainer';
import { ViewsPanel, type SampleInfo } from './components/panels/ViewsPanel';
import { ViewpointsPanel } from './components/panels/ViewpointsPanel';
import { SheetsPanel } from './components/panels/SheetsPanel';
import { ViewerPanelBar } from './components/viewport/ViewerPanelBar';
import { PropertiesPanel } from './components/panels/PropertiesPanel';
import { ModelTreePanel } from './components/panels/ModelTreePanel';
import { SettingsPanel } from './components/panels/SettingsPanel';
import { SelectionHUD } from './components/viewport/SelectionHUD';
import { CompareWorkspace } from './components/viewport/CompareWorkspace';
import { HelpModal } from './components/modals/HelpModal';
import { ConfirmModal } from './components/modals/ConfirmModal';
import { SaveIfcModal, type SaveIfcDestination } from './components/modals/SaveIfcModal';
import { DEFAULT_DEMO_PERFORMANCE, DEFAULT_DEMO_SELECTION_STYLE, type ActiveTab, type DisplayOptions, type NavCommand, type SectionType } from './types/ui';
import { EmptyState } from './components/viewport/EmptyState';
import { LoadingOverlay } from './components/viewport/LoadingOverlay';
import { OverlayPanel, type LayerView, type LoadStatus } from './components/panels/OverlayPanel';
import { deleteOdaFile, downloadOdaVsfx, listOdaFiles, listOdaModels, listOdaViewpoints, startOdaConversion, triggerBlobDownload, uploadOdaFile, uploadOdaFileVersion, type OdaFile, type OdaModelInfo, type OdaStatus } from './oda/odaApi';
import { clearIfcCache, ensureIfcCached } from './oda/ifcCache';
import { saveModifiedIfcInWorker } from './oda/ifcSaveClient';
import { useOdaUploads } from './oda/useOdaUploads';
import { useOdaDownloads } from './oda/useOdaDownloads';

/** ViewCube nằm dưới thanh panel nổi góc trên-phải (12 lề + 36 thanh + 8 khoảng) */
const CUBE_BELOW_BAR_Y = 56;

interface Layer {
  key: number;
  name: string;
  status: LoadStatus;
  summary: ModelSummary | null;
  data: MeshData | null;
  building: boolean;
  visible: boolean;
  size: Vec3 | null;
}

declare global {
  interface Window {
    __vsfx?: () => { layers: Layer[] };
  }
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Tên hiển thị duy nhất cho danh sách file trên server ODA (trùng tên thì gắn thêm id rút gọn)
function toSampleNames(files: OdaFile[]): {
  names: string[];
  ids: Map<string, string>;
  status: Map<string, OdaStatus>;
  info: Map<string, SampleInfo>;
} {
  const count = new Map<string, number>();
  for (const f of files) count.set(f.name, (count.get(f.name) ?? 0) + 1);
  const ids = new Map<string, string>();
  const status = new Map<string, OdaStatus>();
  const info = new Map<string, SampleInfo>();
  const names = files.map(f => {
    const name = (count.get(f.name) ?? 0) > 1 ? `${f.name} (${f.id.slice(0, 6)})` : f.name;
    ids.set(name, f.id);
    status.set(name, f.geometryState);
    info.set(name, { size: f.size, uploadedAt: f.createdAt });
    return name;
  });
  return { names, ids, status, info };
}

/** Mô hình server đang mở: file gốc, phiên bản (id file của phiên bản) và model (view 3D / sheet 2D) */
interface ServerTarget {
  fileId: string;
  versionFileId: string;
  /** bỏ trống = model mặc định của phiên bản */
  modelId?: string;
}

/** Tham số URL giữ mô hình server đang mở, để F5 / chia sẻ link mở lại đúng file, phiên bản và view/sheet:
 *  ?file=<id file>[&ver=<id file của phiên bản, khi khác bản hiện hành>][&view=<id model>] */
const URL_PARAMS = { file: 'file', version: 'ver', view: 'view' } as const;
function setUrlTarget(t: ServerTarget | null) {
  const url = new URL(window.location.href), q = url.searchParams;
  const set = (k: string, v?: string | null) => { if (v) q.set(k, v); else q.delete(k); };
  set(URL_PARAMS.file, t?.fileId);
  set(URL_PARAMS.version, t && t.versionFileId !== t.fileId ? t.versionFileId : null);
  set(URL_PARAMS.view, t?.modelId);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
}
function readUrlTarget(): ServerTarget | null {
  const q = new URLSearchParams(window.location.search), fileId = q.get(URL_PARAMS.file);
  if (!fileId) return null;
  return { fileId, versionFileId: q.get(URL_PARAMS.version) || fileId, modelId: q.get(URL_PARAMS.view) || undefined };
}

/** Request danh sách file treo quá lâu thì huỷ (để polling không bị chặn mãi) */
const FILES_TIMEOUT_MS = 30_000;

export default function App() {
  // iPad: bàn phím đóng / thanh công cụ thu lại để cửa sổ bị kéo lệch (dải trống ở đáy) -> đưa viewport về chỗ
  useResetScrollOnKeyboardClose();
  // Màn lớn: Models & Views cố định bên trái, các panel khác dock bên phải; màn nhỏ: drawer nổi
  const isDesktop = !useIsMobile(1024);
  const [source, setSource] = useState<string | null>(null);
  // Danh sách file lấy từ Open Cloud Server (thay cho các file .vsfx trong public/)
  const [remoteFiles, setRemoteFiles] = useState<OdaFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const { names: SAMPLES, ids: sampleIds, status: sampleStatus, info: sampleInfo } = useMemo(() => toSampleNames(remoteFiles), [remoteFiles]);
  // Chỉ file đã convert xong (.vsfx sẵn sàng) mới chọn được ở Compare / Overlay
  const READY_SAMPLES = useMemo(() => SAMPLES.filter(n => sampleStatus.get(n) === 'done'), [SAMPLES, sampleStatus]);
  const sampleIdsRef = useRef(sampleIds);
  sampleIdsRef.current = sampleIds;
  const fetchSample = useCallback((name: string) => async (onProgress?: (ratio: number) => void) => {
    const id = sampleIdsRef.current.get(name);
    if (!id) throw new Error(`Không tìm thấy file "${name}" trên server`);
    return downloadOdaVsfx(id, onProgress);
  }, []);
  // silent = làm mới ngầm (polling trạng thái), không nhấp nháy trạng thái đang tải / không xoá lỗi cũ
  // Chỉ một request danh sách chạy cùng lúc: server chậm thì không dồn thêm request (gọi lúc đang
  // có request thì dùng chung kết quả của nó). Quá FILES_TIMEOUT_MS thì huỷ để không treo mãi.
  const filesInflight = useRef<Promise<void> | null>(null);
  const reloadFiles = useCallback((silent = false): Promise<void> => {
    if (!silent) { setFilesLoading(true); setFilesError(null); }
    let p = filesInflight.current;
    if (!p) {
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(FILES_TIMEOUT_MS) : undefined;
      p = listOdaFiles(signal)
        .then(files => { setRemoteFiles(files); setFilesError(null); })
        .finally(() => { filesInflight.current = null; });
      filesInflight.current = p;
    }
    return p
      .catch(e => {
        console.error(e);
        if (!silent) setFilesError(e?.name === 'TimeoutError' ? `server không phản hồi sau ${FILES_TIMEOUT_MS / 1000} giây` : errorMessage(e));
      })
      .finally(() => { if (!silent) setFilesLoading(false); });
  }, []);
  useEffect(() => { reloadFiles(); }, [reloadFiles]);

  // Còn file đang chờ / đang convert -> tự làm mới trạng thái, lần sau hẹn 3 giây SAU KHI lần trước
  // trả về (không dùng setInterval: request chậm hơn 3 giây sẽ chồng lên nhau)
  const hasPending = useMemo(
    () => remoteFiles.some(f => f.geometryState === 'waiting' || f.geometryState === 'inprogress'),
    [remoteFiles],
  );
  useEffect(() => {
    if (!hasPending) return;
    let stopped = false, t = 0;
    const tick = () => { t = window.setTimeout(() => reloadFiles(true).then(() => { if (!stopped) tick(); }), 3000); };
    tick();
    return () => { stopped = true; clearTimeout(t); };
  }, [hasPending, reloadFiles]);

  // Upload file lên server ODA (kèm tạo job convert); xong thì làm mới danh sách để thấy trạng thái
  const { items: uploads, accept: uploadAccept, upload: uploadFiles, dismiss: dismissUpload } =
    useOdaUploads(() => reloadFiles(true));
  const { items: downloads, downloadOriginal: startDownloadOriginal, downloadVsfx: startDownloadVsfx, dismiss: dismissDownload } = useOdaDownloads();
  const convertSample = useCallback((name: string) => {
    const id = sampleIdsRef.current.get(name);
    if (!id) return;
    startOdaConversion(id)
      .then(() => reloadFiles(true))
      .catch(e => { console.error(e); setFilesError(`Không tạo được job convert: ${errorMessage(e)}`); });
  }, [reloadFiles]);
  const downloadSample = useCallback((name: string) => {
    const id = sampleIdsRef.current.get(name);
    if (!id) return;
    startDownloadOriginal(id, name);
  }, [startDownloadOriginal]);
  const deleteSampleRef = useRef<(name: string) => Promise<void>>(async () => { });
  const [layers, setLayers] = useState<Layer[]>([]);
  const [highlightKey, setHighlightKey] = useState<number | null>(null);
  const [options, setOptions] = useState<DisplayOptions>({
    edges: true, light: true, glass: true, debugColors: false, contrast: 1.15, showFps: true, showAxes: true,
    cubePosition: {}, fpsPosition: {}, axesPosition: {}, selectionStyle: DEFAULT_DEMO_SELECTION_STYLE,
    performance: DEFAULT_DEMO_PERFORMANCE, zoomSpeed: 1,
  });
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [hasHidden, setHasHidden] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Autodesk UI State
  const [activeTab, setActiveTab] = useState<ActiveTab>('views'); // Mặc định mở Views như Autodesk
  const [compareMode, setCompareMode] = useState(false);
  const [navCommand, setNavCommand] = useState<NavCommand>('orbit'); // Mặc định Orbit như Autodesk
  // 1st Person là chế độ camera riêng, dùng kết hợp được với Measure/Section (không nằm trong navCommand)
  const [firstPerson, setFirstPerson] = useState(false);
  const [sectionType, setSectionType] = useState<SectionType>(null);
  const [explode, setExplode] = useState(0);   // mức bung 0..1 (slider Explode)
  const [activeTreeLayerKey, setActiveTreeLayerKey] = useState<number | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [viewpoints, setViewpoints] = useState<Viewpoint[]>([]);
  const [fillColor, setFillColor] = useState('#ef4444');
  const [measureUnit, setMeasureUnit] = useState<MeasureUnit>('m');
  const [measurePrecision, setMeasurePrecision] = useState<MeasurePrecision>('Auto');
  const [measureState, setMeasureState] = useState<MeasureState>({
    armed: false,
    activePointCount: 0,
    measureCount: 0,
    hasSelection: false,
  });
  const [markups, setMarkups] = useState<MarkupItem[]>([]);
  const [markupTool, setMarkupTool] = useState<MarkupTool>('pen');
  const [markupStyle, setMarkupStyle] = useState<MarkupStyle>({ color: '#ff0000', width: 2.5, lineType: 'solid' });
  const [selectedMarkupId, setSelectedMarkupId] = useState<string | null>(null);
  const [modifyState, setModifyState] = useState<ModifyState | null>(null);
  const [modifyNav, setModifyNav] = useState<ModifyNav>(null);
  const [modifyConfirm, setModifyConfirm] = useState<'close' | 'clear' | null>(null);
  const [saveIfcModalOpen, setSaveIfcModalOpen] = useState(false);
  const [savingIfc, setSavingIfc] = useState(false);
  const [ifcCacheState, setIfcCacheState] = useState<IfcCacheStatus>({ status: 'idle', progress: 0 });
  const [ifcNotice, setIfcNotice] = useState<string | null>(null);

  const viewerRef = useRef<ViewerHandle>(null);
  const clients = useRef(new Map<number, VsfxWorkerClient>());
  const nextKey = useRef(0);
  const buildIds = useRef(new Map<number, number>());
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const layersRef = useRef(layers);
  layersRef.current = layers;

  const patch = useCallback((key: number, p: Partial<Layer> | ((l: Layer) => Partial<Layer>)) => {
    setLayers(ls => ls.map(l => (l.key === key ? { ...l, ...(typeof p === 'function' ? p(l) : p) } : l)));
  }, []);

  const buildLayer = useCallback((key: number) => {
    const client = clients.current.get(key);
    if (!client) return;
    const id = (buildIds.current.get(key) ?? 0) + 1;
    buildIds.current.set(key, id);
    const current = () => buildIds.current.get(key) === id && clients.current.get(key) === client;
    const { glass, debugColors } = optionsRef.current;
    patch(key, { building: true });
    client.build({ glass, debugColors }, stage => {
      if (current()) patch(key, l => (l.status.state === 'loading' ? { status: { ...l.status, stage } } : {}));
    })
      .then(data => { if (current()) patch(key, l => ({ data, building: false, status: { state: 'ready', name: l.name } })); })
      .catch(e => {
        if (e instanceof AbortedError || !current()) return;
        console.error(e);
        patch(key, l => ({ building: false, status: { state: 'error', name: l.name, message: errorMessage(e) } }));
      });
  }, [patch]);

  const addLayer = useCallback(async (
    getBuffer: (onProgress: (ratio: number) => void) => Promise<ArrayBuffer | Blob>,
    name: string,
    replace: boolean,
    remote = false,
  ) => {
    const key = ++nextKey.current;
    if (replace) {
      for (const c of clients.current.values()) c.terminate();
      clients.current.clear();
      setHighlightKey(null);
      setSelection(null);
      // đổi model: xoá hết công cụ / hành động của model cũ (đo, mặt cắt, 1st Person, ẩn, viewpoint đang chọn…)
      viewerRef.current?.resetTools?.();
      setNavCommand('orbit');
      setFirstPerson(false);
      setSectionType(null);
      setExplode(0);
      setHasHidden(false);
      setMarkups([]);
      setSelectedMarkupId(null);
    }
    const client = new VsfxWorkerClient();
    clients.current.set(key, client);
    const layer: Layer = {
      key, name, status: { state: 'loading', name, stage: remote ? 'download' : 'decompress', remote }, summary: null, data: null,
      building: false, visible: true, size: null,
    };
    setLayers(ls => (replace ? [layer] : [...ls, layer]));
    try {
      const buf = await getBuffer(progress => {
        if (clients.current.get(key) === client) patch(key, l => ({ status: { state: 'loading', name: l.name, stage: 'download', progress, remote } }));
      });
      if (clients.current.get(key) !== client) return;
      const summary = await client.load(buf, stage => patch(key, l => ({ status: { state: 'loading', name: l.name, stage, remote } })));
      if (clients.current.get(key) !== client) return;
      patch(key, { summary });
      buildLayer(key);
    } catch (e) {
      if (e instanceof AbortedError || clients.current.get(key) !== client) return;
      console.error(e);
      patch(key, l => ({ status: { state: 'error', name: l.name, message: errorMessage(e) } }));
    }
  }, [patch, buildLayer]);

  useEffect(() => () => { for (const c of clients.current.values()) c.terminate(); clients.current.clear(); }, []);

  const { glass, debugColors } = options;
  const firstOptions = useRef(true);
  useEffect(() => {
    if (firstOptions.current) { firstOptions.current = false; return; }
    for (const l of layersRef.current) if (l.summary) buildLayer(l.key);
  }, [glass, debugColors, buildLayer]);

  // Mô hình server đang mở (file / phiên bản / view-sheet) + danh sách view-sheet của phiên bản đó
  const [target, setTarget] = useState<ServerTarget | null>(null);
  const [models, setModels] = useState<{ versionFileId: string; list: OdaModelInfo[] | null; error?: string } | null>(null);
  const urlRestore = useRef<{ id: string; key: number } | null>(null);

  const openServer = useCallback((t: ServerTarget, name: string) => {
    urlRestore.current = null;
    setTarget(t);
    setUrlTarget(t);
    addLayer(onProgress => downloadOdaVsfx(t.versionFileId, onProgress, undefined, t.modelId), name, true, true);
  }, [addLayer]);

  // Mở file server: bật sẵn panel Views & Sheets (màn lớn; màn nhỏ panel là drawer che mô hình nên để người dùng tự mở)
  const isDesktopRef = useRef(isDesktop);
  isDesktopRef.current = isDesktop;
  const showSheetsPanel = useCallback(() => {
    if (isDesktopRef.current) { setCompareMode(false); setActiveTab('sheets'); }
  }, []);

  const openSample = useCallback((name: string | null) => {
    setSource(name);
    const id = name ? sampleIdsRef.current.get(name) : undefined;
    if (name && id) { openServer({ fileId: id, versionFileId: id }, name); showSheetsPanel(); }
    else { urlRestore.current = null; setTarget(null); setUrlTarget(null); }
  }, [openServer, showSheetsPanel]);

  // Xoá file khỏi server (panel đã hỏi xác nhận); đang mở file đó thì đóng mô hình trước
  deleteSampleRef.current = async (name: string) => {
    const id = sampleIdsRef.current.get(name);
    if (!id) return;
    try {
      await deleteOdaFile(id);
      if (source === name) openSample(null);
      await reloadFiles(true);
    } catch (e) {
      console.error(e);
      setFilesError(`Không xoá được file: ${errorMessage(e)}`);
      throw e;
    }
  };

  // Danh sách view 3D / sheet 2D của phiên bản đang mở
  useEffect(() => {
    const vid = target?.versionFileId;
    if (!vid) { setModels(null); return; }
    let alive = true;
    setModels(m => (m?.versionFileId === vid ? m : { versionFileId: vid, list: null }));
    listOdaModels(vid)
      .then(list => { if (alive) setModels({ versionFileId: vid, list }); })
      .catch(e => { if (alive) setModels({ versionFileId: vid, list: [], error: errorMessage(e) }); });
    return () => { alive = false; };
  }, [target?.versionFileId]);

  const activeFile = useMemo(() => (target ? remoteFiles.find(f => f.id === target.fileId) ?? null : null), [target, remoteFiles]);
  const selectVersion = useCallback((versionFileId: string) => {
    if (!target || !source || versionFileId === target.versionFileId) return;
    openServer({ fileId: target.fileId, versionFileId }, source);   // phiên bản khác có thể có bộ view/sheet khác: về model mặc định
  }, [target, source, openServer]);
  const selectModel = useCallback((modelId: string) => {
    if (!target || !source) return;
    const def = models?.list?.find(m => m.default)?.id;
    const cur = target.modelId ?? def;
    if (modelId === cur) return;
    openServer({ ...target, modelId: modelId === def ? undefined : modelId }, source);
  }, [target, source, models, openServer]);

  // F5: mở lại mô hình server ghi trong URL. Tải NGAY theo id lúc vào trang (không chờ danh sách file — server chậm thì
  // màn "Chưa mở mô hình nào" hiện cả chục giây); tên tạm cho tới khi danh sách về thì đổi sang tên thật và đánh dấu mục đang xem.
  const urlRestoreStarted = useRef(false);   // StrictMode chạy effect 2 lần lúc dev: chỉ tải một lần
  useEffect(() => {
    if (urlRestoreStarted.current) return;
    urlRestoreStarted.current = true;
    const t = readUrlTarget();
    if (!t) return;
    openServer(t, 'Đang mở mô hình…');
    showSheetsPanel();
    urlRestore.current = { id: t.fileId, key: nextKey.current };   // addLayer cấp key đồng bộ trước lần await đầu tiên
  }, [openServer, showSheetsPanel]);
  useEffect(() => {
    const r = urlRestore.current;
    if (!r || !remoteFiles.length) return;
    urlRestore.current = null;
    const name = [...sampleIds].find(([, v]) => v === r.id)?.[0];
    if (!name) { setTarget(null); setUrlTarget(null); return; }   // file đã bị xoá khỏi server: bỏ tham số hỏng (lỗi tải vẫn hiện ở viewport)
    setSource(name);
    patch(r.key, l => ({ name, status: { ...l.status, name } }));
  }, [remoteFiles, sampleIds, patch]);

  const openFile = useCallback((file: File) => {
    setSource(null);
    urlRestore.current = null;
    setTarget(null);
    setUrlTarget(null);   // file từ máy không mở lại được sau F5
    addLayer(async () => file, file.name, true);   // truyền File: worker đọc dần (không nạp nguyên file vào RAM)
  }, [addLayer]);

  const addFile = useCallback((file: File) => addLayer(async () => file, file.name, false), [addLayer]);
  const addSample = useCallback((name: string) => addLayer(fetchSample(name), name, false, true), [addLayer, fetchSample]);

  const toggleLayerVisible = useCallback((key: number) => {
    patch(key, l => ({ visible: !l.visible }));
  }, [patch]);

  const highlightLayer = useCallback((key: number) => {
    setHighlightKey(prev => (prev === key ? null : key));
  }, []);

  const removeLayer = useCallback((key: number) => {
    const client = clients.current.get(key);
    if (client) {
      client.terminate();
      clients.current.delete(key);
    }
    setLayers(ls => ls.filter(l => l.key !== key));
    setHighlightKey(prev => (prev === key ? null : prev));
    setActiveTreeLayerKey(prev => (prev === key ? null : prev));
  }, []);

  useEffect(() => {
    const over = (e: DragEvent) => { e.preventDefault(); setDragging(true); };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      if (e.shiftKey) files.forEach(addFile);
      else { openFile(files[0]); files.slice(1).forEach(addFile); }
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [openFile, addFile]);

  useEffect(() => {
    if (import.meta.env.DEV) window.__vsfx = () => ({ layers });
  }, [layers]);

  const viewLayers = useMemo<ViewLayer[]>(() => layers
    .filter(l => l.data && l.summary)
    .map(l => ({ key: l.key, name: l.name, data: l.data!, unitMM: l.summary!.unitMM, visible: l.visible })), [layers]);

  /** đang xem bản vẽ 2D (sheet/plan): ẩn công cụ 3D và ViewCube */
  const is2D = viewLayers.length > 0 && viewLayers.every(l => l.data.sheet || l.data.plan);
  useEffect(() => {
    if (!is2D) return;
    setFirstPerson(false);
    setSectionType(null);
    setExplode(0);
    setNavCommand(cmd => (cmd === 'pan' || cmd === 'zoom' || cmd === 'markup' ? cmd : 'pan'));   // bản vẽ: kéo chuột trái = pan
  }, [is2D]);

  const onLayerSize = useCallback((key: number, size: Vec3) => patch(key, { size }), [patch]);

  const panelLayers = useMemo<LayerView[]>(() => layers.map(l => ({
    key: l.key, name: l.name, status: l.status, summary: l.summary, building: l.building, visible: l.visible, size: l.size,
  })), [layers]);

  const meshDataMap = useMemo(() => {
    const map = new Map<number, MeshData>();
    for (const l of layers) {
      if (l.data) map.set(l.key, l.data);
    }
    return map;
  }, [layers]);

  const primaryLayer = layers.find(l => l.key === highlightKey) ?? layers[0] ?? null;
  // Chưa có mô hình (đang tải cũng tính là có) -> hiện màn hình chờ và khoá các chức năng cần mô hình
  const hasModel = layers.some(l => l.status.state === 'ready' || l.status.state === 'loading');

  // view / sheet đang mở của file server (danh sách thuộc đúng phiên bản đang mở)
  const modelList = target && models?.versionFileId === target.versionFileId ? models.list : null;
  const activeModelId = target ? (target.modelId ?? modelList?.find(m => m.default)?.id) : undefined;
  const activeModel = modelList?.find(m => m.id === activeModelId);
  // màn loading: ghi rõ đang mở view / sheet nào (chỉ khi đang tải đúng mô hình server đó, không phải lớp overlay)
  const loadingView = activeModel && layers.length === 1 && (activeModel.kind === 'sheet' || (modelList?.length ?? 0) > 1)
    ? { label: activeModel.label, sheet: activeModel.kind === 'sheet' }
    : undefined;
  // ViewCube mặc định ở góc trên-phải: đẩy xuống dưới thanh panel nổi (trừ khi người dùng đã tự đặt vị trí)
  const cubePosition = useMemo(() => {
    const p = options.cubePosition;
    return (!p.corner || p.corner === 'top-right') && p.y === undefined ? { ...p, y: CUBE_BELOW_BAR_Y } : p;
  }, [options.cubePosition]);
  // panel Sheets chỉ dùng cho file server: mở file từ máy thì đóng
  const hadTarget = useRef(false);   // chỉ đóng khi đổi từ file server sang không (lúc mount target còn null trong khi F5 vừa bật panel)
  useEffect(() => {
    if (!target && hadTarget.current) setActiveTab(t => (t === 'sheets' ? null : t));
    hadTarget.current = !!target;
  }, [target]);
  const lastLoadError = [...layers].reverse().find(l => l.status.state === 'error');

  // Viewpoint thật của model đang xem, lấy từ server theo id file
  const [viewpointsLoading, setViewpointsLoading] = useState(false);
  const [viewpointsError, setViewpointsError] = useState<string | null>(null);
  const primaryName = primaryLayer?.name ?? null;
  // Chỉ phụ thuộc id (string): sampleIds là Map mới sau mỗi lần poll danh sách file,
  // dùng trực tiếp sẽ gọi lại API viewpoints mỗi 3 giây.
  const primaryFileId = primaryName ? sampleIds.get(primaryName) : undefined;
  useEffect(() => {
    setViewpoints([]);
    setViewpointsError(null);
    const id = primaryFileId;
    if (!id) { setViewpointsLoading(false); return; }
    const ac = new AbortController();
    setViewpointsLoading(true);
    listOdaViewpoints(id, ac.signal)
      .then(list => setViewpoints(list))
      .catch(e => { if (!ac.signal.aborted) { console.error(e); setViewpointsError(errorMessage(e)); } })
      .finally(() => { if (!ac.signal.aborted) setViewpointsLoading(false); });
    return () => ac.abort();
  }, [primaryFileId]);

  // File chứa đối tượng đang chọn (overlay nhiều file: selection.file = tên layer = tên sample)
  const selectionFileId = (selection?.file ? sampleIds.get(selection.file) : undefined) ?? primaryFileId;

  /** Home: về góc nhìn mặc định (iso, vừa khung cả mô hình) */
  const handleHome = useCallback(() => {
    viewerRef.current?.home?.();
  }, []);
  /** Fit view: giữ hướng nhìn, căn vừa khung toàn bộ mô hình */
  const handleFit = useCallback(() => {
    viewerRef.current?.fitToView?.();
  }, []);
  /** Zoom to selection: giữ hướng nhìn, căn vừa khung đối tượng đang chọn */
  const handleZoomSelection = useCallback(() => {
    viewerRef.current?.zoomToSelection?.();
  }, []);

  const handleSelectEntityFromTree = useCallback((layerKey: number, entityId: number) => {
    viewerRef.current?.selectEntity?.(layerKey, entityId);
  }, []);

  const handleSaveViewpoint = useCallback(() => {
    const vp = viewerRef.current?.captureViewpoint?.(`Viewpoint #${viewpoints.length + 1}`);
    if (!vp) return;
    if (markups.length) {
      vp.viewer_state = { ...vp.viewer_state, markups: markups.map(m => ({ ...m, style: { ...m.style } })) };
    }
    setViewpoints(prev => [...prev, vp]);
  }, [viewpoints.length, markups]);

  const activeIfcFileId = target?.versionFileId ?? primaryFileId;
  const isIfcModel = !!activeIfcFileId && !!primaryName && /\.ifc$/i.test(primaryName);

  // Đổi file hoặc chuyển sang phiên bản khác -> xoá cache .ifc cũ và clear modify tạm
  useEffect(() => {
    setIfcCacheState({ status: 'idle', progress: 0 });
    setIfcNotice(null);
    viewerRef.current?.clearModifyChanges?.();
    clearIfcCache().catch(() => { });
  }, [activeIfcFileId]);

  useEffect(() => {
    if (!ifcNotice) return;
    const t = window.setTimeout(() => setIfcNotice(null), 2600);
    return () => window.clearTimeout(t);
  }, [ifcNotice]);

  // Khi mở Modify với file .ifc trên server -> tải trước file .ifc gốc của đúng phiên bản đang mở vào IndexedDB
  useEffect(() => {
    if (navCommand !== 'modify' || is2D || !isIfcModel || !activeIfcFileId || !primaryName) {
      setIfcCacheState({ status: 'idle', progress: 0 });
      return;
    }
    const ac = new AbortController();
    let downloaded = false;
    setIfcCacheState({ status: 'downloading', progress: 0 });
    ensureIfcCached(
      activeIfcFileId,
      primaryName,
      ratio => {
        downloaded = true;
        setIfcCacheState({ status: 'downloading', progress: ratio });
      },
      ac.signal,
    )
      .then(() => {
        if (!ac.signal.aborted) {
          setIfcCacheState({ status: 'ready', progress: 1 });
          if (downloaded) setIfcNotice('Đã tải xong file IFC gốc — sẵn sàng lưu');
        }
      })
      .catch(err => {
        if (!ac.signal.aborted) {
          console.warn('Không tải trước được file IFC gốc:', err);
          setIfcCacheState({ status: 'error', progress: 0, error: errorMessage(err) });
          setIfcNotice('Không tải được file IFC gốc');
        }
      });
    return () => ac.abort();
  }, [navCommand, is2D, isIfcModel, activeIfcFileId, primaryName]);

  const handleSaveIfc = () => {
    if (!isIfcModel || !activeIfcFileId || !primaryName || savingIfc || ifcCacheState.status !== 'ready') return;
    const changes = viewerRef.current?.getModifyChanges?.() ?? [];
    if (!changes.length) return;
    setSaveIfcModalOpen(true);
  };

  const handleConfirmSaveIfc = async (
    destination: SaveIfcDestination,
    filename: string,
    onProgress: (ratio: number, phase: 'building' | 'uploading' | 'converting') => void,
  ) => {
    if (!isIfcModel || !activeIfcFileId || !primaryName) return;
    const changes = viewerRef.current?.getModifyChanges?.() ?? [];
    if (!changes.length) return;
    setSavingIfc(true);
    try {
      onProgress(0, 'building');
      const buf = await ensureIfcCached(activeIfcFileId, primaryName);
      const { data, applied, skipped } = await saveModifiedIfcInWorker(buf, changes);
      const blob = new Blob([data as BlobPart], { type: 'application/octet-stream' });

      if (destination === 'download') {
        triggerBlobDownload(blob, filename);
        setSaveIfcModalOpen(false);
        setIfcNotice(
          skipped > 0
            ? `Đã tải ${filename} (${applied} thay đổi, ${skipped} bỏ qua)`
            : `Đã tải ${filename} (${applied} thay đổi)`,
        );
      } else {
        const file = new File([blob], filename, { type: 'application/octet-stream' });
        if (destination === 'new_file') {
          await uploadOdaFile(file, r => onProgress(r, r >= 1 ? 'converting' : 'uploading'));
          setIfcNotice(`Đã upload file mới ${filename} và đang convert`);
        } else {
          await uploadOdaFileVersion(primaryFileId ?? activeIfcFileId, file, r => onProgress(r, r >= 1 ? 'converting' : 'uploading'));
          setIfcNotice(`Đã upload phiên bản mới cho ${filename} và đang convert`);
        }
        reloadFiles();
        setSaveIfcModalOpen(false);
      }
    } finally {
      setSavingIfc(false);
    }
  };

  const closeModifyAndReset = () => {
    viewerRef.current?.clearModifyChanges?.();
    setModifyNav(null);
    setNavCommand(is2D ? 'pan' : 'orbit');
    setModifyConfirm(null);
  };

  const requestCloseModify = () => {
    if (modifyState?.hasEdits) {
      setModifyConfirm('close');
    } else {
      closeModifyAndReset();
    }
  };

  const requestClearModify = () => {
    if (modifyState?.hasEdits) {
      setModifyConfirm('clear');
    }
  };

  useEffect(() => {
    if (navCommand !== 'modify') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (modifyConfirm !== null || saveIfcModalOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        requestCloseModify();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        viewerRef.current?.deleteSelectedEntities?.();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        viewerRef.current?.duplicateSelected?.();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) viewerRef.current?.modifyRedo?.();
        else viewerRef.current?.modifyUndo?.();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        viewerRef.current?.modifyRedo?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navCommand, is2D, modifyConfirm, saveIfcModalOpen, modifyState?.hasEdits]);

  const activeNavForViewer = navCommand === 'markup' ? (markupTool === 'pan' ? 'pan' : 'orbit') : navCommand;

  return (
    <div className={`app-container ${options.light ? 'theme-light' : 'theme-dark'}`}>
      {/* Top Header */}
      <Header
        hideViewsTab={isDesktop}
        hasModel={hasModel}
        activeTab={compareMode ? null : activeTab}
        onSelectTab={tab => {
          setCompareMode(false);
          setActiveTab(tab);
        }}
        compareMode={compareMode}
        onToggleCompare={() => {
          setCompareMode(v => !v);
          setActiveTab(null);
        }}
        light={options.light}
        onToggleLight={() => setOptions(o => ({ ...o, light: !o.light }))}
        onOpenHelp={() => setIsHelpOpen(true)}
      />

      {/* Main Autodesk Workspace */}
      <main className={`viewer-workspace${activeTab && !compareMode ? ' has-dock' : ''}`}>
        {!compareMode && (
          <>
            {/* Mobile backdrop for side drawer */}
            {!isDesktop && activeTab && (
              <div
                className="drawer-mobile-backdrop"
                onClick={() => setActiveTab(null)}
                aria-label="Đóng bảng menu"
              />
            )}

            {/* Autodesk Left Docked Side Drawer */}
            {(isDesktop || activeTab === 'views') && (
              <ViewsPanel
                onClose={isDesktop ? undefined : () => setActiveTab(null)}
                samples={SAMPLES}
                sampleStatus={sampleStatus}
                sampleInfo={sampleInfo}
                activeSample={source}
                onSelectSample={openSample}
                samplesLoading={filesLoading}
                samplesError={filesError}
                onReloadSamples={() => reloadFiles()}
                onConvertSample={convertSample}
                onDownloadSample={downloadSample}
                onDeleteSample={name => deleteSampleRef.current(name)}
                onOpenFile={openFile}
                onUploadFiles={uploadFiles}
                uploadAccept={uploadAccept}
                uploads={uploads}
                onDismissUpload={dismissUpload}
                downloads={downloads}
                onDismissDownload={dismissDownload}
                currentModelName={primaryLayer?.name || source || undefined}
              />
            )}

          </>
        )}

        <div className="viewer-stage">
          {compareMode ? (
            <CompareWorkspace
              samples={READY_SAMPLES}
              fetchSample={fetchSample}
              initialModelA={
                primaryLayer?.data && primaryLayer?.summary
                  ? {
                    name: primaryLayer.name,
                    data: primaryLayer.data,
                    summary: primaryLayer.summary,
                    size: primaryLayer.size,
                  }
                  : null
              }
              viewOptions={options}
              onExit={() => setCompareMode(false)}
            />
          ) : (
            <>
              {/* Core Three.js WebGL Canvas with Integrated CubeNavigator */}
              <Viewer
                ref={viewerRef}
                layers={viewLayers}
                highlightKey={highlightKey}
                edges={options.edges}
                light={options.light}
                contrast={options.contrast}
                zoomSpeed={options.zoomSpeed}
                performance={options.performance}
                navCommand={activeNavForViewer}
                firstPerson={firstPerson}
                sectionType={sectionType}
                explode={explode}
                hideCube={is2D}
                showFps={options.showFps}
                showAxes={options.showAxes}
                cubePosition={cubePosition}
                fpsPosition={options.fpsPosition}
                axesPosition={options.axesPosition}
                selectionStyle={options.selectionStyle}
                measureUnit={measureUnit}
                measurePrecision={measurePrecision}
                onLayerSize={onLayerSize}
                onSelect={setSelection}
                onHiddenChange={setHasHidden}
                onMeasureStateChange={setMeasureState}
                onModifyStateChange={setModifyState}
              />

              {ifcNotice && <div className="modify-ifc-toast">{ifcNotice}</div>}

              <LoadingOverlay layers={panelLayers} view={loadingView} />

              {hasModel && (
                <ViewerPanelBar
                  activeTab={activeTab}
                  onSelectTab={setActiveTab}
                  hasServerModel={!!target}
                />
              )}

              <MarkupOverlay
                active={navCommand === 'markup'}
                tool={markupTool}
                style={markupStyle}
                items={markups}
                selectedId={selectedMarkupId}
                onSelectId={setSelectedMarkupId}
                onAddItem={item => setMarkups(prev => [...prev, item])}
                onUpdateItem={(id, updater) => setMarkups(prev => prev.map(m => (m.id === id ? updater(m) : m)))}
              />

              {/* Unhide all button when items are hidden */}
              {hasHidden && (
                <button
                  className="autodesk-unhide-all-btn"
                  onClick={() => viewerRef.current?.showAll()}
                  title="Hiển thị lại toàn bộ đối tượng (Shift+H)"
                >
                  Hiển thị tất cả
                </button>
              )}

              {/* Floating Selection HUD */}
              {selection && (
                <SelectionHUD
                  selection={selection}
                  fillColor={fillColor}
                  onFillColorChange={setFillColor}
                  onFill={hex => viewerRef.current?.fillSelected?.(parseInt(hex.slice(1), 16))}
                  onClearColor={() => viewerRef.current?.clearSelectedColor?.()}
                  onHide={() => viewerRef.current?.hideSelected()}
                  onIsolate={() => viewerRef.current?.isolateSelected()}
                  onOpenProperties={() => setActiveTab('properties')}
                  onClear={() => viewerRef.current?.clearSelection()}
                />
              )}

              {!hasModel && (
                <EmptyState
                  isDesktop={isDesktop}
                  filesLoading={filesLoading}
                  filesError={filesError}
                  fileCount={READY_SAMPLES.length}
                  loadError={lastLoadError && lastLoadError.status.state === 'error' ? lastLoadError.status.message : null}
                  onReloadFiles={() => reloadFiles()}
                  onOpenFile={openFile}
                  onShowModelList={() => setActiveTab('views')}
                />
              )}

              {/* Autodesk Bottom Toolbar / Markup Toolbar / Modify Toolbar (ẩn khi chưa có mô hình) */}
              {hasModel && (navCommand === 'markup' ? (
                <MarkupToolbar
                  is2D={is2D}
                  tool={markupTool}
                  style={markupStyle}
                  hasSelection={!!selectedMarkupId}
                  hasItems={markups.length > 0}
                  onSelectTool={setMarkupTool}
                  onStyleChange={patchStyle => {
                    setMarkupStyle(prev => ({ ...prev, ...patchStyle }));
                    if (selectedMarkupId) {
                      setMarkups(prev => prev.map(m => (m.id === selectedMarkupId ? { ...m, style: { ...m.style, ...patchStyle } } : m)));
                    }
                  }}
                  onAddImage={(src, aspect) => {
                    const h = 0.24;
                    const w = Math.min(0.45, Math.max(0.08, h * aspect * (window.innerHeight / Math.max(1, window.innerWidth))));
                    const item: MarkupItem = {
                      id: `mk-${Date.now().toString(36)}`,
                      kind: 'image',
                      style: { ...markupStyle },
                      start: { x: 0.5 - w / 2, y: 0.5 - h / 2 },
                      end: { x: 0.5 + w / 2, y: 0.5 + h / 2 },
                      src,
                    };
                    setMarkups(prev => [...prev, item]);
                    setSelectedMarkupId(item.id);
                    setMarkupTool('select');
                  }}
                  onDeleteSelected={() => {
                    if (!selectedMarkupId) return;
                    setMarkups(prev => prev.filter(m => m.id !== selectedMarkupId));
                    setSelectedMarkupId(null);
                  }}
                  onClearAll={() => {
                    setMarkups([]);
                    setSelectedMarkupId(null);
                  }}
                  onSaveViewpoint={handleSaveViewpoint}
                  onClose={() => {
                    setSelectedMarkupId(null);
                    setNavCommand(is2D ? 'pan' : 'orbit');
                  }}
                />
              ) : navCommand === 'modify' && !is2D ? (
                <ModifyToolbar
                  state={modifyState}
                  nav={modifyNav}
                  onNavChange={n => { setModifyNav(n); viewerRef.current?.setModifyNav?.(n); }}
                  onModeChange={m => viewerRef.current?.setModifyMode?.(m)}
                  onPositionChange={(x, y, z) => viewerRef.current?.setModifyPosition?.(x, y, z)}
                  onRotationChange={(rx, ry, rz) => viewerRef.current?.setModifyRotation?.(rx, ry, rz)}
                  onScaleChange={(sx, sy, sz) => viewerRef.current?.setModifyScale?.(sx, sy, sz)}
                  onDuplicate={() => viewerRef.current?.duplicateSelected?.()}
                  onDelete={() => viewerRef.current?.deleteSelectedEntities?.()}
                  onUndo={() => viewerRef.current?.modifyUndo?.()}
                  onRedo={() => viewerRef.current?.modifyRedo?.()}
                  onClearAll={requestClearModify}
                  canSaveIfc={isIfcModel}
                  ifcCacheState={ifcCacheState}
                  savingIfc={savingIfc}
                  onSaveIfc={handleSaveIfc}
                  onClose={requestCloseModify}
                />
              ) : (
                <BottomToolbar
                  navCommand={navCommand}
                  firstPerson={firstPerson}
                  onToggleFirstPerson={() => setFirstPerson(v => !v)}
                  onExitFirstPerson={() => setFirstPerson(false)}
                  onSelectCommand={cmd => {
                    if (cmd === 'markup') {
                      setFirstPerson(false);
                      setMarkupTool('pen');
                    }
                    setNavCommand(cmd);
                  }}
                  onHome={handleHome}
                  onFit={handleFit}
                  onZoomSelection={handleZoomSelection}
                  hasSelection={!!selection}
                  sectionType={sectionType}
                  onSelectSectionType={setSectionType}
                  explode={explode}
                  onExplodeChange={setExplode}
                  is2D={is2D}
                  measureUnit={measureUnit}
                  onMeasureUnitChange={setMeasureUnit}
                  measurePrecision={measurePrecision}
                  onMeasurePrecisionChange={setMeasurePrecision}
                  measureState={measureState}
                  onFinishMeasure={() => viewerRef.current?.finishMeasure?.()}
                  onDeleteSelectedMeasure={() => viewerRef.current?.deleteSelectedMeasure?.()}
                  onClearAllMeasures={() => viewerRef.current?.clearAllMeasures?.()}
                  onSaveViewpoint={handleSaveViewpoint}
                  onSelectOrientation={dir => {
                    setFirstPerson(false);
                    viewerRef.current?.setOrientation?.(dir);
                  }}
                />
              ))}
            </>
          )}
          {/* Save IFC Options Modal */}
      <SaveIfcModal
        isOpen={saveIfcModalOpen}
        defaultName={primaryName || 'model.ifc'}
        canUploadVersion={Boolean(isIfcModel && primaryFileId)}
        originalFileName={primaryName}
        currentVersion={activeFile?.activeVersion}
        onConfirm={handleConfirmSaveIfc}
        onCancel={() => !savingIfc && setSaveIfcModalOpen(false)}
      />
    </div>
        {!compareMode && (
          <>
            {activeTab === 'sheets' && target && (
              <SidePanelContainer activeTab="sheets" onClose={() => setActiveTab(null)}>
                <SheetsPanel
                  fileName={source ?? primaryLayer?.name ?? ''}
                  versions={activeFile?.versions ?? []}
                  activeVersionFileId={target.versionFileId}
                  models={modelList}
                  modelsError={models?.versionFileId === target.versionFileId ? models.error : undefined}
                  activeModelId={activeModelId}
                  onSelectVersion={selectVersion}
                  onSelectModel={selectModel}
                  onDownloadVersion={(vid, label) => {
                    if (!target) return;
                    startDownloadVsfx(`ver:${vid}`, vid, `${(source ?? 'model').replace(/\.[^./\\]+$/, '')} - ${label}`);
                  }}
                  onDownloadVersionOriginal={(vid, label) => {
                    if (!target) return;
                    const rawName = source ?? primaryLayer?.name ?? 'model.ifc';
                    const ext = rawName.match(/(\.[^./\\]+)$/)?.[1] ?? '';
                    const base = rawName.replace(/\.[^./\\]+$/, '');
                    startDownloadOriginal(vid, `${base} - ${label}${ext}`, `ver-orig:${vid}`);
                  }}
                  onDownloadModel={(mid, label) => {
                    if (!target) return;
                    startDownloadVsfx(`model:${target.versionFileId}:${mid}`, target.versionFileId, `${(source ?? 'model').replace(/\.[^./\\]+$/, '')} - ${label}`, mid);
                  }}
                  downloads={downloads}
                  onDismissDownload={dismissDownload}
                />
              </SidePanelContainer>
            )}

            {activeTab === 'viewpoints' && (
              <SidePanelContainer activeTab="viewpoints" onClose={() => setActiveTab(null)}>
                <ViewpointsPanel
                  fileId={primaryFileId}
                  modelName={primaryName ?? undefined}
                  viewpoints={viewpoints}
                  loading={viewpointsLoading}
                  error={viewpointsError}
                  onSelect={vp => {
                    const isPersp = !!vp.perspective_camera && !vp.orthogonal_camera;
                    viewerRef.current?.applyViewpoint?.(vp, primaryLayer?.summary?.unitMM);
                    setFirstPerson(isPersp);
                    setSelectedMarkupId(null);
                    setMarkups(vp.viewer_state?.markups ?? []);
                    if (vp.viewer_state) {
                      setSectionType(vp.viewer_state.section?.type ?? null);
                      setExplode(vp.viewer_state.explode ?? 0);
                    } else {
                      setSectionType(null);
                    }
                  }}
                  onSave={handleSaveViewpoint}
                  onDelete={guid => setViewpoints(prev => prev.filter(v => v.guid !== guid))}
                />
              </SidePanelContainer>
            )}

            {activeTab === 'overlay' && (
              <SidePanelContainer activeTab="overlay" onClose={() => setActiveTab(null)}>
                <OverlayPanel
                  layers={panelLayers}
                  highlightKey={highlightKey}
                  onHighlight={highlightLayer}
                  onToggleVisible={toggleLayerVisible}
                  onRemove={removeLayer}
                  samples={READY_SAMPLES}
                  onAddSample={addSample}
                  onAddFile={addFile}
                />
              </SidePanelContainer>
            )}

            {activeTab === 'modelBrowser' && (
              <SidePanelContainer activeTab="modelBrowser" onClose={() => setActiveTab(null)}>
                <ModelTreePanel
                  layers={panelLayers}
                  activeLayerKey={activeTreeLayerKey ?? primaryLayer?.key ?? null}
                  onSelectLayer={setActiveTreeLayerKey}
                  meshDataMap={meshDataMap}
                  selectedEntityId={selection?.id ?? null}
                  onSelectEntity={handleSelectEntityFromTree}
                />
              </SidePanelContainer>
            )}

            {activeTab === 'properties' && (
              <SidePanelContainer activeTab="properties" onClose={() => setActiveTab(null)}>
                <PropertiesPanel
                  selection={selection}
                  fileId={selectionFileId}
                  activeLayer={primaryLayer}
                  fillColor={fillColor}
                  onFillColorChange={setFillColor}
                  onFillSelected={hex => viewerRef.current?.fillSelected?.(parseInt(hex.slice(1), 16))}
                  onClearSelectedColor={() => viewerRef.current?.clearSelectedColor?.()}
                  onHideSelected={() => viewerRef.current?.hideSelected()}
                  onIsolateSelected={() => viewerRef.current?.isolateSelected()}
                  onClearSelection={() => viewerRef.current?.clearSelection()}
                />
              </SidePanelContainer>
            )}

            {activeTab === 'settings' && (
              <SidePanelContainer activeTab="settings" onClose={() => setActiveTab(null)}>
                <SettingsPanel
                  options={options}
                  onOptionsChange={setOptions}
                  measureUnit={measureUnit}
                  onMeasureUnitChange={setMeasureUnit}
                  measurePrecision={measurePrecision}
                  onMeasurePrecisionChange={setMeasurePrecision}
                />
              </SidePanelContainer>
            )}
          </>
        )}
      </main>

      {/* Drag & Drop Visual Overlay */}
      {dragging && (
        <div className="drag-drop-overlay">
          <div className="drag-drop-card">
            <div className="drag-icon-box">📂</div>
            <h3>Thả file .vsfx vào đây để tải mô hình</h3>
            <p>Giữ phím <b>Shift</b> khi thả để chồng thêm vào dự án hiện tại</p>
            {/* Save IFC Options Modal */}
      <SaveIfcModal
        isOpen={saveIfcModalOpen}
        defaultName={primaryName || 'model.ifc'}
        canUploadVersion={Boolean(isIfcModel && primaryFileId)}
        originalFileName={primaryName}
        currentVersion={activeFile?.activeVersion}
        onConfirm={handleConfirmSaveIfc}
        onCancel={() => !savingIfc && setSaveIfcModalOpen(false)}
      />
    </div>
          {/* Save IFC Options Modal */}
      <SaveIfcModal
        isOpen={saveIfcModalOpen}
        defaultName={primaryName || 'model.ifc'}
        canUploadVersion={Boolean(isIfcModel && primaryFileId)}
        originalFileName={primaryName}
        currentVersion={activeFile?.activeVersion}
        onConfirm={handleConfirmSaveIfc}
        onCancel={() => !savingIfc && setSaveIfcModalOpen(false)}
      />
    </div>
      )}

      {/* Help Modal */}
      <HelpModal isOpen={isHelpOpen} onClose={() => setIsHelpOpen(false)} />

      {/* Confirm Close / Clear Modify Modal */}
      <ConfirmModal
        isOpen={modifyConfirm !== null}
        title={modifyConfirm === 'clear' ? 'Xoá toàn bộ chỉnh sửa?' : 'Thoát chế độ Modify?'}
        message="Mọi chỉnh sửa (di chuyển, xoay, tỉ lệ, nhân bản, xoá) sẽ bị hoàn tác về mô hình gốc ban đầu."
        confirmLabel={modifyConfirm === 'clear' ? 'Xoá tất cả' : 'Hoàn tác & Thoát'}
        cancelLabel="Tiếp tục chỉnh sửa"
        danger
        instant
        onConfirm={() => {
          if (modifyConfirm === 'clear') {
            viewerRef.current?.clearModifyChanges?.();
            setModifyConfirm(null);
          } else {
            closeModifyAndReset();
          }
        }}
        onCancel={() => setModifyConfirm(null)}
      />
      {/* Save IFC Options Modal */}
      <SaveIfcModal
        isOpen={saveIfcModalOpen}
        defaultName={primaryName || 'model.ifc'}
        canUploadVersion={Boolean(isIfcModel && primaryFileId)}
        originalFileName={primaryName}
        currentVersion={activeFile?.activeVersion}
        onConfirm={handleConfirmSaveIfc}
        onCancel={() => !savingIfc && setSaveIfcModalOpen(false)}
      />
    </div>
  );
}
