import React from 'react';
import { CloseIcon } from '../ui/Icons';
import type { DownloadItem } from '../../oda/useOdaDownloads';

interface DownloadCardsProps {
  downloads: readonly DownloadItem[];
  onDismiss?: (id: number) => void;
}

export const DownloadCards: React.FC<DownloadCardsProps> = ({ downloads, onDismiss }) => (
  <>
    {downloads.map(d => (
      <div key={`dl-${d.id}`} className={`upload-card ${d.phase}`}>
        <div className="upload-card-head">
          <span className="upload-card-name" title={d.name}>{d.name}</span>
          <span className="upload-card-state">
            {d.phase === 'downloading' && (d.percent !== null ? `Đang tải ${d.percent}%` : 'Đang tải…')}
            {d.phase === 'error' && 'Lỗi tải'}
          </span>
          {onDismiss && (
            <button
              type="button"
              className="drawer-action-icon"
              onClick={() => onDismiss(d.id)}
              title={d.phase === 'downloading' ? 'Huỷ tải' : 'Ẩn'}
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
        {d.phase === 'error' ? (
          <div className="upload-card-error">{d.error}</div>
        ) : (
          <div className={`upload-bar${d.percent === null ? ' indeterminate' : ''}`}>
            <div className="upload-bar-fill" style={{ width: `${d.percent ?? 0}%` }} />
          </div>
        )}
      </div>
    ))}
  </>
);
