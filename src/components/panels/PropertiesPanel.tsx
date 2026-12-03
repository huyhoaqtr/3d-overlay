import React, { useEffect, useMemo, useState } from 'react';
import type { SelectionInfo, Vec3 } from '../../vsfx';
import type { LayerView } from './OverlayPanel';
import { unitLabel } from '../../vsfx';
import { getOdaProperties, toOdaHandle, type OdaPropertyGroup } from '../../oda/odaApi';
import { EyeOffIcon, IsolateIcon, CloseIcon, InfoIcon, BoxIcon, ChevronDownIcon, ChevronRightIcon } from '../ui/Icons';

interface PropertiesPanelProps {
  selection: SelectionInfo | null;
  /** id file trên server chứa đối tượng đang chọn (để lấy thuộc tính theo handle) */
  fileId?: string;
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

type PropsState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'done'; props: OdaPropertyGroup | null };

/** Thuộc tính từ server ODA theo handle; chỉ phụ thuộc chuỗi fileId + handle (1 request mỗi lần đổi chọn). */
function useServerProperties(fileId: string | undefined, handle: string | null): PropsState {
  const [st, setSt] = useState<PropsState>({ state: 'idle' });
  useEffect(() => {
    if (!fileId || !handle) { setSt({ state: 'idle' }); return; }
    const ac = new AbortController();
    setSt({ state: 'loading' });
    getOdaProperties(fileId, handle, ac.signal)
      .then(props => setSt({ state: 'done', props }))
      .catch(e => {
        if (ac.signal.aborted) return;
        console.error('[ODA] properties', e);
        setSt({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      });
    return () => ac.abort();
  }, [fileId, handle]);
  return st;
}

interface PropRow { name: string; value: string | null; level: number; path: string }

/** Làm phẳng cây nhóm -> danh sách dòng (sắp xếp theo tên như WebViewer) */
function flatten(group: OdaPropertyGroup, level = 0, parent = '', out: PropRow[] = []): PropRow[] {
  for (const name of Object.keys(group).sort((a, b) => a.localeCompare(b))) {
    const v = group[name];
    const path = parent ? `${parent}\u0000${name}` : name;
    if (v && typeof v === 'object') {
      out.push({ name, value: null, level, path });
      flatten(v, level + 1, path, out);
    } else {
      out.push({ name, value: v == null ? '' : String(v), level, path });
    }
  }
  return out;
}

const ServerProperties: React.FC<{ props: OdaPropertyGroup }> = ({ props }) => {
  const rows = useMemo(() => flatten(props), [props]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => setCollapsed(new Set()), [props]);

  const toggle = (path: string) =>
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });

  // dòng bị ẩn khi một nhóm cha bất kỳ đang thu gọn
  const isHidden = (path: string) => {
    let i = path.lastIndexOf('\u0000');
    while (i > 0) {
      if (collapsed.has(path.slice(0, i))) return true;
      i = path.lastIndexOf('\u0000', i - 1);
    }
    return false;
  };

  if (!rows.length) return <div className="prop-status">Đối tượng không có thuộc tính.</div>;

  return (
    <table className="property-table server-props">
      <tbody>
        {rows.filter(r => !isHidden(r.path)).map(r =>
          r.value === null ? (
            <tr key={r.path} className="prop-group-row" onClick={() => toggle(r.path)}>
              <td colSpan={2} style={{ paddingLeft: 4 + r.level * 12 }}>
                <span className="prop-group-arrow">
                  {collapsed.has(r.path) ? <ChevronRightIcon size={11} /> : <ChevronDownIcon size={11} />}
                </span>
                {r.name}
              </td>
            </tr>
          ) : (
            <tr key={r.path}>
              <td className="prop-name" style={{ paddingLeft: 4 + r.level * 12 }} title={r.name}>{r.name}</td>
              <td className="prop-value">{r.value}</td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
};

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  selection,
  fileId,
  activeLayer,
  fillColor = '#ef4444',
  onFillColorChange,
  onFillSelected,
  onClearSelectedColor,
  onHideSelected,
  onIsolateSelected,
  onClearSelection,
}) => {
  const multi = (selection?.count ?? 1) > 1;
  const odaHandle = selection && !multi ? toOdaHandle(selection.handle) : null;
  const server = useServerProperties(fileId, odaHandle);

  if (selection) {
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
                <td className="prop-name">{multi ? 'Số đối tượng' : 'Handle'}</td>
                <td className="prop-value code-badge">{selection.handle}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="panel-section">
          <div className="section-title">
            <BoxIcon size={15} />
            <span>THUỘC TÍNH</span>
          </div>
          {multi ? (
            <div className="prop-status">Đang chọn nhiều đối tượng — chọn một đối tượng để xem thuộc tính.</div>
          ) : !fileId ? (
            <div className="prop-status">Mô hình không nằm trên server nên không có thuộc tính.</div>
          ) : !odaHandle ? (
            <div className="prop-status">Đối tượng không có handle để tra thuộc tính.</div>
          ) : server.state === 'loading' || server.state === 'idle' ? (
            <div className="prop-status"><span className="status-spinner" aria-hidden="true" /> Đang tải thuộc tính…</div>
          ) : server.state === 'error' ? (
            <div className="prop-status error">Không tải được thuộc tính: {server.message}</div>
          ) : server.props ? (
            <ServerProperties props={server.props} />
          ) : (
            <div className="prop-status">Server không có thuộc tính cho handle {odaHandle}.</div>
          )}
        </div>

        <div className="panel-actions-wrapper prop-actions-3col">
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
          <div className="panel-actions-wrapper prop-actions-color">
            <label className="prop-color-swatch" style={{ background: fillColor }} title="Chọn màu để tô">
              <input
                type="color"
                value={fillColor}
                onChange={e => {
                  onFillColorChange?.(e.target.value);
                  onFillSelected(e.target.value);
                }}
              />
            </label>
            <button className="action-btn primary" onClick={() => onFillSelected(fillColor)} title="Tô màu đối tượng đang chọn">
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
