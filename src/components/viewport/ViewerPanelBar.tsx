import React from 'react';
import { EyeIcon, ModelBrowserIcon, PropertiesIcon, SheetIcon } from '../ui/Icons';
import type { ActiveTab } from '../../types/ui';

interface ViewerPanelBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  /** Mô hình đang mở là file trên server (có phiên bản / view / sheet) */
  hasServerModel: boolean;
}

type BarTab = 'sheets' | 'modelBrowser' | 'properties' | 'viewpoints';

/** Thanh nổi góc trên-phải khung xem: mở các panel làm việc với mô hình đang xem (panel hiện bên phải) */
export const ViewerPanelBar: React.FC<ViewerPanelBarProps> = ({ activeTab, onSelectTab, hasServerModel }) => {
  const items: { tab: BarTab; title: string; label: string; icon: React.ReactNode; lockedHint?: string }[] = [
    {
      tab: 'sheets', label: 'Views & Sheets', title: 'View 3D, sheet 2D và phiên bản của file', icon: <SheetIcon size={15} />,
      lockedHint: hasServerModel ? undefined : 'Chỉ có với mô hình mở từ server',
    },
    { tab: 'modelBrowser', label: 'Model browser', title: 'Cây cấu trúc mô hình', icon: <ModelBrowserIcon size={15} /> },
    { tab: 'properties', label: 'Properties', title: 'Bảng thuộc tính đối tượng', icon: <PropertiesIcon size={15} /> },
    { tab: 'viewpoints', label: 'Viewpoints', title: 'Danh sách viewpoint của mô hình', icon: <EyeIcon size={15} /> },
  ];

  return (
    <div className="viewer-panel-bar" role="toolbar" aria-label="Panel mô hình">
      {items.map(it => (
        <button
          key={it.tab}
          type="button"
          className={`nav-tab-btn ${activeTab === it.tab ? 'active' : ''}`}
          onClick={() => onSelectTab(activeTab === it.tab ? null : it.tab)}
          disabled={!!it.lockedHint}
          title={it.lockedHint ?? it.title}
          aria-pressed={activeTab === it.tab}
        >
          {it.icon}
          <span className="nav-tab-text">{it.label}</span>
        </button>
      ))}
    </div>
  );
};
