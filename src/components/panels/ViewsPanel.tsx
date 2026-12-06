import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Cube3DIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  MoreVerticalIcon,
  TrashIcon,
  UploadIcon,
} from '../ui/Icons';
import type { OdaStatus } from '../../oda/odaApi';
import type { UploadItem } from '../../oda/useOdaUploads';
import type { DownloadItem } from '../../oda/useOdaDownloads';
import { DownloadCards } from './DownloadCards';
import { ConfirmModal } from '../modals/ConfirmModal';

const STATUS_LABEL: Record<OdaStatus, string> = {
  none: 'Not converted',
  waiting: 'Waiting',
  inprogress: 'Processing',
  done: 'Ready',
  failed: 'Failed',
  stuck: 'Stuck',
};

const STATUS_HINT: Record<OdaStatus, string> = {
  none: 'File chưa được convert sang .vsfx — bấm "Convert" để bắt đầu',
  waiting: 'Job convert đang chờ server xử lý',
  inprogress: 'Server đang convert file sang .vsfx',
  done: '',
  failed: 'Convert thất bại',
  stuck: 'Job convert bị treo',
};

export interface SampleInfo {
  /** Kích thước file gốc (byte) */
  size?: number;
  /** Thời điểm upload lên server (ISO) */
  uploadedAt?: string;
}

const formatSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};

const parseDate = (iso?: string): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

const formatDate = (d: Date): string =>
  d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

interface ViewsPanelProps {
  /** Không truyền = panel cố định (màn lớn), ẩn nút đóng */
  onClose?: () => void;
  /** Tên các file trên server (mọi trạng thái) */
  samples: readonly string[];
  /** Trạng thái convert theo tên file; không có = sẵn sàng (vd file mở từ máy) */
  sampleStatus?: ReadonlyMap<string, OdaStatus>;
  /** Kích thước + thời gian upload theo tên file */
  sampleInfo?: ReadonlyMap<string, SampleInfo>;
  activeSample: string | null;
  onSelectSample: (name: string | null) => void;
  /** Đang tải danh sách file từ server */
  samplesLoading?: boolean;
  /** Lỗi khi tải danh sách file từ server */
  samplesError?: string | null;
  onReloadSamples?: () => void;
  /** Convert lại file chưa có / lỗi convert */
  onConvertSample?: (name: string) => void;
  /** Tải .vsfx của file về máy */
  onDownloadSample?: (name: string) => void;
  /** Xoá file khỏi server (đã xác nhận trong panel) */
  onDeleteSample?: (name: string) => void | Promise<void>;
  /** Mở file .vsfx từ máy (không qua server) */
  onOpenFile?: (file: File) => void;
  /** Upload file lên server */
  onUploadFiles?: (files: File[]) => void;
  uploadAccept?: string;
  uploads?: readonly UploadItem[];
  onDismissUpload?: (id: number) => void;
  downloads?: readonly DownloadItem[];
  onDismissDownload?: (id: number) => void;
  currentModelName?: string;
}

