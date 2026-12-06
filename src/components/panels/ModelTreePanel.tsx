import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MeshData } from 'vsfx-viewer';
import type { LayerView } from './OverlayPanel';
import { CloseIcon, SearchIcon, TreeIcon, BoxIcon } from '../ui/Icons';

interface ModelTreePanelProps {
  layers: LayerView[];
  activeLayerKey: number | null;
  onSelectLayer: (key: number) => void;
  meshDataMap: Map<number, MeshData>;
  selectedEntityId: number | null;
  onSelectEntity: (layerKey: number, entityId: number) => void;
}

const ROW_H = 30;
const OVERSCAN = 8;

export const ModelTreePanel: React.FC<ModelTreePanelProps> = ({
  layers,
  activeLayerKey,
  onSelectLayer,
  meshDataMap,
  selectedEntityId,
  onSelectEntity,
}) => {
  const [search, setSearch] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(400);
  const listRef = useRef<HTMLDivElement>(null);

  // Layer đang xem cây
  const currentLayer = layers.find(l => l.key === activeLayerKey) ?? layers[0];
  const meshData = currentLayer ? meshDataMap.get(currentLayer.key) : null;

  // Lấy danh sách entity (ẩn các annotation vô chủ như Level #0, Grid #... không có handle thật)
  const entities = useMemo(() => {
    if (!meshData) return [];
    const names = meshData.entities;
    const handles = meshData.handles;
    const unsel = new Set(meshData.unselectable ?? []);
    const len = Math.min(names.length, handles.length);
    const list: { id: number; name: string; handle: string }[] = [];
    for (let i = 0; i < len; i++) {
      const h = handles[i] || `#${i}`;
      if (unsel.has(i) && h.startsWith('#')) continue;
      list.push({
        id: i,
        name: names[i] || `Đối tượng #${i}`,
        handle: h,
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

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const update = () => setViewportH(Math.max(100, el.clientHeight));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [search, currentLayer?.key]);

  const totalH = filtered.length * ROW_H;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const endIdx = Math.min(filtered.length, Math.ceil((scrollTop + viewportH) / ROW_H) + OVERSCAN);
  const visible = filtered.slice(startIdx, endIdx);

  return (
    <div className="panel-content full-height">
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
            CẤU TRÚC PHẦN TỬ ({filtered.length.toLocaleString()} / {entities.length.toLocaleString()})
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
            <button className="clear-search-btn" onClick={() => setSearch('')} aria-label="Xoá tìm kiếm">
              <CloseIcon size={13} />
            </button>
          )}
        </div>

        <div
          ref={listRef}
          className="entity-tree-list"
          onScroll={e => setScrollTop(e.currentTarget.scrollTop)}
        >
          {filtered.length === 0 ? (
            <div className="empty-tree-notice">
              {search ? 'Không tìm thấy đối tượng phù hợp' : 'Mô hình chưa có cấu trúc phần tử'}
            </div>
          ) : (
            <div style={{ position: 'relative', height: `${totalH}px`, width: '100%' }}>
              <div style={{ position: 'absolute', top: `${startIdx * ROW_H}px`, left: 0, right: 0 }}>
                {visible.map(entity => {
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
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
