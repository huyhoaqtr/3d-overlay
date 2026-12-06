import React, { useState } from 'react';
import {
  HomeIcon,
  FitIcon,
  ZoomSelectionIcon,
  PanIcon,
  ZoomIcon,
  OrbitIcon,
  PersonWalkIcon,
  MeasureIcon,
  SectionIcon,
  ExplodeIcon,
  MarkupIcon,
  MoreDotsIcon,
  SaveViewIcon,
  OrientationCubeIcon,
  ModifyIcon,
} from '../ui/Icons';
import { useIsMobile } from '../../hooks/useIsMobile';
import type { NavCommand, SectionType, ViewOrientation } from '../../types/ui';
import type { MeasurePrecision, MeasureState, MeasureUnit } from 'vsfx-viewer';

interface BottomToolbarProps {
  navCommand: NavCommand;
  firstPerson: boolean;
  onToggleFirstPerson: () => void;
  onExitFirstPerson: () => void;
  onSelectCommand: (cmd: NavCommand) => void;
  onHome: () => void;
  onFit: () => void;
  /** zoom tới đối tượng đang chọn (giữ hướng nhìn) */
  onZoomSelection: () => void;
  /** đang có đối tượng được chọn (bật nút Zoom to selection) */
  hasSelection?: boolean;
  sectionType: SectionType;
  onSelectSectionType: (st: SectionType) => void;
  /** mức bung 0..1 (Explode) */
  explode: number;
  onExplodeChange: (v: number) => void;
  /** đang xem bản vẽ 2D (sheet/plan): ẩn các công cụ 3D */
  is2D?: boolean;
  measureUnit?: MeasureUnit;
  onMeasureUnitChange?: (unit: MeasureUnit) => void;
  measurePrecision?: MeasurePrecision;
  onMeasurePrecisionChange?: (p: MeasurePrecision) => void;
  measureState?: MeasureState;
  onFinishMeasure?: () => void;
  onDeleteSelectedMeasure?: () => void;
  onClearAllMeasures?: () => void;
  onSaveViewpoint?: () => void;
  onSelectOrientation?: (dir: ViewOrientation) => void;
}

