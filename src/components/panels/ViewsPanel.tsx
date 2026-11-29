import React, { useMemo, useRef, useState } from 'react';
import {
  Cube3DIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  UploadIcon,
} from '../ui/Icons';

interface ViewsPanelProps {
  onClose: () => void;
  samples: readonly string[];
  activeSample: string | null;
  onSelectSample: (name: string | null) => void;
  onOpenFile?: (file: File) => void;
  currentModelName?: string;
}

export const ViewsPanel: React.FC<ViewsPanelProps> = ({
  onClose,
  samples,
  activeSample,
  onSelectSample,
  onOpenFile,
  currentModelName,
}) => {
  const [modelsOpen, setModelsOpen] = useState(true);
  const [filterText, setFilterText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeName = activeSample || currentModelName || null;

  const allList = useMemo(() => {
    if (currentModelName && !samples.includes(currentModelName)) {
      return [currentModelName, ...samples];
    }
    return samples;
  }, [samples, currentModelName]);

  const activeModel = useMemo(() => {
    return allList.find(s => s === activeName) || activeName;
  }, [allList, activeName]);

  const remainingSamples = useMemo(() => {
    return allList.filter(s => s !== activeModel);
  }, [allList, activeModel]);

  const filteredRemaining = useMemo(() => {
    if (!filterText.trim()) return remainingSamples;
    const q = filterText.toLowerCase();
    return remainingSamples.filter(s => s.toLowerCase().includes(q));
  }, [remainingSamples, filterText]);

  const isMatchingActive = useMemo(() => {
    if (!activeModel) return false;
    if (!filterText.trim()) return true;
    return activeModel.toLowerCase().includes(filterText.toLowerCase());
  }, [activeModel, filterText]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onOpenFile) {
      onOpenFile(file);
    }
    if (e.target) e.target.value = '';
  };

  return (
    <aside className="autodesk-side-drawer">
      <div className="drawer-top-bar">
        <div className="drawer-heading-wrapper">
          <Cube3DIcon size={16} />
          <h3 className="drawer-heading">Models & Views</h3>
        </div>
        <div className="drawer-heading-actions">
          <button className="drawer-action-icon" onClick={onClose} title="Đóng panel">
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      {/* Search & Actions Bar */}
      <div className="drawer-search-bar">
        <input
          type="text"
          className="drawer-search-input"
          placeholder="Tìm kiếm file mô hình..."
          value={filterText}
          onChange={e => setFilterText(e.target.value)}
        />
        {onOpenFile && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".vsfx"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button
              className="drawer-upload-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Mở file .vsfx từ máy tính"
            >
              <UploadIcon size={14} />
              <span>Mở file</span>
            </button>
          </>
        )}
      </div>

      <div className="drawer-scroll-area">
        {/* 1. Active File Section (Luôn đưa lên đầu tiên và tách biệt) */}
        {activeModel && isMatchingActive && (
          <div className="active-model-section">
            <div className="active-model-header">
              <span className="active-model-title">Mô hình đang xem</span>
            </div>
            <div className="active-model-card">
              <div
                className="view-item-row selected"
                title={`Mô hình đang hiển thị: ${activeModel}`}
              >
                <Cube3DIcon size={16} className="item-icon" />
                <span className="item-title">{activeModel}</span>
                <span className="active-badge">Active</span>
              </div>
            </div>
          </div>
        )}


        {/* 3. Danh sách các file còn lại */}
        <div className="accordion-section">
          <div className="accordion-header" onClick={() => setModelsOpen(o => !o)}>
            <span className="accordion-arrow">
              {modelsOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            </span>
            <span className="accordion-title">Mô hình có sẵn ({filteredRemaining.length})</span>
          </div>

          {modelsOpen && (
            <div className="accordion-content">
              {filteredRemaining.map(sample => (
                <div
                  key={sample}
                  className="view-item-row"
                  onClick={() => onSelectSample(sample)}
                  title={`Click để chuyển sang mô hình: ${sample}`}
                >
                  <Cube3DIcon size={16} className="item-icon" />
                  <span className="item-title">{sample}</span>
                </div>
              ))}

              {filteredRemaining.length === 0 && (
                <div className="drawer-empty-state">
                  {filterText.trim()
                    ? `Không tìm thấy mô hình khác phù hợp "${filterText}"`
                    : 'Không còn mô hình nào khác.'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
