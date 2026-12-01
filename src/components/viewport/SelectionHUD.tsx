import React from 'react';
import type { SelectionInfo } from '../../vsfx';
import { EyeOffIcon, IsolateIcon, InfoIcon, CloseIcon } from '../ui/Icons';

interface SelectionHUDProps {
  selection: SelectionInfo;
  fillColor: string;
  onFillColorChange: (hex: string) => void;
  onFill: (hex: string) => void;
  onClearColor: () => void;
  onHide: () => void;
  onIsolate: () => void;
  onOpenProperties: () => void;
  onClear: () => void;
}

export const SelectionHUD: React.FC<SelectionHUDProps> = ({
  selection,
  fillColor,
  onFillColorChange,
  onFill,
  onClearColor,
  onHide,
  onIsolate,
  onOpenProperties,
  onClear,
}) => {
  return (
    <div className="selection-hud-pill">
      <div className="hud-info" onClick={onOpenProperties} title="Xem thuộc tính chi tiết">
        <span className="hud-badge">{selection.handle}</span>
        <span className="hud-title">{selection.name || 'Phần tử'}</span>
      </div>

      <div className="hud-divider" />

      <div className="hud-actions">
        <button className="hud-btn" onClick={onIsolate} title="Cô lập (I)">
          <IsolateIcon size={14} />
          <span>Cô lập</span>
        </button>

        <button className="hud-btn" onClick={onHide} title="Ẩn (H)">
          <EyeOffIcon size={14} />
          <span>Ẩn</span>
        </button>

        <input
          type="color"
          value={fillColor}
          onChange={e => {
            onFillColorChange(e.target.value);
            onFill(e.target.value);
          }}
          title="Chọn màu để tô cho đối tượng đang chọn"
          style={{
            width: 22,
            height: 22,
            padding: 0,
            border: '1px solid rgba(255,255,255,0.28)',
            borderRadius: 4,
            background: 'transparent',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        />
        <button className="hud-btn" onClick={() => onFill(fillColor)} title="Tô màu đang chọn">
          <span>Tô màu</span>
        </button>
        <button className="hud-btn" onClick={onClearColor} title="Xóa màu đã tô">
          <span>Xóa màu</span>
        </button>

        <button className="hud-btn" onClick={onOpenProperties} title="Xem thuộc tính">
          <InfoIcon size={14} />
          <span>Thuộc tính</span>
        </button>

        <button className="hud-btn-close" onClick={onClear} title="Bỏ chọn (Esc)">
          <CloseIcon size={13} />
        </button>
      </div>
    </div>
  );
};
