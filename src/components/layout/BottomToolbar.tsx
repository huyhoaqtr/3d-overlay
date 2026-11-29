import React from 'react';
import {
  HomeIcon,
  FitIcon,
  PanIcon,
  ZoomIcon,
  OrbitIcon,
  PersonWalkIcon,
  MeasureIcon,
  SectionIcon,
  ExplodeIcon,
  MarkupIcon,
} from '../ui/Icons';
import type { NavCommand, SectionType } from '../../types/ui';

interface BottomToolbarProps {
  navCommand: NavCommand;
  onSelectCommand: (cmd: NavCommand) => void;
  onHome: () => void;
  onFit: () => void;
  sectionType: SectionType;
  onSelectSectionType: (st: SectionType) => void;
}

export const BottomToolbar: React.FC<BottomToolbarProps> = ({
  navCommand,
  onSelectCommand,
  onHome,
  onFit,
  sectionType,
  onSelectSectionType,
}) => {
  return (
    <div className="autodesk-bottom-bar-wrapper">
      {/* Sub-bar for Section tool when active */}
      {navCommand === 'section' && (
        <div className="section-sub-toolbar">
          <button
            className={`sub-tool-btn ${sectionType === 'x' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'x' ? null : 'x')}
            title="Cắt mặt phẳng trục X"
          >
            <span className="sub-icon">✂</span>
            <span>X Plane</span>
          </button>

          <button
            className={`sub-tool-btn ${sectionType === 'y' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'y' ? null : 'y')}
            title="Cắt mặt phẳng trục Y"
          >
            <span className="sub-icon">✂</span>
            <span>Y Plane</span>
          </button>

          <button
            className={`sub-tool-btn ${sectionType === 'z' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'z' ? null : 'z')}
            title="Cắt mặt phẳng độ cao trục Z"
          >
            <span className="sub-icon">✂</span>
            <span>Z Plane</span>
          </button>

          <button
            className={`sub-tool-btn ${sectionType === 'box' ? 'active' : ''}`}
            onClick={() => onSelectSectionType(sectionType === 'box' ? null : 'box')}
            title="Hộp cắt mặt khối (Box Section)"
          >
            <span className="sub-icon">📦</span>
            <span>Box</span>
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

      {/* Main Autodesk Bottom Bar */}
      <div className="autodesk-main-toolbar">
        <button
          className="tool-cmd-btn"
          onClick={onHome}
          title="Vị trí camera mặc định (Home)"
        >
          <HomeIcon size={20} />
          <span className="cmd-label">Home</span>
        </button>

        <button
          className="tool-cmd-btn"
          onClick={onFit}
          title="Căn vừa toàn bộ mô hình (Fit)"
        >
          <FitIcon size={20} />
          <span className="cmd-label">Fit</span>
        </button>

        <button
          className={`tool-cmd-btn ${navCommand === 'pan' ? 'active' : ''}`}
          onClick={() => onSelectCommand('pan')}
          title="Trượt tịnh tiến khung nhìn (Pan - Chuột trái kéo)"
        >
          <PanIcon size={20} />
          <span className="cmd-label">Pan</span>
        </button>

        <button
          className={`tool-cmd-btn ${navCommand === 'zoom' ? 'active' : ''}`}
          onClick={() => onSelectCommand('zoom')}
          title="Phóng to / Thu nhỏ (Zoom)"
        >
          <ZoomIcon size={20} />
          <span className="cmd-label">Zoom</span>
        </button>

        <button
          className={`tool-cmd-btn ${navCommand === 'orbit' ? 'active' : ''}`}
          onClick={() => onSelectCommand('orbit')}
          title="Xoay mô hình (Orbit - Chuột trái kéo)"
        >
          <OrbitIcon size={20} />
          <span className="cmd-label">Orbit</span>
        </button>

        <button
          className={`tool-cmd-btn ${navCommand === 'firstPerson' ? 'active' : ''}`}
          onClick={() => onSelectCommand(navCommand === 'firstPerson' ? 'orbit' : 'firstPerson')}
          title="Góc nhìn thứ nhất (1st Person)"
        >
          <PersonWalkIcon size={20} />
          <span className="cmd-label">1st Person</span>
        </button>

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
          className={`tool-cmd-btn ${navCommand === 'markup' ? 'active' : ''}`}
          onClick={() => onSelectCommand(navCommand === 'markup' ? 'orbit' : 'markup')}
          title="Vẽ ghi chú & Đánh dấu (Markup)"
        >
          <MarkupIcon size={20} />
          <span className="cmd-label">Markup</span>
        </button>
      </div>
    </div>
  );
};
