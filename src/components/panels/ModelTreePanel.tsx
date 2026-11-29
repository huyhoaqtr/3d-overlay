import React, { useState, useMemo } from 'react';
import type { MeshData } from '../../vsfx';
import type { LayerView } from './OverlayPanel';
import { SearchIcon, TreeIcon, BoxIcon } from '../ui/Icons';

interface ModelTreePanelProps {
  layers: LayerView[];
  activeLayerKey: number | null;
  onSelectLayer: (key: number) => void;
  meshDataMap: Map<number, MeshData>;
  selectedEntityId: number | null;
  onSelectEntity: (layerKey: number, entityId: number) => void;
}

export const ModelTreePanel: React.FC<ModelTreePanelProps> = ({
  layers,
  activeLayerKey,
  onSelectLayer,
  meshDataMap,
  selectedEntityId,
  onSelectEntity,
}) => {
  const [search, setSearch] = useState('');

  // Layer đang xem cây
  const currentLayer = layers.find(l => l.key === activeLayerKey) ?? layers[0];
  const meshData = currentLayer ? meshDataMap.get(currentLayer.key) : null;

  // Lấy danh sách entity
  const entities = useMemo(() => {
    if (!meshData) return [];
    const names = meshData.entities;
    const handles = meshData.handles;
    const list: { id: number; name: string; handle: string }[] = [];
    const len = Math.min(names.length, handles.length);
    for (let i = 0; i < len; i++) {
      list.push({
        id: i,
        name: names[i] || `Đối tượng #${i}`,
        handle: handles[i] || `#${i}`,
      });
    }
    return list;
  }, [meshData]);

  const filtered = useMemo(() => {
    if (!search.trim()) return entities;
    const q = search.toLowerCase().trim();
    return entities.filter(
      e => e.name.toLowerCase().includes(q) || e.handle.toLowerCase().includes(q)
    );
  }, [entities, search]);

  return (
    <div className="panel-content">
      {layers.length > 1 && (
        <div className="panel-section">
          <label className="control-label">Chọn mô hình để duyệt cấu trúc:</label>
          <select
            className="panel-select"
            value={currentLayer?.key ?? ''}
            onChange={e => onSelectLayer(Number(e.target.value))}
          >
            {layers.map(l => (
              <option key={l.key} value={l.key}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="panel-section full-height">
        <div className="section-title">
          <TreeIcon size={15} />
          <span>
            CẤU TRÚC PHẦN TỬ ({filtered.length} / {entities.length})
          </span>
        </div>

        <div className="search-box-wrapper">
          <SearchIcon size={15} className="search-icon" />
          <input
            type="text"
            className="panel-search-input"
            placeholder="Tìm theo tên, ID, handle..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button className="clear-search-btn" onClick={() => setSearch('')}>
              ✕
            </button>
          )}
        </div>

        <div className="entity-tree-list">
          {filtered.length === 0 ? (
            <div className="empty-tree-notice">
              {search ? 'Không tìm thấy đối tượng phù hợp' : 'Mô hình chưa có cấu trúc phần tử'}
            </div>
          ) : (
            filtered.slice(0, 500).map(entity => {
              const isSelected = selectedEntityId === entity.id;
              return (
                <div
                  key={entity.id}
                  className={`tree-node-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => currentLayer && onSelectEntity(currentLayer.key, entity.id)}
                  title={`Handle: ${entity.handle}`}
                >
                  <BoxIcon size={14} className="node-icon" />
                  <span className="node-name">{entity.name}</span>
                  <span className="node-handle">{entity.handle}</span>
                </div>
              );
            })
          )}
          {filtered.length > 500 && (
            <div className="tree-more-notice">
              ... và {(filtered.length - 500).toLocaleString()} đối tượng khác. Hãy nhập từ khóa tìm kiếm để thu hẹp.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
