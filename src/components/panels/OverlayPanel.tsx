import React from 'react';
import type { LoadStage, ModelSummary, Vec3 } from 'vsfx-viewer';
import { EyeIcon, EyeOffIcon, TrashIcon, UploadIcon, LayersIcon } from '../ui/Icons';

export type LoadStatus =
  | { state: 'idle' }
  | { state: 'loading'; name: string; stage: LoadStage; /** file lấy từ server (có bước tải) hay mở từ máy */ remote?: boolean; /** 0..1, chỉ có ở stage download khi biết dung lượng */ progress?: number }
  | { state: 'ready'; name: string }
  | { state: 'error'; name: string; message: string };

export interface LayerView {
  key: number;
  name: string;
  status: LoadStatus;
  summary: ModelSummary | null;
  building: boolean;
  visible: boolean;
  size: Vec3 | null;
}

const STAGE_LABEL: Record<LoadStage, string> = {
  download: 'Đang tải từ server',
  decompress: 'Đang giải nén',
  parse: 'Đang đọc cấu trúc',
  mesh: 'Đang dựng hình 3D',
};

const fmtSize = (s: Vec3, digits = 1) => s.map(v => v.toFixed(digits)).join(' × ') + ' m';

interface OverlayPanelProps {
  layers: LayerView[];
  highlightKey: number | null;
  onHighlight: (key: number) => void;
  onToggleVisible: (key: number) => void;
  onRemove: (key: number) => void;
  samples: readonly string[];
  onAddSample: (name: string) => void;
  onAddFile: (file: File) => void;
}

export const OverlayPanel: React.FC<OverlayPanelProps> = ({
  layers,
  highlightKey,
  onHighlight,
  onToggleVisible,
  onRemove,
  samples,
  onAddSample,
  onAddFile,
}) => {
  return (
    <div className="panel-content">
      <div className="panel-section">
        <div className="section-title">
          <LayersIcon size={15} />
          <span>DANH SÁCH MÔ HÌNH ({layers.length})</span>
        </div>

        <div className="layer-list-container">
          {layers.map(layer => {
            const isReady = layer.status.state === 'ready';
            const isHighlight = layer.key === highlightKey;
            return (
              <div
                key={layer.key}
                className={`layer-item ${isHighlight ? 'active-layer' : ''} ${!layer.visible ? 'layer-hidden' : ''}`}
              >
                <button
                  className="layer-vis-btn"
                  onClick={() => onToggleVisible(layer.key)}
                  title={layer.visible ? 'Ẩn layer' : 'Hiện layer'}
                >
                  {layer.visible ? <EyeIcon size={16} /> : <EyeOffIcon size={16} />}
                </button>

                <div
                  className="layer-info-btn"
                  onClick={() => isReady && onHighlight(layer.key)}
                  title={isReady ? 'Nhấp để tô sáng toàn bộ mô hình này' : ''}
                >
                  <span className="layer-name">{layer.name}</span>
                  <div className="layer-subtext">
                    {layer.status.state === 'loading' && (
                      <span className="status-loading">{STAGE_LABEL[layer.status.stage]}...</span>
                    )}
                    {layer.status.state === 'error' && (
                      <span className="status-error">Lỗi: {layer.status.message}</span>
                    )}
                    {layer.building && <span className="status-loading">Đang dựng lại...</span>}
                    {isReady && layer.size && (
                      <span className="status-ready">{fmtSize(layer.size, 1)}</span>
                    )}
                  </div>
                </div>

                {layers.length > 1 && (
                  <button
                    className="layer-remove-btn"
                    title="Gỡ bỏ mô hình này"
                    onClick={() => onRemove(layer.key)}
                  >
                    <TrashIcon size={15} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <UploadIcon size={15} />
          <span>CHỒNG GHÉP MÔ HÌNH (FEDERATED)</span>
        </div>

        <div className="overlay-add-controls">
          <div className="control-group">
            <label className="control-label">Chồng thêm file mẫu:</label>
            <select
              className="panel-select"
              value=""
              onChange={e => {
                if (e.target.value) onAddSample(e.target.value);
              }}
            >
              <option value="">— Chọn file mẫu —</option>
              {samples.map(s => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="control-group">
            <label className="control-label">Chồng thêm file từ máy:</label>
            <label className="panel-file-btn">
              <UploadIcon size={15} />
              <span>Chọn file .vsfx...</span>
              <input
                type="file"
                accept=".vsfx"
                multiple
                style={{ display: 'none' }}
                onChange={e => {
                  const files = [...(e.target.files ?? [])];
                  files.forEach(onAddFile);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <p className="panel-hint">
            💡 Kéo thả file <code>.vsfx</code> vào màn hình để mở. Giữ phím <b>Shift</b> khi thả để tự động chồng thêm vào dự án hiện tại.
          </p>
        </div>
      </div>
    </div>
  );
};