export const ViewsPanel: React.FC<ViewsPanelProps> = ({
  onClose,
  samples,
  sampleStatus,
  sampleInfo,
  activeSample,
  onSelectSample,
  samplesLoading = false,
  samplesError = null,
  onReloadSamples,
  onConvertSample,
  onDownloadSample,
  onDeleteSample,
  onOpenFile,
  onUploadFiles,
  uploadAccept = '',
  uploads = [],
  onDismissUpload,
  downloads = [],
  onDismissDownload,
  currentModelName,
}) => {
  const [modelsOpen, setModelsOpen] = useState(true);
  const [menuSample, setMenuSample] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [confirmDeleteSample, setConfirmDeleteSample] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuPopupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuSample) { setMenuPos(null); return; }
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuPopupRef.current?.contains(t) || menuTriggerRef.current?.contains(t)) return;
      setMenuSample(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuSample(null);
    };
    const onScrollOrResize = () => setMenuSample(null);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [menuSample]);

  useLayoutEffect(() => {
    if (!menuSample || !menuTriggerRef.current || !menuPopupRef.current) return;
    const tr = menuTriggerRef.current.getBoundingClientRect();
    const mr = menuPopupRef.current.getBoundingClientRect();
    const pad = 8, gap = 4;
    const vw = window.innerWidth, vh = window.innerHeight;
    const spaceBelow = vh - tr.bottom - pad;
    const spaceAbove = tr.top - pad;
    const top = spaceBelow >= mr.height + gap || spaceBelow >= spaceAbove
      ? Math.min(vh - mr.height - pad, tr.bottom + gap)
      : Math.max(pad, tr.top - mr.height - gap);
    const alignRightLeft = tr.right - mr.width;
    const left = alignRightLeft >= pad
      ? Math.min(vw - mr.width - pad, alignRightLeft)
      : Math.min(vw - mr.width - pad, Math.max(pad, tr.left));
    setMenuPos({ top, left });
  }, [menuSample]);
  const [filterText, setFilterText] = useState('');
  const localInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const activeName = activeSample || currentModelName || null;

  const downloadingKeys = useMemo(
    () => new Set(downloads.filter(d => d.phase === 'downloading').map(d => d.key)),
    [downloads],
  );

  // File mở từ máy không nằm trong danh sách server -> hiển thị riêng
  const localName = currentModelName && !samples.includes(currentModelName) ? currentModelName : null;
  const allList = samples;

  const filteredList = useMemo(() => {
    if (!filterText.trim()) return allList;
    const q = filterText.toLowerCase();
    return allList.filter(s => s.toLowerCase().includes(q));
  }, [allList, filterText]);

  // Luôn cuộn mượt model đang xem ra giữa danh sách
  const activeRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!modelsOpen) return;
    const id = requestAnimationFrame(() =>
      activeRowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
    );
    return () => cancelAnimationFrame(id);
  }, [activeName, modelsOpen, filteredList.length, samplesLoading]);

  const handleLocalChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onOpenFile) onOpenFile(file);
    e.target.value = '';
  };

  const handleUploadChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length && onUploadFiles) onUploadFiles(files);
  };

  const pendingCount = useMemo(() => {
    let n = 0;
    sampleStatus?.forEach(v => { if (v === 'waiting' || v === 'inprogress') n++; });
    return n;
  }, [sampleStatus]);

  return (
    <aside className="autodesk-side-drawer">
      <div className="drawer-top-bar">
        <div className="drawer-heading-wrapper">
          <Cube3DIcon size={16} />
          <h3 className="drawer-heading">Models & Views</h3>
        </div>
        <div className="drawer-heading-actions">
          {onClose && (
            <button className="drawer-action-icon" onClick={onClose} title="Đóng panel">
              <CloseIcon size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className="drawer-search-bar">
        <input
          type="text"
          className="drawer-search-input"
          placeholder="Tìm kiếm file mô hình..."
          value={filterText}
          onChange={e => setFilterText(e.target.value)}
        />
      </div>

      {/* Upload lên server / mở file từ máy */}
      {(onUploadFiles || onOpenFile) && (
        <div className="drawer-action-row">
          {onUploadFiles && (
            <>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                accept={uploadAccept || undefined}
                style={{ display: 'none' }}
                onChange={handleUploadChange}
              />
              <button
                type="button"
                className="drawer-btn primary"
                onClick={() => uploadInputRef.current?.click()}
                title="Tải file lên server để convert và xem"
              >
                <UploadIcon size={14} />
                <span>Tải lên server</span>
              </button>
            </>
          )}
          {onOpenFile && (
            <>
              <input
                ref={localInputRef}
                type="file"
                accept=".vsfx"
                style={{ display: 'none' }}
                onChange={handleLocalChange}
              />
              <button
                type="button"
                className="drawer-btn"
                onClick={() => localInputRef.current?.click()}
                title="Xem trực tiếp file .vsfx từ máy tính (không tải lên server)"
              >
                <Cube3DIcon size={14} />
                <span>Mở từ máy</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Tiến độ upload & download */}
      {(uploads.length > 0 || downloads.length > 0) && (
        <div className="upload-list">
          {uploads.map(u => (
            <div key={`up-${u.id}`} className={`upload-card ${u.phase}`}>
              <div className="upload-card-head">
                <span className="upload-card-name" title={u.name}>{u.name}</span>
                <span className="upload-card-state">
                  {u.phase === 'uploading' && `${u.percent}%`}
                  {u.phase === 'converting' && 'Đang tạo job…'}
                  {u.phase === 'error' && 'Lỗi'}
                </span>
                {u.phase === 'error' && onDismissUpload && (
                  <button type="button" className="drawer-action-icon" onClick={() => onDismissUpload(u.id)} title="Ẩn">
                    <CloseIcon size={12} />
                  </button>
                )}
              </div>
              {u.phase === 'error' ? (
                <div className="upload-card-error">{u.error}</div>
              ) : (
                <div className={`upload-bar${u.phase === 'converting' ? ' indeterminate' : ''}`}>
                  <div className="upload-bar-fill" style={{ width: `${u.percent}%` }} />
                </div>
              )}
            </div>
          ))}
          <DownloadCards downloads={downloads} onDismiss={onDismissDownload} />
        </div>
      )}

      {localName && (
        <div className="local-model">
          <div className="local-model-label">Đang xem · file từ máy</div>
          <div className="view-item-row selected" title={`Mô hình mở từ máy: ${localName}`}>
            <Cube3DIcon size={16} className="item-icon" />
            <span className="item-title">{localName}</span>
          </div>
        </div>
      )}

      <div className="drawer-scroll-area">
        <div className={`accordion-section${modelsOpen ? ' models-fill' : ''}`}>
          <div className="accordion-header" onClick={() => setModelsOpen(o => !o)}>
            <span className="accordion-arrow">
              {modelsOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            </span>
            <div>
              <span className="accordion-title" style={{ flex: 1 }}>
                Mô hình trên server ({filteredList.length})
              </span>
              <br />
              {pendingCount > 0 && <span className="pending-note">{pendingCount} đang convert</span>}
            </div>
            {onReloadSamples && (
              <button
                type="button"
                className="header-chip-btn"
                onClick={e => { e.stopPropagation(); onReloadSamples(); }}
                disabled={samplesLoading}
                style={{ marginLeft: 'auto' }}
                title="Tải lại danh sách file từ server"
              >
                {samplesLoading ? 'Đang tải…' : '↻ Tải lại'}
              </button>
            )}
          </div>

          {modelsOpen && (
            <div className="accordion-content models-list">
              {filteredList.map(sample => {
                const state: OdaStatus = sampleStatus?.get(sample) ?? 'done';
                const ready = state === 'done';
                const isActive = sample === activeName;
                const canConvert = !!onConvertSample && state === 'none';
                const info = sampleInfo?.get(sample);
                const sizeText = formatSize(info?.size);
                const uploaded = parseDate(info?.uploadedAt);
                const metaText = [sizeText, uploaded && formatDate(uploaded)].filter(Boolean).join(' · ');
                const isDownloading = downloadingKeys.has(`orig:${sample}`);
                return (
                  <React.Fragment key={sample}>
                  <div
                    ref={isActive ? activeRowRef : undefined}
                    className={`view-item-row${isActive ? ' selected' : ''}${ready ? '' : ' not-ready'}`}
                    // mô hình đang mở: không click lại (tránh tải lại từ server và xoá công cụ/markup đang dùng)
                    onClick={ready && !isActive ? () => onSelectSample(sample) : undefined}
                    aria-current={isActive ? 'true' : undefined}
                    title={isActive ? `Đang xem: ${sample}` : ready ? `Click để chuyển sang mô hình: ${sample}` : `${sample} — ${STATUS_HINT[state]}`}
                  >
                    <Cube3DIcon size={16} className="item-icon" />
                    <div className="item-text">
                      <span className="item-title">{sample}</span>
                      {(metaText || !ready) && (
                        <div className="item-meta-row">
                          {metaText && (
                            <span className="item-meta" title={uploaded ? `Upload lúc ${uploaded.toLocaleString('vi-VN')}` : undefined}>
                              {metaText}
                            </span>
                          )}
                          {!ready && (
                            <span className={`status-chip ${state}`} title={STATUS_HINT[state]} style={{ marginLeft: 'auto' }}>
                              {state === 'inprogress' && <span className="status-spinner" aria-hidden="true" />}
                              {STATUS_LABEL[state]}
                            </span>
                          )}
                          {canConvert && (
                            <button
                              type="button"
                              className="status-action"
                              onClick={e => { e.stopPropagation(); onConvertSample!(sample); }}
                            >
                              Convert
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {(onDownloadSample || onDeleteSample) && (() => {
                      const menuOpen = menuSample === sample;
                      const menuHost = (typeof document !== 'undefined' && document.querySelector('.app-container')) || document.body;
                      return (
                        <div className={`item-actions${isDownloading ? ' busy' : ''}${menuOpen ? ' open' : ''}`}>
                          <button
                            ref={menuOpen ? menuTriggerRef : undefined}
                            type="button"
                            className="item-action-btn"
                            title="Tuỳ chọn"
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            onClick={e => { e.stopPropagation(); setMenuSample(menuOpen ? null : sample); }}
                          >
                            {isDownloading ? <span className="status-spinner" aria-hidden="true" /> : <MoreVerticalIcon size={15} />}
                          </button>
                          {menuOpen && createPortal(
                            <div
                              ref={menuPopupRef}
                              className="item-more-menu"
                              role="menu"
                              style={menuPos ? { top: menuPos.top, left: menuPos.left } : { top: -9999, left: -9999, visibility: 'hidden' }}
                              onClick={e => e.stopPropagation()}
                            >
                              {onDownloadSample && (
                                <button
                                  type="button"
                                  className="item-more-item"
                                  role="menuitem"
                                  disabled={isDownloading}
                                  onClick={() => { setMenuSample(null); onDownloadSample(sample); }}
                                >
                                  <DownloadIcon size={14} />
                                  <span>{isDownloading ? 'Đang tải…' : 'Download'}</span>
                                </button>
                              )}
                              {onDeleteSample && (
                                <button
                                  type="button"
                                  className="item-more-item danger"
                                  role="menuitem"
                                  onClick={() => {
                                    setMenuSample(null);
                                    setConfirmDeleteSample(sample);
                                    setConfirmDeleteOpen(true);
                                  }}
                                >
                                  <TrashIcon size={14} />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>,
                            menuHost,
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  </React.Fragment>
                );
              })}

              {samplesError && (
                <div className="drawer-empty-state" style={{ color: '#ef4444' }}>
                  Không tải được danh sách file: {samplesError}
                </div>
              )}

              {filteredList.length === 0 && !samplesError && (
                <div className="drawer-empty-state">
                  {samplesLoading
                    ? 'Đang tải danh sách file từ server…'
                    : filterText.trim()
                      ? `Không tìm thấy mô hình phù hợp "${filterText}"`
                      : 'Chưa có mô hình nào — hãy tải file lên server.'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        isOpen={confirmDeleteOpen}
        title="Xoá file khỏi server"
        message={(
          <>
            <p className="confirm-modal-text">
              Bạn có chắc muốn xoá <strong>{confirmDeleteSample}</strong> khỏi server?
            </p>
            <p className="confirm-modal-sub">Hành động này không thể hoàn tác.</p>
          </>
        )}
        confirmLabel="Xoá"
        loadingLabel="Đang xoá…"
        successMessage={<>Đã xoá <strong>{confirmDeleteSample}</strong> khỏi server.</>}
        cancelLabel="Huỷ"
        danger
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          const target = confirmDeleteSample;
          if (target && onDeleteSample) await onDeleteSample(target);
        }}
      />
    </aside>
  );
};
