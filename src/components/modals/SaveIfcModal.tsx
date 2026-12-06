import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon, DownloadIcon, SaveIcon, UploadIcon } from '../ui/Icons';

export type SaveIfcDestination = 'download' | 'new_file' | 'new_version';

interface SaveIfcModalProps {
  isOpen: boolean;
  defaultName: string;
  canUploadVersion: boolean;
  originalFileName?: string;
  currentVersion?: number;
  onConfirm: (
    destination: SaveIfcDestination,
    filename: string,
    onProgress: (ratio: number, phase: 'building' | 'uploading' | 'converting') => void,
  ) => Promise<void>;
  onCancel: () => void;
}

const stripIfcExt = (name: string) => name.replace(/\.ifc$/i, '').trim();

export const SaveIfcModal: React.FC<SaveIfcModalProps> = ({
  isOpen,
  defaultName,
  canUploadVersion,
  originalFileName,
  currentVersion,
  onConfirm,
  onCancel,
}) => {
  const [destination, setDestination] = useState<SaveIfcDestination>('download');
  const [baseName, setBaseName] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDestination('download');
    const clean = stripIfcExt(defaultName);
    setBaseName(clean ? `${clean}_modified` : 'model_modified');
    setBusy(false);
    setStatusText(null);
    setError(null);
  }, [isOpen, defaultName]);

  useEffect(() => {
    if (!isOpen || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, busy, onCancel]);

  if (!isOpen) return null;

  const normalizedBase = stripIfcExt(baseName).replace(/[\\/:*?"<>|]/g, '_');
  const finalFilename = normalizedBase ? `${normalizedBase}.ifc` : '';

  const handleSelectDest = (next: SaveIfcDestination) => {
    if (busy) return;
    setDestination(next);
    setError(null);
    const origBase = stripIfcExt(defaultName);
    if (next === 'new_version' && origBase && baseName === `${origBase}_modified`) {
      setBaseName(origBase);
    } else if (next !== 'new_version' && origBase && baseName === origBase) {
      setBaseName(`${origBase}_modified`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!finalFilename) {
      setError('Vui lòng nhập tên file hợp lệ.');
      return;
    }
    setBusy(true);
    setError(null);
    setStatusText('Đang tạo file IFC…');
    try {
      await onConfirm(destination, finalFilename, (ratio, phase) => {
        if (phase === 'building') {
          setStatusText('Đang tạo file IFC…');
        } else if (phase === 'uploading') {
          const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
          setStatusText(`Đang tải lên server… ${pct}%`);
        } else {
          setStatusText('Đang khởi tạo convert VSFX…');
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      setStatusText(null);
    }
  };

  const options: {
    id: SaveIfcDestination;
    title: string;
    desc: string;
    disabled?: boolean;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'download',
      title: 'Lưu về máy',
      desc: 'Tải trực tiếp file .ifc đã chỉnh sửa về thiết bị của bạn.',
      icon: <DownloadIcon size={18} />,
    },
    {
      id: 'new_file',
      title: 'Upload file mới',
      desc: 'Tải lên server thành một file mới và tự động convert sang .vsfx.',
      icon: <UploadIcon size={18} />,
    },
    {
      id: 'new_version',
      title: 'Upload phiên bản mới',
      desc: canUploadVersion
        ? `Thêm phiên bản mới cho ${originalFileName || 'file hiện tại'}${currentVersion ? ` (hiện tại v${currentVersion})` : ''} và tự động convert.`
        : 'Chỉ khả dụng khi mở mô hình từ server.',
      disabled: !canUploadVersion,
      icon: <SaveIcon size={18} />,
    },
  ];

  return createPortal(
    <div className="modal-backdrop" onClick={() => !busy && onCancel()}>
      <form className="modal-card save-ifc-modal-card" onClick={e => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <span className="modal-title">Lưu file IFC</span>
          <button type="button" className="icon-btn" onClick={onCancel} disabled={busy} title="Đóng">
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="modal-body save-ifc-modal-body">
          <div className="save-ifc-field">
            <label className="save-ifc-label" htmlFor="save-ifc-filename">Tên file</label>
            <div className="save-ifc-input-group">
              <input
                id="save-ifc-filename"
                type="text"
                className="save-ifc-input"
                value={baseName}
                disabled={busy}
                autoFocus
                placeholder="Nhập tên file"
                onChange={e => setBaseName(e.target.value)}
                onKeyDown={e => e.stopPropagation()}
              />
              <span className="save-ifc-ext">.ifc</span>
            </div>
          </div>

          <div className="save-ifc-field">
            <span className="save-ifc-label">Hình thức lưu</span>
            <div className="save-ifc-options">
              {options.map(opt => {
                const selected = destination === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={busy || opt.disabled}
                    className={`save-ifc-option${selected ? ' selected' : ''}`}
                    onClick={() => handleSelectDest(opt.id)}
                  >
                    <span className="save-ifc-option-icon">{opt.icon}</span>
                    <span className="save-ifc-option-text">
                      <strong>{opt.title}</strong>
                      <span>{opt.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {statusText && <div className="save-ifc-status">{statusText}</div>}
          {error && <div className="save-ifc-error">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Huỷ
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !finalFilename}>
            {busy ? (statusText || 'Đang xử lý…') : destination === 'download' ? 'Tải về (.ifc)' : 'Upload & Convert'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
};
