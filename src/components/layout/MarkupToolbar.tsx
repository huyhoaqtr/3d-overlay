import React, { useRef, useState } from 'react';
import {
  MARKUP_BASIC_COLORS,
  MARKUP_WIDTH_STEPS,
  type MarkupLineType,
  type MarkupStyle,
  type MarkupTool,
} from '../../types/markup';
import {
  ChevronDownIcon,
  CloseIcon,
  MarkupArrowIcon,
  MarkupClearIcon,
  MarkupCloudIcon,
  MarkupColorIcon,
  MarkupDeleteIcon,
  MarkupEllipseIcon,
  MarkupImageIcon,
  MarkupLineTypeIcon,
  MarkupPenIcon,
  MarkupRectIcon,
  MarkupSelectIcon,
  MarkupTextIcon,
  MarkupWidthIcon,
  MoreDotsIcon,
  OrbitIcon,
  PanIcon,
  SaveViewIcon,
} from '../ui/Icons';
import { useIsMobile } from '../../hooks/useIsMobile';

interface MarkupToolbarProps {
  is2D?: boolean;
  tool: MarkupTool;
  style: MarkupStyle;
  hasSelection: boolean;
  hasItems: boolean;
  onSelectTool: (t: MarkupTool) => void;
  onStyleChange: (patch: Partial<MarkupStyle>) => void;
  onAddImage: (src: string, aspect: number) => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
  onSaveViewpoint: () => void;
  onClose: () => void;
}

type OpenPopover = 'width' | 'lineType' | 'color' | 'nav' | 'shapes' | 'style' | 'more' | null;

