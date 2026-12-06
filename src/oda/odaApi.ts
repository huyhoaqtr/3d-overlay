// Client REST tối giản cho Open Cloud Server (ODA) — cùng endpoint mà @inweb/client dùng trong WebViewer_27.9:
//   GET  /user                          (header Authorization: <token>)  -> kiểm tra token
//   GET  /files?limit=&ext=             -> { result: FileData[], allSize, ... }
//   GET  /files/{id}/geometry           -> ModelData[] (database / geometry[] là tên resource .vsfx)
//   GET  /files/{id}/downloads          -> nhị phân của file gốc
//   GET  /files/{id}/downloads/{dataId} -> nhị phân của resource (file .vsfx đã convert)
//   POST /files (multipart "file")      -> upload file gốc, trả về FileData
//   POST /jobs {fileId, outputFormat, parameters} -> tạo job convert ("geometry" -> .vsfx, "properties")
import type { Viewpoint } from 'vsfx-viewer';

// Cấu hình đọc từ public/oda.config.json (host + token lấy từ .env, xem bên dưới).

export interface OdaConfig {
  /** Lọc theo đuôi file gốc (vd ["vsfx"]); rỗng = lấy mọi file đã có geometry */
  fileExt?: string[];
  limit?: number;
  /** Đuôi file cho phép upload (vd ["IFC","RVT"]); rỗng = không kiểm tra */
  supportFormats?: string[];
  /** Tham số job convert, dạng dòng lệnh "--key=value" (giống WebViewer) */
  jobParameters?: { geometry?: string; properties?: string };
}

/** Trạng thái job convert geometry của file trên server */
export type OdaStatus = 'none' | 'waiting' | 'inprogress' | 'done' | 'failed' | 'stuck';

export interface OdaFile {
  id: string;
  name: string;
  size: number;
  type: string;
  updatedAt?: string;
  /** thời điểm upload file lên server (ISO) */
  createdAt?: string;
  /** trạng thái job convert geometry (VSFX) phía server */
  geometryState: OdaStatus;
  /** các phiên bản của file (mới nhất trước); mỗi phiên bản là một file riêng trên server (`fileId`) */
  versions: OdaVersion[];
  /** số phiên bản đang dùng (activeVersion) */
  activeVersion: number;
}

/** Một phiên bản của file (mục trong `versions` của FileData) */
export interface OdaVersion {
  version: number;
  /** id file của phiên bản này — dùng cho /geometry, /downloads… */
  fileId: string;
  size?: number;
  createdAt?: string;
  geometryState: OdaStatus;
}

/** Một model (view) đã convert của file: view 3D, sheet 2D… (GET /files/{id}/geometry) */
export interface OdaModelInfo {
  id: string;
  /** tên đầy đủ từ server, vd "3D views\{3D}", "Sheets\A1 - Floor Plan" */
  name: string;
  /** tên hiển thị (bỏ tiền tố nhóm) */
  label: string;
  kind: '3d' | 'sheet' | 'other';
  /** resource .vsfx để tải */
  resource: string;
  default: boolean;
}

interface OdaModel {
  id?: string;
  name?: string;
  default?: boolean;
  database?: string;
  geometry?: string[];
}

// Gọi thẳng host ODA (dev lẫn build; không còn proxy của Vite) — server phải cho phép CORS.
// Host + token lấy từ .env (VITE_ODA_API_HOST / VITE_ODA_TOKEN) — nằm trong bundle nên dùng token quyền hạn chế.
const API_BASE = String(import.meta.env.VITE_ODA_API_HOST ?? '').replace(/\/+$/, '');
const API_TOKEN = String(import.meta.env.VITE_ODA_TOKEN ?? '');

let configPromise: Promise<OdaConfig> | null = null;

export function loadOdaConfig(): Promise<OdaConfig> {
  configPromise ??= fetch(`${import.meta.env.BASE_URL}oda.config.json`, { cache: 'no-store' })
    .then(r => {
      if (!r.ok) throw new Error(`Không đọc được oda.config.json (HTTP ${r.status})`);
      return r.json() as Promise<OdaConfig>;
    })
    .catch(e => {
      configPromise = null; // cho phép thử lại
      throw e;
    });
  return configPromise;
}

