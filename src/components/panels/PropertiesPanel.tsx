import React from 'react';
import type { SelectionInfo, Vec3 } from '../../vsfx';
import type { LayerView } from './OverlayPanel';
import { unitLabel } from '../../vsfx';
import { EyeOffIcon, IsolateIcon, CloseIcon, InfoIcon, BoxIcon } from '../ui/Icons';

interface PropertiesPanelProps {
  selection: SelectionInfo | null;
  activeLayer: LayerView | null;
  fillColor?: string;
  onFillColorChange?: (hex: string) => void;
  onFillSelected?: (hex: string) => void;
  onClearSelectedColor?: () => void;
  onHideSelected: () => void;
  onIsolateSelected: () => void;
  onClearSelection: () => void;
}

const fmtSize = (s: Vec3, digits = 2) => s.map(v => v.toFixed(digits)).join(' × ') + ' m';

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  selection,
  activeLayer,
  fillColor = '#ef4444',
  onFillColorChange,
  onFillSelected,
  onClearSelectedColor,
  onHideSelected,
  onIsolateSelected,
  onClearSelection,
}) => {
  if (selection) {
    const volume = (selection.size[0] * selection.size[1] * selection.size[2]).toFixed(2);
    return (
      <div className="panel-content">
        <div className="panel-section">
          <div className="section-title">
            <InfoIcon size={15} />
            <span>ĐỐI TƯỢNG ĐANG CHỌN</span>
          </div>

          <table className="property-table">
            <tbody>
              {selection.file && (
                <tr>
                  <td className="prop-name">Mô hình nguồn</td>
                  <td className="prop-value highlight">{selection.file}</td>
                </tr>
              )}
              <tr>
                <td className="prop-name">Tên / Category</td>
                <td className="prop-value font-medium">{selection.name || 'Phần tử không tên'}</td>
              </tr>
              <tr>
                <td className="prop-name">ID / Handle</td>
                <td className="prop-value code-badge">{selection.handle}</td>
              </tr>
              <tr>
                <td className="prop-name">Chỉ số Entity</td>
                <td className="prop-value">#{selection.id}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="panel-section">
          <div className="section-title">
            <BoxIcon size={15} />
            <span>HÌNH HỌC & ĐO LƯỜNG</span>
          </div>

          <table className="property-table">
            <tbody>
              <tr>
                <td className="prop-name">Kích thước (DxRxC)</td>
                <td className="prop-value">{fmtSize(selection.size, 2)}</td>
              </tr>
              <tr>
                <td className="prop-name">Thể tích bao ước tính</td>
                <td className="prop-value">{volume} m³</td>
              </tr>
              <tr>
                <td className="prop-name">Số tam giác lưới</td>
                <td className="prop-value">{selection.triangles.toLocaleString()} faces</td>
              </tr>
              {selection.lines > 0 && (
                <tr>
                  <td className="prop-name">Đoạn thẳng / Wire</td>
                  <td className="prop-value">{selection.lines.toLocaleString()} segments</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="panel-actions-wrapper">
          <button className="action-btn" onClick={onHideSelected} title="Ẩn đối tượng khỏi khung nhìn (H)">
            <EyeOffIcon size={14} />
            <span>Ẩn (H)</span>
          </button>
          <button className="action-btn" onClick={onIsolateSelected} title="Cô lập chỉ xem đối tượng này (I)">
            <IsolateIcon size={14} />
            <span>Cô lập (I)</span>
          </button>
          <button className="action-btn secondary" onClick={onClearSelection} title="Bỏ chọn (Esc)">
            <CloseIcon size={14} />
            <span>Bỏ chọn</span>
          </button>
        </div>

        {onFillSelected && (
          <div className="panel-actions-wrapper" style={{ marginTop: 8 }}>
            <input
              type="color"
              value={fillColor}
              onChange={e => {
                onFillColorChange?.(e.target.value);
                onFillSelected(e.target.value);
              }}
              title="Chọn màu để tô"
              style={{ width: 32, height: 32, padding: 0, border: '1px solid #d1d5db', borderRadius: 6, cursor: 'pointer', flexShrink: 0 }}
            />
            <button className="action-btn" onClick={() => onFillSelected(fillColor)} title="Tô màu đối tượng đang chọn">
              <span>Tô màu</span>
            </button>
            {onClearSelectedColor && (
              <button className="action-btn secondary" onClick={onClearSelectedColor} title="Xóa màu đã tô">
                <span>Xóa màu</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // Khi chưa chọn đối tượng: hiển thị tổng quan của file active
  const summary = activeLayer?.summary;
  return (
    <div className="panel-content">
      <div className="empty-selection-notice">
        <InfoIcon size={24} className="notice-icon" />
        <p>Nhấp chuột vào bất kỳ đối tượng nào trên mô hình để kiểm tra thuộc tính BIM / CAD.</p>
      </div>

      {activeLayer && summary && (
        <div className="panel-section">
          <div className="section-title">
            <BoxIcon size={15} />
            <span>THÔNG TIN MÔ HÌNH HIỆN TẠI</span>
          </div>

          <table className="property-table">
            <tbody>
              <tr>
                <td className="prop-name">Tên file</td>
                <td className="prop-value highlight">{activeLayer.name}</td>
              </tr>
              <tr>
                <td className="prop-name">Định dạng file</td>
                <td className="prop-value">{summary.format}</td>
              </tr>
              {activeLayer.size && (
                <tr>
                  <td className="prop-name">Kích thước tổng thể</td>
                  <td className="prop-value">{fmtSize(activeLayer.size, 1)}</td>
                </tr>
              )}
              <tr>
                <td className="prop-name">Đơn vị file gốc</td>
                <td className="prop-value">{unitLabel(summary.unitMM)}</td>
              </tr>
              <tr>
                <td className="prop-name">Tổng số Mesh</td>
                <td className="prop-value">{summary.meshCount.toLocaleString()}</td>
              </tr>
              <tr>
                <td className="prop-name">Số đối tượng / Instance</td>
                <td className="prop-value">{summary.instanceCount.toLocaleString()}</td>
              </tr>
              <tr>
                <td className="prop-name">Bản ghi cấu trúc</td>
                <td className="prop-value">{summary.records.toLocaleString()}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
