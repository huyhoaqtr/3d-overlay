import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cube3DIcon, SearchIcon, SheetIcon } from '../ui/Icons';
import type { OdaModelInfo, OdaStatus, OdaVersion } from '../../oda/odaApi';

/** Phiên bản + view 3D / sheet 2D của file server đang mở */
export interface SheetsPanelProps {
  fileName: string;
  /** mới nhất trước */
  versions: readonly OdaVersion[];
  activeVersionFileId: string;
  /** null = đang tải danh sách view */
  models: readonly OdaModelInfo[] | null;
  modelsError?: string;
  activeModelId?: string;
  onSelectVersion: (versionFileId: string) => void;
  onSelectModel: (modelId: string) => void;
}

const STATE_LABEL: Record<OdaStatus, string> = {
  none: 'Chưa convert',
  waiting: 'Đang chờ',
  inprogress: 'Đang convert',
  done: '',
  failed: 'Lỗi convert',
  stuck: 'Bị treo',
};

const formatDate = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const formatSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};

/** Hiện ô tìm khi danh sách dài */
const SEARCH_MIN = 8;

export const SheetsPanel: React.FC<SheetsPanelProps> = ({
  fileName,
  versions,
  activeVersionFileId,
  models,
  modelsError,
  activeModelId,
  onSelectVersion,
  onSelectModel,
}) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const list = (models ?? []).filter(m => !q || m.label.toLowerCase().includes(q));
    return [
      { key: '3d', title: '3D views', items: list.filter(m => m.kind !== 'sheet') },
      { key: 'sheet', title: 'Sheets 2D', items: list.filter(m => m.kind === 'sheet') },
    ];
  }, [models, q]);

  const latest = versions[0];
  const activeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [activeModelId, models]);   // mục đang xem luôn cuộn mượt ra giữa danh sách
  const total = models?.length ?? 0;

  return (
    <div className="sheets-panel">
      <div className="sheets-file" title={fileName}>{fileName}</div>

      <section className="sheets-section">
        <div className="sheets-section-title">
          Phiên bản <span className="sheets-count">{Math.max(1, versions.length)}</span>
        </div>
        {versions.length === 0 && <div className="sheets-note">Bản 1</div>}
        {versions.map(v => {
          const active = v.fileId === activeVersionFileId;
          const ready = v.geometryState === 'done';
          const meta = [formatDate(v.createdAt), formatSize(v.size)].filter(Boolean).join(' · ');
          return (
            <div
              key={v.fileId}
              className={`sheets-item version${active ? ' selected' : ''}${ready ? '' : ' disabled'}`}
              onClick={active || !ready ? undefined : () => onSelectVersion(v.fileId)}
              aria-current={active ? 'true' : undefined}
              title={active ? 'Phiên bản đang xem' : ready ? 'Mở phiên bản này' : STATE_LABEL[v.geometryState]}
            >
              <span className="sheets-version-no">{v.version + 1}</span>
              <div className="sheets-item-text">
                <span className="sheets-item-label">
                  Bản {v.version + 1}
                  {v === latest && <span className="sheets-badge">Mới nhất</span>}
                  {!ready && <span className="sheets-badge warn">{STATE_LABEL[v.geometryState]}</span>}
                </span>
                {meta && <span className="sheets-item-meta">{meta}</span>}
              </div>
            </div>
          );
        })}
      </section>

      <section className="sheets-section">
        {total >= SEARCH_MIN && (
          <div className="sheets-search">
            <SearchIcon size={14} />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Tìm view / sheet..."
            />
          </div>
        )}
        {models === null && !modelsError && <div className="sheets-note">Đang tải danh sách view…</div>}
        {modelsError && <div className="sheets-note error">Không tải được danh sách view: {modelsError}</div>}
        {models && groups.map(g => (
          <div key={g.key} className="sheets-group">
            <div className="sheets-section-title">
              {g.title} <span className="sheets-count">{g.items.length}</span>
            </div>
            {g.items.length === 0 && (
              <div className="sheets-note">{q ? 'Không có kết quả' : g.key === 'sheet' ? 'File không có sheet 2D' : 'Không có view 3D'}</div>
            )}
            {g.items.map(m => {
              const active = m.id === activeModelId;
              const Icon = m.kind === 'sheet' ? SheetIcon : Cube3DIcon;
              return (
                <div
                  key={m.id}
                  ref={active ? activeRef : undefined}
                  className={`sheets-item${active ? ' selected' : ''}`}
                  onClick={active ? undefined : () => onSelectModel(m.id)}
                  aria-current={active ? 'true' : undefined}
                  title={active ? `Đang xem: ${m.label}` : `Mở ${m.kind === 'sheet' ? 'sheet' : 'view'}: ${m.label}`}
                >
                  <Icon size={15} className="item-icon" />
                  <span className="sheets-item-label">{m.label}</span>
                </div>
              );
            })}
          </div>
        ))}
      </section>
    </div>
  );
};