async function odaFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!API_BASE || !API_TOKEN) throw new Error('Thiếu VITE_ODA_API_HOST hoặc VITE_ODA_TOKEN trong .env');
  const headers = new Headers(init.headers);
  headers.set('Authorization', API_TOKEN);
  const r = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!r.ok) {
    let detail = '';
    try { detail = (await r.text()).slice(0, 200); } catch { /* ignore */ }
    throw new Error(`ODA API ${path.split('?')[0]} lỗi HTTP ${r.status}${detail ? `: ${detail}` : ''}`);
  }
  return r;
}

const geometryStateOf = (d: any): OdaStatus => {
  const v = String(d?.status?.geometry?.state ?? d?.geometryStatus ?? 'none').toLowerCase();
  return (['none', 'waiting', 'inprogress', 'done', 'failed', 'stuck'] as const).includes(v as OdaStatus)
    ? (v as OdaStatus)
    : 'none';
};

function versionsOf(d: any): OdaVersion[] {
  const list: any[] = Array.isArray(d?.versions) ? d.versions : [];
  const out = list
    .filter(v => v && v.fileId != null)
    .map(v => ({
      version: Number(v.version ?? 0),
      fileId: String(v.fileId),
      size: v.size != null ? Number(v.size) : undefined,
      createdAt: v.createdAt ?? v.created,
      geometryState: geometryStateOf(v),
    }));
  // file cũ không có mảng versions: coi chính nó là phiên bản duy nhất
  if (!out.length) out.push({ version: Number(d?.version ?? 0), fileId: String(d?.id), size: Number(d?.size ?? 0), createdAt: d?.created ?? d?.createdAt, geometryState: geometryStateOf(d) });
  return out.sort((x, y) => y.version - x.version);
}

/** Danh sách file của odauser, kèm trạng thái convert (chỉ file `done` mới mở được trong viewer). */
export async function listOdaFiles(signal?: AbortSignal): Promise<OdaFile[]> {
  const cfg = await loadOdaConfig();
  const q = new URLSearchParams();
  q.set('limit', String(cfg.limit ?? 500));
  q.set('sortField', 'updatedAt');
  q.set('sortBy', 'desc');
  const ext = (cfg.fileExt ?? []).map(e => e.replace(/^\./, '').toLowerCase()).filter(Boolean);
  if (ext.length) q.set('ext', ext.join('|'));
  const json = await (await odaFetch(`/files?${q}`, { signal })).json();
  const list: any[] = Array.isArray(json?.result) ? json.result : [];
  return list
    .map(d => ({
      id: String(d.id),
      name: String(d.name ?? d.id),
      size: Number(d.size ?? 0),
      type: String(d.type ?? ''),
      updatedAt: d.updatedAt,
      createdAt: d.created ?? d.createdAt ?? d.updatedAt,
      geometryState: geometryStateOf(d),
      versions: versionsOf(d),
      activeVersion: Number(d.activeVersion ?? d.version ?? 0),
    }));
}

/** Viewpoint thật của file trên server (GET /files/{id}/viewpoints -> { result: [...] }). */
export async function listOdaViewpoints(fileId: string, signal?: AbortSignal): Promise<Viewpoint[]> {
  const json = await (await odaFetch(`/files/${encodeURIComponent(fileId)}/viewpoints`, { signal })).json();
  const list: any[] = Array.isArray(json?.result) ? json.result : Array.isArray(json) ? json : [];
  return list.filter(v => v && v.guid && (v.perspective_camera || v.orthogonal_camera));
}

/** Nhóm thuộc tính -> (tên -> giá trị); giá trị có thể lồng thêm nhóm con */
export interface OdaPropertyGroup {
  [name: string]: string | OdaPropertyGroup;
}

const propertiesCache = new Map<string, Promise<OdaPropertyGroup | null>>();

