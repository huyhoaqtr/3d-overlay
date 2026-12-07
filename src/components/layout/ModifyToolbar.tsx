import React, { useEffect, useState } from 'react';
import type { ModifyMode, ModifyState } from 'vsfx-viewer';
import { CloseIcon, DownloadIcon, DuplicateIcon, MarkupClearIcon, MoveIcon, OrbitIcon, PanIcon, RedoIcon, RotateIcon, SaveIcon, ScaleIcon, TrashIcon, UndoIcon, ZoomIcon } from '../ui/Icons';

export type ModifyNav = 'orbit' | 'pan' | 'zoom' | null;

export interface IfcCacheStatus {
  status: 'idle' | 'downloading' | 'ready' | 'error';
  progress: number;
  error?: string;
}

interface ModifyToolbarProps {
  state: ModifyState | null;
  nav: ModifyNav;
  onNavChange: (nav: ModifyNav) => void;
  onModeChange: (mode: ModifyMode) => void;
  onPositionChange: (x: number, y: number, z: number) => void;
  onRotationChange: (rx: number, ry: number, rz: number) => void;
  onScaleChange: (sx: number, sy: number, sz: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearAll: () => void;
  canSaveIfc?: boolean;
  ifcCacheState?: IfcCacheStatus;
  savingIfc?: boolean;
  onSaveIfc?: () => void;
  onClose: () => void;
}

const AXES = ['X', 'Y', 'Z'] as const;

const NumField: React.FC<{ axis: string; value: number; step: number; digits: number; min?: number; disabled: boolean; onCommit: (v: number) => void }> = ({
  axis, value, step, digits, min, disabled, onCommit,
}) => {
  const [text, setText] = useState(value.toFixed(digits));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(value.toFixed(digits)); }, [value, digits, editing]);
  const commit = () => {
    setEditing(false);
    const v = Number(text);
    if (Number.isFinite(v)) {
      const clamped = min !== undefined ? Math.max(min, v) : v;
      setText(clamped.toFixed(digits));
      onCommit(clamped);
    } else setText(value.toFixed(digits));
  };
  return (
    <label className={`modify-field axis-${axis.toLowerCase()}`}>
      <span>{axis}</span>
      <input
        type="number"
        step={step}
        min={min}
        value={text}
        disabled={disabled}
        onFocus={() => setEditing(true)}
        onChange={e => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') { setEditing(false); setText(value.toFixed(digits)); (e.target as HTMLInputElement).blur(); }
          e.stopPropagation();
        }}
      />
    </label>
  );
};

