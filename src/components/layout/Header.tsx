import React from 'react';
import {
  AppBrandLogo,
  ViewsIcon,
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

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  compareMode?: boolean;
  onToggleCompare?: () => void;
  light: boolean;
  onToggleLight: () => void;
  onOpenHelp: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  compareMode = false,
  onToggleCompare,
  light,
  onToggleLight,
  onOpenHelp,
}) => {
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
          <button
            className={`nav-tab-btn ${activeTab === 'views' ? 'active' : ''}`}
            onClick={() => onSelectTab(activeTab === 'views' ? null : 'views')}
            title="Xem danh sách mô hình (Models & Views)"
          >
            <ViewsIcon size={15} />
            <span className="nav-tab-text">Views</span>
          </button>

          {onToggleCompare && (
            <button
              className={`nav-tab-btn ${compareMode ? 'active' : ''}`}
              onClick={onToggleCompare}
              title="So sánh 2 mô hình song song (Compare)"
            >
              <CompareIcon size={15} />
              <span className="nav-tab-text">Compare</span>
            </button>
          )}

          <button
            className={`nav-tab-btn ${activeTab === 'overlay' ? 'active' : ''}`}
            onClick={() => onSelectTab(activeTab === 'overlay' ? null : 'overlay')}
            title="Chồng ghép và quản lý nhiều mô hình (Overlay)"
          >
            <LayersIcon size={15} />
            <span className="nav-tab-text">Overlay</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'modelBrowser' ? 'active' : ''}`}
            onClick={() => onSelectTab(activeTab === 'modelBrowser' ? null : 'modelBrowser')}
            title="Cây cấu trúc mô hình"
          >
            <ModelBrowserIcon size={15} />
            <span className="nav-tab-text">Model browser</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'properties' ? 'active' : ''}`}
            onClick={() => onSelectTab(activeTab === 'properties' ? null : 'properties')}
            title="Bảng thuộc tính đối tượng"
          >
            <PropertiesIcon size={15} />
            <span className="nav-tab-text">Properties</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => onSelectTab(activeTab === 'settings' ? null : 'settings')}
            title="Cài đặt hiển thị"
          >
            <SettingsIcon size={15} />
            <span className="nav-tab-text">Settings</span>
          </button>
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