/** Handle hiển thị trong viewer -> handle của server (thập phân). null = không tra được ('#n', nhiều đối tượng…). */
export function toOdaHandle(handle: string | null | undefined): string | null {
  const h = handle?.trim();
  if (!h) return null;
  if (/^0x[0-9a-f]{1,13}$/i.test(h)) return String(parseInt(h.slice(2), 16));
  return /^\d+$/.test(h) ? h : null;
}

/**
 * Thuộc tính của một đối tượng theo handle (GET /files/{id}/properties?handles=&group=true).
 * Trả về các nhóm thuộc tính (đã bỏ trường `handle`), null nếu server không có đối tượng đó.
 */
export function getOdaProperties(fileId: string, handle: string, signal?: AbortSignal): Promise<OdaPropertyGroup | null> {
  const key = `${fileId}:${handle}`;
  let p = propertiesCache.get(key);
  if (!p) {
    const q = new URLSearchParams({ handles: handle, group: 'true' });
    // không truyền signal vào request dùng chung (cache) — huỷ ở phía người gọi
    p = odaFetch(`/files/${encodeURIComponent(fileId)}/properties?${q}`)
      .then(r => r.json())
      .then((json: any) => {
        const list: any[] = Array.isArray(json) ? json : json ? [json] : [];
        const item = list.find(x => String(x?.handle) === handle) ?? list[0];
        if (!item || typeof item !== 'object') return null;
        const { handle: _h, ...rest } = item;
        return rest as OdaPropertyGroup;
      })
      .catch(e => { propertiesCache.delete(key); throw e; });
    propertiesCache.set(key, p);
  }
  if (!signal) return p;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    p!.then(resolve, reject);
  });
}

const snapshotCache = new Map<string, Promise<string | null>>();

/** Ảnh thumbnail của viewpoint (GET /files/{id}/viewpoints/{guid}/snapshot -> data URL). null nếu không có ảnh. */
export function getOdaViewpointSnapshot(fileId: string, guid: string): Promise<string | null> {
  const key = `${fileId}/${guid}`;
  let p = snapshotCache.get(key);
  if (!p) {
    p = odaFetch(`/files/${encodeURIComponent(fileId)}/viewpoints/${encodeURIComponent(guid)}/snapshot`)
      .then(r => r.text())
      .then(t => {
        t = t.trim();
        if (t.startsWith('"')) { try { t = JSON.parse(t); } catch { /* giữ nguyên */ } }
        if (!t) return null;
        return t.startsWith('data:') ? t : `data:image/png;base64,${t}`;
      })
      .catch(() => { snapshotCache.delete(key); return null; });
    snapshotCache.set(key, p);
  }
  return p;
}

const isVsfx = (s?: string) => !!s && /\.vsfx$/i.test(s);

const modelsCache = new Map<string, Promise<OdaModelInfo[]>>();

/** Các model đã convert của file (view 3D, sheet 2D…), model mặc định đứng đầu nhóm 3D. Cache theo id file (id phiên bản). */
export function listOdaModels(fileId: string): Promise<OdaModelInfo[]> {
  let p = modelsCache.get(fileId);
  if (!p) {
    p = odaFetch(`/files/${encodeURIComponent(fileId)}/geometry`)
      .then(r => r.json())
      .then((models: OdaModel[]) => (Array.isArray(models) ? models : []).flatMap((m, i): OdaModelInfo[] => {
        const resource = isVsfx(m.database) ? m.database! : m.geometry?.find(isVsfx) ?? m.database;
        if (!resource) return [];
        const name = String(m.name ?? '');
        const [group, ...rest] = name.split('\\');
        const g = rest.length ? group.toLowerCase() : '';
        const kind: OdaModelInfo['kind'] = /sheet/.test(g) ? 'sheet' : /3d|view/.test(g) || !rest.length ? '3d' : 'other';
        return [{ id: String(m.id ?? i), name, label: rest.length ? rest.join('\\') : name || 'Model', kind, resource, default: !!m.default }];
      }))
      .catch(e => { modelsCache.delete(fileId); throw e; });
    modelsCache.set(fileId, p);
  }
  return p;
}

