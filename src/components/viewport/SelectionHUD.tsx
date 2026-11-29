import React from 'react';
import type { SelectionInfo } from '../../vsfx';
import { EyeOffIcon, IsolateIcon, InfoIcon, CloseIcon } from '../ui/Icons';

interface SelectionHUDProps {
  selection: SelectionInfo;
  onHide: () => void;
  onIsolate: () => void;
  onOpenProperties: () => void;
  onClear: () => void;
}

export const SelectionHUD: React.FC<SelectionHUDProps> = ({
  selection,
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
