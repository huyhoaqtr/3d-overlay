// Client REST tối giản cho Open Cloud Server (ODA) — cùng endpoint mà @inweb/client dùng trong WebViewer_27.9:
//   GET  /user                          (header Authorization: <token>)  -> kiểm tra token
//   GET  /files?limit=&ext=             -> { result: FileData[], allSize, ... }
//   GET  /files/{id}/geometry           -> ModelData[] (database / geometry[] là tên resource .vsfx)
//   GET  /files/{id}/downloads/{dataId} -> nhị phân của resource (file .vsfx đã convert)
//   POST /files (multipart "file")      -> upload file gốc, trả về FileData
//   POST /jobs {fileId, outputFormat, parameters} -> tạo job convert ("geometry" -> .vsfx, "properties")
import type { Viewpoint } from '../types/viewpoint';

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
}

interface OdaModel {
  id?: string;
  name?: string;
  default?: boolean;
  database?: string;
  geometry?: string[];
}

// Dev: đi qua proxy của Vite (tránh CORS + COEP require-corp). Build: gọi thẳng host ODA.
// Host + token lấy từ .env (VITE_ODA_API_HOST / VITE_ODA_TOKEN) — nằm trong bundle nên dùng token quyền hạn chế.
const API_BASE = import.meta.env.DEV
  ? '/oda-api'
  : String(import.meta.env.VITE_ODA_API_HOST ?? '').replace(/\/+$/, '');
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

/** Tìm tên resource .vsfx của model mặc định (giống Viewer2Page của WebViewer). */
async function resolveVsfxResource(fileId: string, signal?: AbortSignal): Promise<string> {
  const models: OdaModel[] = await (await odaFetch(`/files/${encodeURIComponent(fileId)}/geometry`, { signal })).json();
  const ordered = [...(models ?? [])].sort((a, b) => Number(!!b.default) - Number(!!a.default));
  for (const m of ordered) {
    if (isVsfx(m.database)) return m.database!;
    const g = m.geometry?.find(isVsfx);
    if (g) return g;
  }
  const fallback = ordered[0]?.database;
  if (fallback) return fallback;
  throw new Error('File trên server chưa có dữ liệu .vsfx (geometry chưa convert).');
}

/** Tải nội dung .vsfx của file (đã convert trên server) về dạng ArrayBuffer. */
export async function downloadOdaVsfx(
  fileId: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const resource = await resolveVsfxResource(fileId, signal);
  const r = await odaFetch(
    `/files/${encodeURIComponent(fileId)}/downloads/${encodeURIComponent(resource)}`,
    { signal },
  );
  const total = Number(r.headers.get('X-File-Size') || r.headers.get('Content-Length') || 0);
  if (!r.body || !onProgress || !total) return r.arrayBuffer();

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
  // ghép theo số byte thực nhận (Content-Length có thể lệch khi server nén)
  const buf = new Uint8Array(received);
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
