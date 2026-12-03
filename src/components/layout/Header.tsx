import React from 'react';
import {
  AppBrandLogo,
  ViewsIcon,
  EyeIcon,
  LayersIcon,
  ModelBrowserIcon,
  PropertiesIcon,
  SettingsIcon,
  HelpIcon,
  SunIcon,
  MoonIcon,
  CompareIcon,
} from '../ui/Icons';
import type { ActiveTab } from '../../types/ui';

const NEED_MODEL_HINT = 'Cần mở một mô hình trước';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  /** Màn lớn: panel Models & Views luôn hiện nên ẩn tab Views */
  hideViewsTab?: boolean;
  /** Đã có mô hình (đang tải hoặc đã mở). Chưa có thì khoá các chức năng cần mô hình */
  hasModel?: boolean;
  compareMode?: boolean;
  onToggleCompare?: () => void;
  light: boolean;
  onToggleLight: () => void;
  onOpenHelp: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  hideViewsTab = false,
  hasModel = true,
  activeTab,
  onSelectTab,
  compareMode = false,
  onToggleCompare,
  light,
  onToggleLight,
  onOpenHelp,
}) => {
  const TabBtn = ({ tab, title, icon, label, needsModel = false }: {
    tab: NonNullable<ActiveTab>; title: string; icon: React.ReactNode; label: string; needsModel?: boolean;
  }) => {
    const locked = needsModel && !hasModel;
    return (
      <button
        className={`nav-tab-btn ${activeTab === tab ? 'active' : ''}`}
        onClick={() => onSelectTab(activeTab === tab ? null : tab)}
        disabled={locked}
        title={locked ? NEED_MODEL_HINT : title}
      >
        {icon}
        <span className="nav-tab-text">{label}</span>
      </button>
    );
  };

  return (
    <header className="autodesk-header">
      {/* Left: Brand Logo & Primary Tabs */}
      <div className="header-left">
        <div className="autodesk-brand" title="VSFX 3D Viewer">
          <AppBrandLogo size={20} className="brand-logo" />
          <span className="brand-text">
            VSFX <span className="brand-sub">3D Viewer</span>
          </span>
        </div>

        <nav className="header-nav-tabs">
          {!hideViewsTab && (
            <TabBtn tab="views" title="Xem danh sách mô hình (Models & Views)" icon={<ViewsIcon size={15} />} label="Views" />
          )}

          {/* Nhóm 1: xem / phân tích mô hình đang mở */}
          <TabBtn tab="modelBrowser" needsModel title="Cây cấu trúc mô hình" icon={<ModelBrowserIcon size={15} />} label="Model browser" />
          <TabBtn tab="properties" needsModel title="Bảng thuộc tính đối tượng" icon={<PropertiesIcon size={15} />} label="Properties" />
          <TabBtn tab="viewpoints" needsModel title="Danh sách viewpoint của mô hình" icon={<EyeIcon size={15} />} label="Viewpoints" />

          <span className="nav-tab-sep" aria-hidden="true" />

          {/* Nhóm 2: làm việc với nhiều mô hình */}
          <TabBtn tab="overlay" needsModel title="Chồng ghép và quản lý nhiều mô hình (Overlay)" icon={<LayersIcon size={15} />} label="Overlay" />
          {onToggleCompare && (
            <button
              className={`nav-tab-btn ${compareMode ? 'active' : ''}`}
              onClick={onToggleCompare}
              disabled={!hasModel && !compareMode}
              title={!hasModel && !compareMode ? NEED_MODEL_HINT : 'So sánh 2 mô hình song song (Compare)'}
            >
              <CompareIcon size={15} />
              <span className="nav-tab-text">Compare</span>
            </button>
          )}

          <span className="nav-tab-sep" aria-hidden="true" />

          {/* Nhóm 3: cài đặt chung, luôn dùng được */}
          <TabBtn tab="settings" title="Cài đặt hiển thị" icon={<SettingsIcon size={15} />} label="Settings" />
        </nav>
      </div>

      {/* Right: Actions, Help & Profile */}
      <div className="header-right">
        <button className="header-action-btn" onClick={onOpenHelp} title="Trợ giúp & Phím tắt">
          <HelpIcon size={15} />
          <span className="action-text">Help</span>
        </button>

        <button
          className="header-icon-circle-btn"
          onClick={onToggleLight}
          title={light ? 'Chuyển sang nền tối' : 'Chuyển sang nền sáng'}
        >
          {light ? <MoonIcon size={15} /> : <SunIcon size={15} />}
        </button>

        <div className="user-avatar" title="Huy Hoàng (User)">
          <span>H</span>
        </div>
      </div>
    </header>
  );
};
