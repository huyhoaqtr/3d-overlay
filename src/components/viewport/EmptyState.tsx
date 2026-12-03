import React, { useRef } from 'react';
import { Cube3DIcon, UploadIcon } from '../ui/Icons';

interface EmptyStateProps {
  /** Màn lớn: danh sách model luôn hiện bên trái */
  isDesktop: boolean;
  filesLoading: boolean;
  filesError: string | null;
  fileCount: number;
  /** Lỗi khi mở model gần nhất (nếu có) */
  loadError?: string | null;
  onReloadFiles: () => void;
  onOpenFile: (file: File) => void;
  onShowModelList: () => void;
}

/** Màn hình chờ hiển thị ở viewer khi chưa mở mô hình nào */
export const EmptyState: React.FC<EmptyStateProps> = ({
  isDesktop, filesLoading, filesError, fileCount, loadError, onReloadFiles, onOpenFile, onShowModelList,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  let status: React.ReactNode;
  if (filesLoading) status = 'Đang tải danh sách mô hình từ server…';
  else if (filesError) status = <span className="empty-state-error">Không tải được danh sách: {filesError}</span>;
  else if (fileCount === 0) status = 'Server chưa có mô hình nào sẵn sàng để xem.';
  else status = `${fileCount} mô hình có sẵn trên server`;

  return (
    <div className="empty-state" role="status">
      <div className="empty-state-card">
        <div className="empty-state-icon"><Cube3DIcon size={40} /></div>
        <h2 className="empty-state-title">Chưa mở mô hình nào</h2>
        <p className="empty-state-desc">
          {isDesktop
            ? 'Chọn một mô hình trong danh sách bên trái để bắt đầu xem.'
            : 'Mở danh sách mô hình để chọn file cần xem.'}
        </p>

        {loadError && <p className="empty-state-error">Không mở được mô hình: {loadError}</p>}

        <div className="empty-state-actions">
          {!isDesktop && (
            <button type="button" className="empty-state-btn primary" onClick={onShowModelList}>
              <Cube3DIcon size={14} /> Chọn mô hình
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            accept=".vsfx"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onOpenFile(f);
            }}
          />
          <button type="button" className="empty-state-btn" onClick={() => inputRef.current?.click()}>
            <UploadIcon size={14} /> Mở file .vsfx từ máy
          </button>
        </div>

        <div className="empty-state-status">
          {status}
          {(filesError || fileCount === 0) && !filesLoading && (
            <button type="button" className="empty-state-link" onClick={onReloadFiles}>Tải lại</button>
          )}
        </div>
        <div className="empty-state-hint">Hoặc kéo thả file <code>.vsfx</code> vào đây</div>
      </div>
    </div>
  );
};