export const ModifyToolbar: React.FC<ModifyToolbarProps> = ({
  state,
  nav,
  onNavChange,
  onModeChange,
  onPositionChange,
  onRotationChange,
  onScaleChange,
  onDuplicate,
  onDelete,
  onUndo,
  onRedo,
  onClearAll,
  canSaveIfc = false,
  ifcCacheState,
  savingIfc = false,
  onSaveIfc,
  onClose,
}) => {
  const mode = state?.mode ?? 'translate';
  const count = state?.selectedCount ?? 0;
  const disabled = count === 0;
  const canUndo = !!state?.canUndo;
  const canRedo = !!state?.canRedo;
  const hasEdits = !!state?.hasEdits;
  const ifcReady = ifcCacheState?.status === 'ready';
  const canSave = canSaveIfc && ifcReady && !!state?.hasEdits && !savingIfc;
  const pct = Math.round((ifcCacheState?.progress ?? 0) * 100);

  const values = mode === 'translate' ? state?.position : mode === 'rotate' ? state?.rotation : state?.scale;
  const v = values ?? (mode === 'scale' ? [1, 1, 1] : [0, 0, 0]);
  const unit = mode === 'translate' ? 'm' : mode === 'rotate' ? '°' : '×';
  const step = mode === 'translate' ? 0.1 : mode === 'rotate' ? 5 : 0.1;
  const digits = mode === 'rotate' ? 1 : 3;

  const commit = (idx: number, val: number) => {
    const next: [number, number, number] = [v[0], v[1], v[2]];
    next[idx] = val;
    if (mode === 'translate') onPositionChange(...next);
    else if (mode === 'rotate') onRotationChange(...next);
    else onScaleChange(...next);
  };

  return (
    <div className="autodesk-bottom-bar-wrapper">
      {/* Thanh thông số toạ độ / góc xoay / tỉ lệ (chỉ hiện khi đang ở Move/Rotate/Scale và có đối tượng được chọn) */}
      {nav === null && count > 0 && (
        <div className="section-sub-toolbar modify-sub-toolbar">
          <div className={`modify-fields${disabled ? ' disabled' : ''}`}>
            {AXES.map((axis, i) => (
              <NumField key={`${mode}-${axis}`} axis={axis} value={v[i]} step={step} digits={digits} min={mode === 'scale' ? 0.001 : undefined} disabled={disabled} onCommit={val => commit(i, val)} />
            ))}
            <span className="modify-unit">{unit}</span>
          </div>

          <span className="modify-count">{count} đối tượng</span>
        </div>
      )}

      {/* Thanh dock chính của chế độ Modify (giống MarkupToolbar) */}
      <div className="dock-groups-row">
        <div className="autodesk-main-toolbar dock-group">
          <button
            type="button"
            className={`tool-cmd-btn ${nav === 'pan' ? 'active' : ''}`}
            onClick={() => onNavChange('pan')}
            title="Trượt tịnh tiến khung nhìn (Pan)"
          >
            <PanIcon size={20} />
            <span className="cmd-label">Pan</span>
          </button>

          <button
            type="button"
            className={`tool-cmd-btn ${nav === 'orbit' ? 'active' : ''}`}
            onClick={() => onNavChange('orbit')}
            title="Xoay mô hình (Orbit)"
          >
            <OrbitIcon size={20} />
            <span className="cmd-label">Orbit</span>
          </button>

          <button
            type="button"
            className={`tool-cmd-btn ${nav === 'zoom' ? 'active' : ''}`}
            onClick={() => onNavChange('zoom')}
            title="Phóng to / Thu nhỏ (Zoom)"
          >
            <ZoomIcon size={20} />
            <span className="cmd-label">Zoom</span>
          </button>
        </div>

        <div className="autodesk-main-toolbar dock-group">
          <button
            type="button"
            className={`tool-cmd-btn ${nav === null && mode === 'translate' ? 'active' : ''}`}
            onClick={() => { onNavChange(null); onModeChange('translate'); }}
            title="Di chuyển đối tượng (Move)"
          >
            <MoveIcon size={20} />
            <span className="cmd-label">Move</span>
          </button>

          <button
            type="button"
            className={`tool-cmd-btn ${nav === null && mode === 'rotate' ? 'active' : ''}`}
            onClick={() => { onNavChange(null); onModeChange('rotate'); }}
            title="Xoay đối tượng (Rotate)"
          >
            <RotateIcon size={20} />
            <span className="cmd-label">Rotate</span>
          </button>

          <button
            type="button"
            className={`tool-cmd-btn ${nav === null && mode === 'scale' ? 'active' : ''}`}
            onClick={() => { onNavChange(null); onModeChange('scale'); }}
            title="Phóng to / thu nhỏ đối tượng (Scale)"
          >
            <ScaleIcon size={20} />
            <span className="cmd-label">Scale</span>
          </button>
        </div>

        <div className="autodesk-main-toolbar dock-group">
          <button
            type="button"
            className="tool-cmd-btn"
            disabled={disabled}
            onClick={onDuplicate}
            style={{ opacity: disabled ? 0.4 : 1 }}
            title="Nhân bản đối tượng đang chọn (Ctrl+D)"
          >
            <DuplicateIcon size={20} />
            <span className="cmd-label">Duplicate</span>
          </button>

          <button
            type="button"
            className="tool-cmd-btn"
            disabled={disabled}
            onClick={onDelete}
            style={{ opacity: disabled ? 0.4 : 1 }}
            title="Xoá đối tượng đang chọn (Delete)"
          >
            <TrashIcon size={20} />
            <span className="cmd-label">Delete</span>
          </button>
        </div>

        <div className="autodesk-main-toolbar dock-group">
          <button
            type="button"
            className="tool-cmd-btn"
            disabled={!canUndo}
            onClick={onUndo}
            style={{ opacity: canUndo ? 1 : 0.4 }}
            title="Hoàn tác (Ctrl+Z)"
          >
            <UndoIcon size={20} />
            <span className="cmd-label">Undo</span>
          </button>

          <button
            type="button"
            className="tool-cmd-btn"
            disabled={!canRedo}
            onClick={onRedo}
            style={{ opacity: canRedo ? 1 : 0.4 }}
            title="Làm lại (Ctrl+Shift+Z)"
          >
            <RedoIcon size={20} />
            <span className="cmd-label">Redo</span>
          </button>

          <button
            type="button"
            className="tool-cmd-btn"
            disabled={!hasEdits}
            onClick={onClearAll}
            style={{ opacity: hasEdits ? 1 : 0.4 }}
            title="Xoá toàn bộ chỉnh sửa về mô hình gốc"
          >
            <MarkupClearIcon size={20} />
            <span className="cmd-label">Clear</span>
          </button>
        </div>

        <div className="autodesk-main-toolbar dock-group">
          {canSaveIfc && (
            <button
              type="button"
              className="tool-cmd-btn"
              disabled={!canSave}
              onClick={onSaveIfc}
              style={{ opacity: canSave ? 1 : 0.4 }}
              title={
                savingIfc ? 'Đang xuất file IFC…'
                  : ifcCacheState?.status === 'downloading' ? `Đang tải file .ifc gốc (${pct}%)…`
                  : ifcCacheState?.status === 'error' ? (ifcCacheState.error || 'Không tải được file .ifc gốc')
                  : 'Lưu / tải về file .ifc đã chỉnh sửa'
              }
            >
              {ifcCacheState?.status === 'downloading'
                ? <DownloadIcon size={20} className="modify-downloading-icon" />
                : <SaveIcon size={20} />}
              <span className="cmd-label">
                {savingIfc ? 'Saving…'
                  : ifcCacheState?.status === 'downloading' ? (pct > 0 ? `${pct}%` : 'Loading…')
                  : ifcCacheState?.status === 'error' ? 'IFC Error'
                  : 'Save IFC'}
              </span>
            </button>
          )}

          <button
            type="button"
            className="tool-cmd-btn"
            onClick={onClose}
            title="Thoát chế độ Modify (Esc)"
          >
            <CloseIcon size={20} />
            <span className="cmd-label">Close</span>
          </button>
        </div>
      </div>
    </div>
  );
};
