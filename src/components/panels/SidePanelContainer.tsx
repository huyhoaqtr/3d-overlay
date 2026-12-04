import React from 'react';
import type { ActiveTab } from '../../types/ui';
import { CloseIcon, EyeIcon, ViewsIcon, LayersIcon, ModelBrowserIcon, PropertiesIcon, SettingsIcon, SheetIcon } from '../ui/Icons';

interface SidePanelContainerProps {
  activeTab: ActiveTab;
  onClose: () => void;
  children: React.ReactNode;
}

const TAB_CONFIG: Record<NonNullable<ActiveTab>, { title: string; icon: React.ReactNode }> = {
  views: { title: 'Views', icon: <ViewsIcon size={16} /> },
  sheets: { title: 'Views & Sheets', icon: <SheetIcon size={16} /> },
  viewpoints: { title: 'Viewpoints', icon: <EyeIcon size={16} /> },
  overlay: { title: 'Overlay Models', icon: <LayersIcon size={16} /> },
  modelBrowser: { title: 'Model browser', icon: <ModelBrowserIcon size={16} /> },
  properties: { title: 'Properties', icon: <PropertiesIcon size={16} /> },
  settings: { title: 'Settings', icon: <SettingsIcon size={16} /> },
};

export const SidePanelContainer: React.FC<SidePanelContainerProps> = ({
  activeTab,
  onClose,
  children,
}) => {
  if (!activeTab) return null;

  const config = TAB_CONFIG[activeTab];

  return (
    <aside className="autodesk-side-drawer">
      <div className="drawer-top-bar">
        <div className="drawer-heading-wrapper">
          {config.icon}
          <h3 className="drawer-heading">{config.title}</h3>
        </div>
        <div className="drawer-heading-actions">
          <button className="drawer-action-icon" onClick={onClose} title="Đóng panel">
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      <div className="drawer-scroll-area">{children}</div>
    </aside>
  );
};