export const BottomToolbar: React.FC<BottomToolbarProps> = ({
  navCommand,
  firstPerson,
  onToggleFirstPerson,
  onExitFirstPerson,
  onSelectCommand,
  onHome,
  onFit,
  onZoomSelection,
  hasSelection = false,
  sectionType,
  onSelectSectionType,
  explode,
  onExplodeChange,
  is2D = false,
  measureUnit = 'm',
  onMeasureUnitChange,
  measurePrecision = 'Auto',
  onMeasurePrecisionChange,
  measureState,
  onFinishMeasure,
  onDeleteSelectedMeasure,
  onClearAllMeasures,
  onSaveViewpoint,
  onSelectOrientation,
}) => {
  const isMobile = useIsMobile(768);
  const [moreOpen, setMoreOpen] = useState(false);
  const isSecondaryActive =
    firstPerson ||
    navCommand === 'zoom' ||
    navCommand === 'measure' ||
    navCommand === 'section' ||
    navCommand === 'explode' ||
    navCommand === 'view' ||
    navCommand === 'modify';

  return (
    <div className="autodesk-bottom-bar-wrapper">
      {/* Sub-bar for Measure tool when active */}
      {navCommand === 'measure' && (
        <div className="section-sub-toolbar">
          <label className="sub-tool-btn" style={{ cursor: 'default', gap: 6 }}>
            <span>Đơn vị:</span>
            <select
              value={measureUnit}
              onChange={e => onMeasureUnitChange?.(e.target.value as MeasureUnit)}
              style={{
                background: 'transparent',
                color: 'inherit',
                border: '1px solid var(--border-color)',
                borderRadius: 4,
                padding: '2px 4px',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <option value="m">m</option>
              <option value="cm">cm</option>
              <option value="mm">mm</option>
              <option value="ft">ft</option>
              <option value="in">in</option>
            </select>
          </label>

          <label className="sub-tool-btn" style={{ cursor: 'default', gap: 6 }}>
            <span>Làm tròn:</span>
            <select
              value={String(measurePrecision)}
              onChange={e => {
                const v = e.target.value;
                onMeasurePrecisionChange?.(v === 'Auto' ? 'Auto' : (Number(v) as MeasurePrecision));
              }}
              style={{
                background: 'transparent',
                color: 'inherit',
                border: '1px solid var(--border-color)',
                borderRadius: 4,
                padding: '2px 4px',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <option value="Auto">Auto</option>
              <option value="0">0</option>
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
            </select>
          </label>

          <div className="sub-divider" />

          <button
            className="sub-tool-btn"
            disabled={(measureState?.activePointCount ?? 0) < 2}
            onClick={onFinishMeasure}
            title="Hoàn thành đường đo hiện tại (Enter / Double-click)"
            style={{ opacity: (measureState?.activePointCount ?? 0) >= 2 ? 1 : 0.45 }}
          >
            <span>Xong (Enter)</span>
          </button>

          <button
            className="sub-tool-btn"
            disabled={!measureState?.hasSelection}
            onClick={onDeleteSelectedMeasure}
            title="Xóa đường đo đang chọn (Delete)"
            style={{ opacity: measureState?.hasSelection ? 1 : 0.45 }}
          >
            <span>Xóa chọn</span>
          </button>

          <button
            className="sub-clear-btn"
            disabled={!measureState?.measureCount && !measureState?.activePointCount}
            onClick={onClearAllMeasures}
            title="Xóa toàn bộ đường đo"
            style={{
              opacity: measureState?.measureCount || measureState?.activePointCount ? 1 : 0.45,
            }}
          >
            CLEAR
          </button>
        </div>
      )}

      {/* Sub-bar for Section tool when active */}
      {navCommand === 'section' && (
        <div className="section-sub-toolbar">
          <button
            className={`sub-tool-btn ${sectionType === 'x' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'x' ? null : 'x')}
            title="Cắt mặt phẳng trục X"
          >
            <SectionIcon size={15} />
            <span>X Plane</span>
          </button>

          <button
            className={`sub-tool-btn ${sectionType === 'y' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'y' ? null : 'y')}
            title="Cắt mặt phẳng trục Y"
          >
            <SectionIcon size={15} />
            <span>Y Plane</span>
          </button>

          <button
            className={`sub-tool-btn ${sectionType === 'z' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'z' ? null : 'z')}
            title="Cắt mặt phẳng độ cao trục Z"
          >
            <SectionIcon size={15} />
            <span>Z Plane</span>
          </button>

          <div className="sub-divider" />

          <button
            className="sub-clear-btn"
            onClick={() => onSelectSectionType(null)}
            title="Xóa toàn bộ mặt phẳng cắt"
          >
            CLEAR
          </button>
        </div>
      )}

      {/* Sub-bar for Explode tool when active: kéo slider thì mô hình "bung ra" theo mức */}
      {navCommand === 'explode' && (
        <div className="section-sub-toolbar explode-sub-toolbar">
          <input
            type="range"
            className="explode-range"
            min={0}
            max={100}
            step={1}
            value={Math.round(explode * 100)}
            onChange={e => onExplodeChange(Number(e.target.value) / 100)}
            style={{ ['--explode-fill' as string]: `${Math.round(explode * 100)}%` }}
            aria-label="Mức bung mô hình"
            title="Kéo để bung mô hình"
          />
          <span className="explode-value">{Math.round(explode * 100)}</span>
          <div className="sub-divider" />
          <button
            className="sub-clear-btn"
            onClick={() => onExplodeChange(0)}
            title="Thu mô hình về vị trí ban đầu"
          >
            CLEAR
          </button>
        </div>
      )}

      {/* Sub-bar for View Selection (Isometric / Top / Bottom / Left / Right / Front / Back) */}
      {navCommand === 'view' && !is2D && (
        <div className="section-sub-toolbar view-orientation-subbar">
          {([
            ['iso', 'Isometric'],
            ['top', 'Top'],
            ['bottom', 'Bottom'],
            ['left', 'Left'],
            ['right', 'Right'],
            ['front', 'Front'],
            ['back', 'Back'],
          ] as [ViewOrientation, string][]).map(([dir, label]) => (
            <button
              key={dir}
              className="view-orient-btn"
              onClick={() => onSelectOrientation?.(dir)}
              title={`Chuyển góc nhìn ${label}`}
            >
              <OrientationCubeIcon dir={dir} size={22} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Mobile More Popover (secondary 3D tools) */}
      {isMobile && !is2D && moreOpen && (
        <div className="mobile-more-popover">
          <button
            className="tool-cmd-btn"
            disabled={!hasSelection}
            onClick={() => { onZoomSelection(); setMoreOpen(false); }}
          >
            <ZoomSelectionIcon size={20} />
            <span className="cmd-label">Zoom Sel.</span>
          </button>
          <button
            className={`tool-cmd-btn ${navCommand === 'zoom' && !firstPerson ? 'active' : ''}`}
            onClick={() => { onExitFirstPerson(); onSelectCommand('zoom'); setMoreOpen(false); }}
          >
            <ZoomIcon size={20} />
            <span className="cmd-label">Zoom</span>
          </button>
          <button
            className={`tool-cmd-btn ${firstPerson ? 'active' : ''}`}
            onClick={() => { onToggleFirstPerson(); setMoreOpen(false); }}
          >
            <PersonWalkIcon size={20} />
            <span className="cmd-label">1st Person</span>
          </button>
          <button
            className={`tool-cmd-btn ${navCommand === 'measure' ? 'active' : ''}`}
            onClick={() => { onSelectCommand(navCommand === 'measure' ? 'orbit' : 'measure'); setMoreOpen(false); }}
          >
            <MeasureIcon size={20} />
            <span className="cmd-label">Measure</span>
          </button>
          <button
            className={`tool-cmd-btn ${navCommand === 'section' ? 'active' : ''}`}
            onClick={() => { onSelectCommand(navCommand === 'section' ? 'orbit' : 'section'); setMoreOpen(false); }}
          >
            <SectionIcon size={20} />
            <span className="cmd-label">Section</span>
          </button>
          <button
            className={`tool-cmd-btn ${navCommand === 'explode' ? 'active' : ''}`}
            onClick={() => { onSelectCommand(navCommand === 'explode' ? 'orbit' : 'explode'); setMoreOpen(false); }}
          >
            <ExplodeIcon size={20} />
            <span className="cmd-label">Explode</span>
          </button>
          <button
            className={`tool-cmd-btn ${navCommand === 'view' ? 'active' : ''}`}
            onClick={() => { onSelectCommand(navCommand === 'view' ? 'orbit' : 'view'); setMoreOpen(false); }}
          >
            <OrientationCubeIcon dir="iso" size={20} />
            <span className="cmd-label">Views</span>
          </button>
          <button
            className={`tool-cmd-btn ${navCommand === 'modify' ? 'active' : ''}`}
            onClick={() => { onExitFirstPerson(); onSelectCommand('modify'); setMoreOpen(false); }}
          >
            <ModifyIcon size={20} />
            <span className="cmd-label">Modify</span>
          </button>
          {onSaveViewpoint && (
            <button
              className="tool-cmd-btn"
              onClick={() => { onSaveViewpoint(); setMoreOpen(false); }}
            >
              <SaveViewIcon size={20} />
              <span className="cmd-label">Save View</span>
            </button>
          )}
        </div>
      )}

      {/* Main Autodesk Bottom Bar */}
      {isMobile && !is2D ? (
        <div className="dock-groups-row">
          <div className="autodesk-main-toolbar dock-group">
            <button className="tool-cmd-btn" onClick={() => { setMoreOpen(false); onHome(); }} title="Home">
              <HomeIcon size={20} />
              <span className="cmd-label">Home</span>
            </button>
            <button className="tool-cmd-btn" onClick={() => { setMoreOpen(false); onFit(); }} title="Fit view">
              <FitIcon size={20} />
              <span className="cmd-label">Fit view</span>
            </button>
            <button
              className={`tool-cmd-btn ${navCommand === 'pan' && !firstPerson ? 'active' : ''}`}
              onClick={() => { setMoreOpen(false); onExitFirstPerson(); onSelectCommand('pan'); }}
              title="Pan"
            >
              <PanIcon size={20} />
              <span className="cmd-label">Pan</span>
            </button>
            <button
              className={`tool-cmd-btn ${navCommand === 'orbit' && !firstPerson ? 'active' : ''}`}
              onClick={() => { setMoreOpen(false); onExitFirstPerson(); onSelectCommand('orbit'); }}
              title="Orbit"
            >
              <OrbitIcon size={20} />
              <span className="cmd-label">Orbit</span>
            </button>
            <button
              className={`tool-cmd-btn ${navCommand === 'markup' ? 'active' : ''}`}
              onClick={() => { setMoreOpen(false); onSelectCommand(navCommand === 'markup' ? 'orbit' : 'markup'); }}
              title="Markup"
            >
              <MarkupIcon size={20} />
              <span className="cmd-label">Markup</span>
            </button>
            <button
              className={`tool-cmd-btn ${moreOpen || isSecondaryActive ? 'active' : ''}`}
              onClick={() => setMoreOpen(o => !o)}
              title="Thêm công cụ"
            >
              <MoreDotsIcon size={20} />
              <span className="cmd-label">More</span>
            </button>
          </div>
        </div>
      ) : (
      <div className="dock-groups-row">
        {/* Nhóm 1: Điều hướng */}
        <div className="autodesk-main-toolbar dock-group">
          <button
            className="tool-cmd-btn"
            onClick={onHome}
            title="Về góc nhìn mặc định: iso, vừa khung toàn bộ mô hình (Home)"
          >
            <HomeIcon size={20} />
            <span className="cmd-label">Home</span>
          </button>

          <button
            className="tool-cmd-btn"
            onClick={onFit}
            title="Căn vừa khung toàn bộ mô hình, giữ hướng nhìn (Fit view — phím F)"
          >
            <FitIcon size={20} />
            <span className="cmd-label">Fit view</span>
          </button>

          <button
            className="tool-cmd-btn"
            onClick={onZoomSelection}
            disabled={!hasSelection}
            title={hasSelection
              ? 'Zoom tới đối tượng đang chọn, giữ hướng nhìn (Zoom to selection — phím Z)'
              : 'Zoom to selection: chọn một đối tượng trước'}
          >
            <ZoomSelectionIcon size={20} />
            <span className="cmd-label">Zoom Sel.</span>
          </button>

          <button
            className={`tool-cmd-btn ${navCommand === 'pan' && !firstPerson ? 'active' : ''}`}
            onClick={() => { onExitFirstPerson(); onSelectCommand('pan'); }}
            title="Trượt tịnh tiến khung nhìn (Pan - Chuột trái kéo)"
          >
            <PanIcon size={20} />
            <span className="cmd-label">Pan</span>
          </button>

          <button
            className={`tool-cmd-btn ${navCommand === 'zoom' && !firstPerson ? 'active' : ''}`}
            onClick={() => { onExitFirstPerson(); onSelectCommand('zoom'); }}
            title="Phóng to / Thu nhỏ (Zoom)"
          >
            <ZoomIcon size={20} />
            <span className="cmd-label">Zoom</span>
          </button>

          {!is2D && (
            <>
              <button
                className={`tool-cmd-btn ${navCommand === 'orbit' && !firstPerson ? 'active' : ''}`}
                onClick={() => { onExitFirstPerson(); onSelectCommand('orbit'); }}
                title="Xoay mô hình (Orbit - Chuột trái kéo)"
              >
                <OrbitIcon size={20} />
                <span className="cmd-label">Orbit</span>
              </button>

              <button
                className={`tool-cmd-btn ${firstPerson ? 'active' : ''}`}
                onClick={onToggleFirstPerson}
                title="Góc nhìn thứ nhất (1st Person)"
              >
                <PersonWalkIcon size={20} />
                <span className="cmd-label">1st Person</span>
              </button>
            </>
          )}
        </div>

        {/* Nhóm 2: Công cụ phân tích 3D */}
        {!is2D && (
          <div className="autodesk-main-toolbar dock-group">
            <button
              className={`tool-cmd-btn ${navCommand === 'measure' ? 'active' : ''}`}
              onClick={() => onSelectCommand(navCommand === 'measure' ? 'orbit' : 'measure')}
              title="Thước đo khoảng cách (Measure)"
            >
              <MeasureIcon size={20} />
              <span className="cmd-label">Measure</span>
            </button>

            <button
              className={`tool-cmd-btn ${navCommand === 'section' ? 'active' : ''}`}
              onClick={() => onSelectCommand(navCommand === 'section' ? 'orbit' : 'section')}
              title="Mặt phẳng cắt mô hình (Section Plane)"
            >
              <SectionIcon size={20} />
              <span className="cmd-label">Section</span>
            </button>

            <button
              className={`tool-cmd-btn ${navCommand === 'explode' ? 'active' : ''}`}
              onClick={() => onSelectCommand(navCommand === 'explode' ? 'orbit' : 'explode')}
              title="Bung tách cấu kiện (Explode)"
            >
              <ExplodeIcon size={20} />
              <span className="cmd-label">Explode</span>
            </button>

            <button
              className={`tool-cmd-btn ${navCommand === 'view' ? 'active' : ''}`}
              onClick={() => onSelectCommand(navCommand === 'view' ? 'orbit' : 'view')}
              title="Chọn nhanh góc nhìn chuẩn (Isometric, Top, Bottom, Left, Right, Front, Back)"
            >
              <OrientationCubeIcon dir="iso" size={20} />
              <span className="cmd-label">Views</span>
            </button>

            <button
              className={`tool-cmd-btn ${navCommand === 'modify' ? 'active' : ''}`}
              onClick={() => { onExitFirstPerson(); onSelectCommand(navCommand === 'modify' ? 'orbit' : 'modify'); }}
              title="Chỉnh sửa đối tượng: di chuyển, xoay, tỉ lệ, nhân bản, xoá (Modify)"
            >
              <ModifyIcon size={20} />
              <span className="cmd-label">Modify</span>
            </button>
          </div>
        )}

        {/* Nhóm 3: Ghi chú & Lưu góc nhìn */}
        <div className="autodesk-main-toolbar dock-group">
          <button
            className={`tool-cmd-btn ${navCommand === 'markup' ? 'active' : ''}`}
            onClick={() => onSelectCommand(navCommand === 'markup' ? 'orbit' : 'markup')}
            title="Vẽ ghi chú & Đánh dấu (Markup)"
          >
            <MarkupIcon size={20} />
            <span className="cmd-label">Markup</span>
          </button>

          {onSaveViewpoint && (
            <button
              className="tool-cmd-btn"
              onClick={onSaveViewpoint}
              title="Lưu góc nhìn hiện tại (camera, mặt cắt, ẩn/hiện, tô màu, thước đo, bung tách)"
            >
              <SaveViewIcon size={20} />
              <span className="cmd-label">Save View</span>
            </button>
          )}
        </div>
      </div>
      )}
    </div>
  );
};