/** Resource .vsfx cần tải: của model `modelId` nếu có, không thì model mặc định (giống Viewer2Page của WebViewer). */
async function resolveVsfxResource(fileId: string, modelId?: string): Promise<string> {
  const models = await listOdaModels(fileId);
  const m = (modelId && models.find(x => x.id === modelId)) || models.find(x => x.default) || models[0];
  if (m) return m.resource;
  throw new Error('File trên server chưa có dữ liệu .vsfx (geometry chưa convert).');
}

async function readResponseWithProgress(
  r: Response,
  onProgress?: (ratio: number) => void,
): Promise<Uint8Array[]> {
  const total = Number(r.headers.get('X-File-Size') || r.headers.get('Content-Length') || 0);
  if (!r.body || !onProgress || !total) {
    return [new Uint8Array(await r.arrayBuffer())];
  }
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(1, received / total));
  }
  return chunks;
}

/** Tải nội dung .vsfx của file (đã convert trên server) về dạng ArrayBuffer. */
export async function downloadOdaVsfx(
  fileId: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
  /** id model (view/sheet) từ listOdaModels; bỏ trống = model mặc định */
  modelId?: string,
): Promise<ArrayBuffer> {
  const resource = await resolveVsfxResource(fileId, modelId);
  const r = await odaFetch(
    `/files/${encodeURIComponent(fileId)}/downloads/${encodeURIComponent(resource)}`,
    { signal },
  );
  const chunks = await readResponseWithProgress(r, onProgress);
  if (chunks.length === 1) return chunks[0].buffer;
  // ghép theo số byte thực nhận (Content-Length có thể lệch khi server nén)
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf.buffer;
}

// ===================== Upload + convert =====================

/** Parse "--a=b --c" -> { a: "b", c: "" } (giống parseArgs của @inweb/client). */
function parseJobArgs(args?: string): Record<string, string> {
  if (!args) return {};
  const first = args.indexOf('--');
  const text = first === -1 ? '' : args.slice(first);
  const out: Record<string, string> = {};
  for (const part of text.split('--')) {
    const [key, ...rest] = part.trim().split('=');
    if (key) out[key.trim().split(' ')[0]] = rest.join('=').trim();
  }
  return out;
}

async function createOdaJob(fileId: string, outputFormat: 'geometry' | 'properties', parameters?: string): Promise<void> {
  await odaFetch('/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, outputFormat, parameters: parseJobArgs(parameters) }),
  });
}

/** Tạo job convert geometry (.vsfx) + properties cho file đã có trên server (dùng khi upload xong hoặc convert lại). */
export async function startOdaConversion(fileId: string): Promise<void> {
  const cfg = await loadOdaConfig();
  await createOdaJob(fileId, 'geometry', cfg.jobParameters?.geometry);
  // properties chỉ là phụ (viewer này đọc thuộc tính từ vsfx) nên lỗi không làm hỏng cả luồng
  await createOdaJob(fileId, 'properties', cfg.jobParameters?.properties).catch(e => console.warn('[ODA] properties job', e));
}

/** Kiểm tra đuôi file có được phép upload không (theo supportFormats trong config). */
export async function isOdaUploadSupported(fileName: string): Promise<boolean> {
  const cfg = await loadOdaConfig();
  const list = (cfg.supportFormats ?? []).map(x => x.toLowerCase());
  if (!list.length) return true;
  return list.includes((fileName.split('.').pop() ?? '').toLowerCase());
}

/** Giá trị cho thuộc tính accept của <input type=file> theo supportFormats. */
export async function getOdaUploadAccept(): Promise<string> {
  const cfg = await loadOdaConfig();
  return (cfg.supportFormats ?? []).map(x => `.${x.toLowerCase()}`).join(',');
}