export const MarkupToolbar: React.FC<MarkupToolbarProps> = ({
  is2D = false,
  tool,
  style,
  hasSelection,
  hasItems,
  onSelectTool,
  onStyleChange,
  onAddImage,
  onDeleteSelected,
  onClearAll,
  onSaveViewpoint,
  onClose,
}) => {
  const isMobile = useIsMobile(768);
  const [popover, setPopover] = useState<OpenPopover>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const customColorRef = useRef<HTMLInputElement>(null);

  const widthIndex = Math.max(
    0,
    MARKUP_WIDTH_STEPS.findIndex(s => s.px >= style.width),
  );

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result || '');
      if (!src) return;
      const img = new Image();
      img.onload = () => onAddImage(src, img.width / Math.max(1, img.height));
      img.src = src;
    };
    reader.readAsDataURL(f);
  };

  const togglePop = (p: Exclude<OpenPopover, null>) =>
    setPopover(cur => (cur === p ? null : p));

  return (
    <div className="autodesk-bottom-bar-wrapper">
      {/* Popovers */}
      {popover === 'width' && (
        <div className="markup-popover markup-width-popover">
          <input
            type="range"
            className="explode-range"
            min={0}
            max={MARKUP_WIDTH_STEPS.length - 1}
            step={1}
            value={widthIndex}
            onChange={e => onStyleChange({ width: MARKUP_WIDTH_STEPS[Number(e.target.value)].px })}
            style={{ ['--explode-fill' as string]: `${(widthIndex / (MARKUP_WIDTH_STEPS.length - 1)) * 100}%` }}
            aria-label="Độ dày nét"
          />
          <div className="markup-width-labels">
            <span>XS</span>
            <span>M</span>
            <span>XL</span>
          </div>
        </div>
      )}

      {popover === 'lineType' && (
        <div className="markup-popover markup-linetype-popover">
          {([
            ['solid', 'Nét liền', 'none'],
            ['dashdot', 'Nét gạch chấm', '8 3 2 3'],
            ['dashed', 'Nét đứt', '5 4'],
          ] as [MarkupLineType, string, string][]).map(([lt, title, dash]) => (
            <button
              key={lt}
              type="button"
              className={`markup-lt-btn ${style.lineType === lt ? 'active' : ''}`}
              onClick={() => { onStyleChange({ lineType: lt }); setPopover(null); }}
              title={title}
            >
              <svg width="28" height="14" viewBox="0 0 28 14">
                <line x1="2" y1="7" x2="26" y2="7" stroke="currentColor" strokeWidth="1.8" strokeDasharray={dash === 'none' ? undefined : dash} />
              </svg>
            </button>
          ))}
        </div>
      )}

      {popover === 'color' && (
        <div className="markup-popover markup-color-popover">
          <div className="markup-color-title">Basic</div>
          <div className="markup-color-grid">
            {MARKUP_BASIC_COLORS.map(hex => {
              const selected = style.color.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  className={`markup-swatch ${selected ? 'active' : ''}`}
                  style={{ background: hex }}
                  onClick={() => { onStyleChange({ color: hex }); setPopover(null); }}
                  title={hex}
                >
                  {selected && (
                    <span style={{ color: hex === '#ffffff' || hex === '#ffe600' ? '#111' : '#fff', fontSize: 12, fontWeight: 700 }}>✓</span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="markup-color-title" style={{ marginTop: 8 }}>Custom</div>
          <button
            type="button"
            className="markup-custom-color-btn"
            onClick={() => customColorRef.current?.click()}
            title="Chọn màu tuỳ chỉnh"
          >
            +
          </button>
          <input
            ref={customColorRef}
            type="color"
            value={style.color}
            onChange={e => onStyleChange({ color: e.target.value })}
            style={{ position: 'absolute', opacity: 0, width: 0, height: 0, pointerEvents: 'none' }}
          />
        </div>
      )}

      {/* Mobile popovers */}
      {isMobile && popover === 'nav' && (
        <div className="mobile-more-popover" style={{ gridTemplateColumns: `repeat(${is2D ? 2 : 3}, minmax(56px, 1fr))` }}>
          <button className={`tool-cmd-btn ${tool === 'pan' ? 'active' : ''}`} onClick={() => { onSelectTool('pan'); setPopover(null); }}>
            <PanIcon size={20} />
            <span className="cmd-label">Pan</span>
          </button>
          {!is2D && (
            <button className={`tool-cmd-btn ${tool === 'orbit' ? 'active' : ''}`} onClick={() => { onSelectTool('orbit'); setPopover(null); }}>
              <OrbitIcon size={20} />
              <span className="cmd-label">Orbit</span>
            </button>
          )}
          <button className={`tool-cmd-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => { onSelectTool('select'); setPopover(null); }}>
            <MarkupSelectIcon size={20} />
            <span className="cmd-label">Select</span>
          </button>
        </div>
      )}

      {isMobile && popover === 'shapes' && (
        <div className="mobile-more-popover" style={{ gridTemplateColumns: 'repeat(3, minmax(60px, 1fr))' }}>
          <button className={`tool-cmd-btn ${tool === 'text' ? 'active' : ''}`} onClick={() => { onSelectTool('text'); setPopover(null); }}>
            <MarkupTextIcon size={20} />
            <span className="cmd-label">Text</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'arrow' ? 'active' : ''}`} onClick={() => { onSelectTool('arrow'); setPopover(null); }}>
            <MarkupArrowIcon size={20} />
            <span className="cmd-label">Arrow</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'rect' ? 'active' : ''}`} onClick={() => { onSelectTool('rect'); setPopover(null); }}>
            <MarkupRectIcon size={20} />
            <span className="cmd-label">Rectangle</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'ellipse' ? 'active' : ''}`} onClick={() => { onSelectTool('ellipse'); setPopover(null); }}>
            <MarkupEllipseIcon size={20} />
            <span className="cmd-label">Ellipse</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'cloud' ? 'active' : ''}`} onClick={() => { onSelectTool('cloud'); setPopover(null); }}>
            <MarkupCloudIcon size={20} />
            <span className="cmd-label">Cloud</span>
          </button>
          <button className="tool-cmd-btn" onClick={() => { setPopover(null); fileRef.current?.click(); }}>
            <MarkupImageIcon size={20} />
            <span className="cmd-label">Image</span>
          </button>
        </div>
      )}

      {isMobile && popover === 'style' && (
        <div className="markup-popover mobile-style-popover">
          <div>
            <input
              type="range"
              className="explode-range"
              min={0}
              max={MARKUP_WIDTH_STEPS.length - 1}
              step={1}
              value={widthIndex}
              onChange={e => onStyleChange({ width: MARKUP_WIDTH_STEPS[Number(e.target.value)].px })}
              style={{ ['--explode-fill' as string]: `${(widthIndex / (MARKUP_WIDTH_STEPS.length - 1)) * 100}%`, width: '100%' }}
              aria-label="Độ dày nét"
            />
            <div className="markup-width-labels">
              <span>XS</span>
              <span>M</span>
              <span>XL</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
            {([
              ['solid', 'Nét liền', 'none'],
              ['dashdot', 'Nét gạch chấm', '8 3 2 3'],
              ['dashed', 'Nét đứt', '5 4'],
            ] as [MarkupLineType, string, string][]).map(([lt, title, dash]) => (
              <button
                key={lt}
                type="button"
                className={`markup-lt-btn ${style.lineType === lt ? 'active' : ''}`}
                onClick={() => onStyleChange({ lineType: lt })}
                title={title}
              >
                <svg width="28" height="14" viewBox="0 0 28 14">
                  <line x1="2" y1="7" x2="26" y2="7" stroke="currentColor" strokeWidth="1.8" strokeDasharray={dash === 'none' ? undefined : dash} />
                </svg>
              </button>
            ))}
          </div>
          <div className="markup-color-grid">
            {MARKUP_BASIC_COLORS.map(hex => {
              const selected = style.color.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  className={`markup-swatch ${selected ? 'active' : ''}`}
                  style={{ background: hex }}
                  onClick={() => onStyleChange({ color: hex })}
                  title={hex}
                >
                  {selected && (
                    <span style={{ color: hex === '#ffffff' || hex === '#ffe600' ? '#111' : '#fff', fontSize: 12, fontWeight: 700 }}>✓</span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              className="markup-custom-color-btn"
              onClick={() => customColorRef.current?.click()}
              title="Chọn màu tuỳ chỉnh"
            >
              +
            </button>
          </div>
          <input
            ref={customColorRef}
            type="color"
            value={style.color}
            onChange={e => onStyleChange({ color: e.target.value })}
            style={{ position: 'absolute', opacity: 0, width: 0, height: 0, pointerEvents: 'none' }}
          />
        </div>
      )}

      {isMobile && popover === 'more' && (
        <div className="mobile-more-popover" style={{ gridTemplateColumns: 'repeat(3, minmax(60px, 1fr))' }}>
          <button className="tool-cmd-btn" disabled={!hasSelection} onClick={() => { onDeleteSelected(); setPopover(null); }} style={{ opacity: hasSelection ? 1 : 0.4 }}>
            <MarkupDeleteIcon size={20} />
            <span className="cmd-label">Delete</span>
          </button>
          <button className="tool-cmd-btn" disabled={!hasItems} onClick={() => { onClearAll(); setPopover(null); }} style={{ opacity: hasItems ? 1 : 0.4 }}>
            <MarkupClearIcon size={20} />
            <span className="cmd-label">Clear</span>
          </button>
          <button className="tool-cmd-btn" onClick={() => { onSaveViewpoint(); setPopover(null); }}>
            <SaveViewIcon size={20} />
            <span className="cmd-label">Save View</span>
          </button>
        </div>
      )}

      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImagePick} />

      {isMobile ? (
        <div className="dock-groups-row">
          <div className="autodesk-main-toolbar dock-group">
            <button
              className={`tool-cmd-btn ${tool === 'pan' || tool === 'orbit' || tool === 'select' || popover === 'nav' ? 'active' : ''}`}
              onClick={() => togglePop('nav')}
              title="Điều hướng / Chọn"
            >
              {tool === 'orbit' ? <OrbitIcon size={20} /> : tool === 'select' ? <MarkupSelectIcon size={20} /> : <PanIcon size={20} />}
              <span className="cmd-label">{tool === 'orbit' ? 'Orbit' : tool === 'select' ? 'Select' : 'Pan'}</span>
            </button>
            <button
              className={`tool-cmd-btn ${tool === 'pen' ? 'active' : ''}`}
              onClick={() => { onSelectTool('pen'); setPopover(null); }}
              title="Vẽ tự do"
            >
              <MarkupPenIcon size={20} />
              <span className="cmd-label">Pen</span>
            </button>
            <button
              className={`tool-cmd-btn ${['text', 'arrow', 'rect', 'ellipse', 'cloud'].includes(tool) || popover === 'shapes' ? 'active' : ''}`}
              onClick={() => togglePop('shapes')}
              title="Hình vẽ & Chữ"
            >
              {tool === 'text' ? <MarkupTextIcon size={20} /> : tool === 'arrow' ? <MarkupArrowIcon size={20} /> : tool === 'ellipse' ? <MarkupEllipseIcon size={20} /> : tool === 'cloud' ? <MarkupCloudIcon size={20} /> : <MarkupRectIcon size={20} />}
              <span className="cmd-label">Shapes</span>
            </button>
            <button
              className={`tool-cmd-btn ${popover === 'style' ? 'active' : ''}`}
              onClick={() => togglePop('style')}
              title="Kiểu nét & Màu"
            >
              <MarkupColorIcon size={20} style={{ color: style.color === '#ffffff' ? undefined : style.color }} />
              <span className="cmd-label">Style</span>
            </button>
            <button
              className={`tool-cmd-btn ${popover === 'more' ? 'active' : ''}`}
              onClick={() => togglePop('more')}
              title="Thêm thao tác"
            >
              <MoreDotsIcon size={20} />
              <span className="cmd-label">More</span>
            </button>
            <button className="tool-cmd-btn" onClick={onClose} title="Đóng Markup">
              <CloseIcon size={20} />
              <span className="cmd-label">Close</span>
            </button>
          </div>
        </div>
      ) : (
      <div className="dock-groups-row">
        {/* Nhóm 1: Điều hướng & Chọn */}
        <div className="autodesk-main-toolbar dock-group">
          <button className={`tool-cmd-btn ${tool === 'pan' ? 'active' : ''}`} onClick={() => onSelectTool('pan')} title="Pan">
            <PanIcon size={20} />
            <span className="cmd-label">Pan</span>
          </button>
          {!is2D && (
            <button className={`tool-cmd-btn ${tool === 'orbit' ? 'active' : ''}`} onClick={() => onSelectTool('orbit')} title="Orbit">
              <OrbitIcon size={20} />
              <span className="cmd-label">Orbit</span>
            </button>
          )}
          <button className={`tool-cmd-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => onSelectTool('select')} title="Chọn / Di chuyển markup">
            <MarkupSelectIcon size={20} />
            <span className="cmd-label">Select</span>
          </button>
        </div>

        {/* Nhóm 2: Công cụ vẽ */}
        <div className="autodesk-main-toolbar dock-group">
          <button className={`tool-cmd-btn ${tool === 'pen' ? 'active' : ''}`} onClick={() => onSelectTool('pen')} title="Vẽ tự do">
            <MarkupPenIcon size={20} />
            <span className="cmd-label">Pen</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'text' ? 'active' : ''}`} onClick={() => onSelectTool('text')} title="Chèn chữ">
            <MarkupTextIcon size={20} />
            <span className="cmd-label">Text</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'arrow' ? 'active' : ''}`} onClick={() => onSelectTool('arrow')} title="Vẽ mũi tên">
            <MarkupArrowIcon size={20} />
            <span className="cmd-label">Arrow</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'rect' ? 'active' : ''}`} onClick={() => onSelectTool('rect')} title="Vẽ hình chữ nhật">
            <MarkupRectIcon size={20} />
            <span className="cmd-label">Rectangle</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'ellipse' ? 'active' : ''}`} onClick={() => onSelectTool('ellipse')} title="Vẽ hình tròn / elip">
            <MarkupEllipseIcon size={20} />
            <span className="cmd-label">Ellipse</span>
          </button>
          <button className={`tool-cmd-btn ${tool === 'cloud' ? 'active' : ''}`} onClick={() => onSelectTool('cloud')} title="Vẽ khung mây">
            <MarkupCloudIcon size={20} />
            <span className="cmd-label">Cloud</span>
          </button>
          <button className="tool-cmd-btn" onClick={() => fileRef.current?.click()} title="Chèn ảnh">
            <MarkupImageIcon size={20} />
            <span className="cmd-label">Image</span>
          </button>
        </div>

        {/* Nhóm 3: Kiểu nét, màu & xoá */}
        <div className="autodesk-main-toolbar dock-group">
          <button className={`tool-cmd-btn has-caret ${popover === 'width' ? 'active' : ''}`} onClick={() => togglePop('width')} title="Độ dày nét">
            <MarkupWidthIcon size={20} />
            <span className="cmd-label">Width</span>
            <span className="markup-caret">
              <ChevronDownIcon size={11} style={{ transform: popover === 'width' ? undefined : 'rotate(180deg)', transition: 'transform 0.15s' }} />
            </span>
          </button>
          <button className={`tool-cmd-btn has-caret ${popover === 'lineType' ? 'active' : ''}`} onClick={() => togglePop('lineType')} title="Kiểu nét">
            <MarkupLineTypeIcon size={20} />
            <span className="cmd-label">Line Type</span>
            <span className="markup-caret">
              <ChevronDownIcon size={11} style={{ transform: popover === 'lineType' ? undefined : 'rotate(180deg)', transition: 'transform 0.15s' }} />
            </span>
          </button>
          <button className={`tool-cmd-btn has-caret ${popover === 'color' ? 'active' : ''}`} onClick={() => togglePop('color')} title="Màu nét">
            <MarkupColorIcon size={20} style={{ color: style.color === '#ffffff' ? undefined : style.color }} />
            <span className="cmd-label">Color</span>
            <span className="markup-caret">
              <ChevronDownIcon size={11} style={{ transform: popover === 'color' ? undefined : 'rotate(180deg)', transition: 'transform 0.15s' }} />
            </span>
          </button>
          <button className="tool-cmd-btn" disabled={!hasSelection} onClick={onDeleteSelected} style={{ opacity: hasSelection ? 1 : 0.4 }} title="Xoá markup đang chọn">
            <MarkupDeleteIcon size={20} />
            <span className="cmd-label">Delete</span>
          </button>
          <button className="tool-cmd-btn" disabled={!hasItems} onClick={onClearAll} style={{ opacity: hasItems ? 1 : 0.4 }} title="Xoá toàn bộ markup">
            <MarkupClearIcon size={20} />
            <span className="cmd-label">Clear</span>
          </button>
        </div>

        {/* Nhóm 4: Lưu View & Đóng */}
        <div className="autodesk-main-toolbar dock-group">
          <button className="tool-cmd-btn" onClick={onSaveViewpoint} title="Lưu góc nhìn & markup hiện tại">
            <SaveViewIcon size={20} />
            <span className="cmd-label">Save View</span>
          </button>
          <button className="tool-cmd-btn" onClick={onClose} title="Đóng Markup">
            <CloseIcon size={20} />
            <span className="cmd-label">Close</span>
          </button>
        </div>
      </div>
      )}
    </div>
  );
};
