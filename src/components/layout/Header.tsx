import React from 'react';
import {
  AppBrandLogo,
  ViewsIcon,
  ModelBrowserIcon,
  PropertiesIcon,
  SettingsIcon,
  CommentsIcon,
  PrintIcon,
  ScreenshotIcon,
  ShareIcon,
  HelpIcon,
  AppsIcon,
  SunIcon,
  MoonIcon,
} from '../ui/Icons';
import type { ActiveTab } from '../../types/ui';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  light: boolean;
  onToggleLight: () => void;
  onOpenHelp: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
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
          <button className="header-action-btn hide-tablet hide-mobile" title="Ghi chú & Bình luận">
            <CommentsIcon size={15} />
            <span className="action-text">Comments</span>
          </button>

            <button className="header-action-btn hide-tablet hide-mobile" title="In bản vẽ hoặc khung nhìn">
              <PrintIcon size={15} />
              <span className="action-text">Print</span>
            </button>

              <button className="header-action-btn hide-mobile" title="Chụp ảnh màn hình 3D">
                <ScreenshotIcon size={15} />
                <span className="action-text">Screenshot</span>
              </button>

                <button className="header-action-btn hide-tablet hide-mobile" title="Chia sẻ dự án">
                  <ShareIcon size={15} />
                  <span className="action-text">Share</span>
                </button>

                <div className="header-divider hide-mobile" />

                <button className="header-action-btn" onClick={onOpenHelp} title="Trợ giúp & Phím tắt">
                  <HelpIcon size={15} />
                  <span className="action-text">Help</span>
                </button>

                  <button className="header-action-btn hide-tablet hide-mobile" title="Ứng dụng mở rộng">
                    <AppsIcon size={15} />
                    <span className="action-text">Apps</span>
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