/** Upload file gốc lên server (có tiến độ) rồi tạo job convert. Trả về id file trên server. */
export async function uploadOdaFile(
  file: File,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const id = await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (!API_BASE || !API_TOKEN) { reject(new Error('Thiếu VITE_ODA_API_HOST hoặc VITE_ODA_TOKEN trong .env')); return; }
    xhr.open('POST', `${API_BASE}/files`, true);
    xhr.setRequestHeader('Authorization', API_TOKEN);
    xhr.upload.onprogress = e => onProgress?.(e.lengthComputable ? e.loaded / e.total : 0);
    xhr.onerror = () => reject(new Error('Lỗi mạng khi tải lên'));
    xhr.onabort = () => reject(new DOMException('Đã huỷ', 'AbortError'));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status > 299) {
        reject(new Error(`Server từ chối file (HTTP ${xhr.status})${xhr.responseText ? `: ${xhr.responseText.slice(0, 160)}` : ''}`));
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText);
        if (!data?.id) throw new Error('missing id');
        resolve(String(data.id));
      } catch {
        reject(new Error('Server trả về dữ liệu không hợp lệ sau khi tải lên'));
      }
    };
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    const body = new FormData();
    body.append('file', file);
    xhr.send(body);
  });

  await startOdaConversion(id);
  return id;
}

/** Upload phiên bản mới cho file đã có trên server (POST /files/{fileId}/versions) rồi tạo job convert. */
export async function uploadOdaFileVersion(
  fileId: string,
  file: File,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const versionFileId = await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (!API_BASE || !API_TOKEN) { reject(new Error('Thiếu VITE_ODA_API_HOST hoặc VITE_ODA_TOKEN trong .env')); return; }
    xhr.open('POST', `${API_BASE}/files/${encodeURIComponent(fileId)}/versions`, true);
    xhr.setRequestHeader('Authorization', API_TOKEN);
    xhr.upload.onprogress = e => onProgress?.(e.lengthComputable ? e.loaded / e.total : 0);
    xhr.onerror = () => reject(new Error('Lỗi mạng khi tải phiên bản mới lên'));
    xhr.onabort = () => reject(new DOMException('Đã huỷ', 'AbortError'));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status > 299) {
        reject(new Error(`Server từ chối phiên bản mới (HTTP ${xhr.status})${xhr.responseText ? `: ${xhr.responseText.slice(0, 160)}` : ''}`));
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText);
        const id = data?.fileId ?? data?.id ?? data?.versions?.[0]?.fileId;
        resolve(id ? String(id) : fileId);
      } catch {
        resolve(fileId);
      }
    };
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    const body = new FormData();
    body.append('file', file);
    xhr.send(body);
  });

  await startOdaConversion(versionFileId);
  return versionFileId;
}


/** Xoá file (kèm mọi bản convert) trên server: DELETE /files/{id}. KHÔNG hoàn tác được. */
export async function deleteOdaFile(fileId: string): Promise<void> {
  await odaFetch(`/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Tải buffer file gốc trên server (GET /files/{id}/downloads). */
export async function downloadOdaOriginalBuffer(
  fileId: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const r = await odaFetch(`/files/${encodeURIComponent(fileId)}/downloads`, { signal });
  if (!onProgress) return r.arrayBuffer();
  const chunks = await readResponseWithProgress(r, onProgress);
  const blob = new Blob(chunks as BlobPart[], { type: 'application/octet-stream' });
  return blob.arrayBuffer();
}

/** Tải file gốc trên server về máy (GET /files/{id}/downloads), giữ nguyên tên file gốc. */
export async function saveOdaOriginalFile(
  fileId: string,
  name: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const buf = await downloadOdaOriginalBuffer(fileId, onProgress, signal);
  triggerBlobDownload(new Blob([buf], { type: 'application/octet-stream' }), name);
}

/** Tải .vsfx đã convert về máy (lưu thành `<tên>.vsfx`); `modelId` = view/sheet cụ thể, bỏ trống = model mặc định của phiên bản. */
export async function saveOdaVsfx(
  fileId: string,
  name: string,
  onProgress?: (ratio: number) => void,
  modelId?: string,
  signal?: AbortSignal,
): Promise<void> {
  const buf = await downloadOdaVsfx(fileId, onProgress, signal, modelId);
  const filename = /\.vsfx$/i.test(name) ? name : `${name.replace(/\.[^./\\]+$/, '')}.vsfx`;
  triggerBlobDownload(new Blob([buf], { type: 'application/octet-stream' }), filename);
}
