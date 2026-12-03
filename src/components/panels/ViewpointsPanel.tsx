import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Viewpoint } from '../../types/viewpoint';
import { getOdaViewpointSnapshot } from '../../oda/odaApi';
import { CloseIcon, EyeIcon } from '../ui/Icons';

/** Thumbnail tải lười: chỉ gọi API khi hàng cuộn vào vùng nhìn thấy */
const Thumb: React.FC<{ fileId: string; guid: string }> = ({ fileId, guid }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setSrc(null);
    setDone(false);
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      io.disconnect();
      getOdaViewpointSnapshot(fileId, guid).then(s => {
        if (cancelled) return;
        setSrc(s);
        setDone(true);
      });
    }, { rootMargin: '120px' });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); };
  }, [fileId, guid]);

  return (
    <div
      ref={ref}
      style={{
        width: '100%', aspectRatio: '16 / 9', flexShrink: 0, borderRadius: 6, overflow: 'hidden',
        background: 'var(--border-color)', border: '1px solid var(--border-color)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      {src ? (
        <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} draggable={false} />
      ) : (
        <EyeIcon size={16} className="item-icon" style={{ opacity: done ? 0.4 : 0.2 }} />
      )}
    </div>
  );
};

interface ViewpointsPanelProps {
  /** id file trên server (để tải thumbnail); không có nếu model mở từ máy */
  fileId?: string;
  modelName?: string;
  viewpoints: Viewpoint[];
  loading?: boolean;
  error?: string | null;
  onSelect: (vp: Viewpoint) => void;
  onSave?: () => void;
  onDelete?: (guid: string) => void;
}

export const ViewpointsPanel: React.FC<ViewpointsPanelProps> = ({
  fileId,
  modelName,
  viewpoints,
  loading = false,
  error = null,
  onSelect,
  onSave,
  onDelete,
}) => {
  const [filterText, setFilterText] = useState('');

  // Mới nhất lên đầu: theo timestamp nếu viewpoint nào cũng có, không thì theo thứ tự (index cao = mới hơn)
  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const items = viewpoints.map((vp, idx) => ({
      vp,
      idx,
      ts: Date.parse(vp.custom_fields?.timestamp ?? ''),
    }));
    const useTs = items.length > 0 && items.every(i => Number.isFinite(i.ts));
    items.sort((a, b) => (useTs && a.ts !== b.ts ? b.ts - a.ts : b.idx - a.idx));
    return items.filter(({ vp, idx }) =>
      !q ||
      (vp.description || '').toLowerCase().includes(q) ||
      vp.guid.toLowerCase().includes(q) ||
      `#${idx + 1}`.includes(q),
    );
  }, [viewpoints, filterText]);

  return (
    <div className="vp-fill" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="drawer-search-bar" style={{ flexShrink: 0 }}>
        <input
          type="text"
          className="drawer-search-input"
          placeholder="Tìm viewpoint..."
          value={filterText}
          onChange={e => setFilterText(e.target.value)}
        />
        {onSave && (
          <button className="drawer-upload-btn" onClick={onSave} title="Lưu góc nhìn & trạng thái viewer hiện tại">
            <span>+ Lưu</span>
          </button>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {modelName && (
          <div className="drawer-empty-state" style={{ padding: '8px 14px', textAlign: 'left' }}>
            {modelName} · {viewpoints.length} viewpoint
          </div>
        )}

        {error && (
          <div className="drawer-empty-state" style={{ color: '#ef4444' }}>
            Không tải được viewpoint: {error}
          </div>
        )}

        {filtered.map(({ vp, idx }) => {
          const isPersp = !!vp.perspective_camera && !vp.orthogonal_camera;
          const label = vp.description?.trim() || `Viewpoint #${idx + 1}`;
          return (
            <div
              key={vp.guid}
              className="view-item-row"
              onClick={() => onSelect(vp)}
              title={`${label} (${isPersp ? 'Perspective' : 'Orthogonal'})`}
              style={{
                flexDirection: 'column', alignItems: 'stretch', gap: 6,
                padding: '10px 14px', borderBottom: '1px solid var(--border-color)',
              }}
            >
              {fileId && !vp.viewer_state && <Thumb fileId={fileId} guid={vp.guid} />}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                {(!fileId || vp.viewer_state) && <EyeIcon size={15} className="item-icon" />}
                <span className="item-title" style={{ flex: 1, color: 'var(--text-main)' }}>#{idx + 1} · {label}</span>
                <span
                  style={{
                    fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5,
                    padding: '2px 6px', borderRadius: 10, flexShrink: 0,
                    color: 'var(--text-muted)', border: '1px solid var(--border-color)',
                  }}
                >
                  {isPersp ? 'Persp' : 'Ortho'}
                </span>
                {vp.viewer_state && onDelete && (
                  <button
                    type="button"
                    className="drawer-action-icon"
                    onClick={e => { e.stopPropagation(); onDelete(vp.guid); }}
                    title="Xoá viewpoint đã lưu"
                    style={{ padding: 2 }}
                  >
                    <CloseIcon size={12} />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {!error && filtered.length === 0 && (
          <div className="drawer-empty-state">
            {loading
              ? 'Đang tải viewpoint từ server…'
              : filterText.trim()
                ? `Không tìm thấy viewpoint phù hợp "${filterText}"`
                : 'Mô hình này chưa có viewpoint — nhấn "+ Lưu" để lưu góc nhìn hiện tại'}
          </div>
        )}
      </div>
    </div>
  );
};
