import React, { useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import {
  VIEWER_CURSORS,
  getMarkupCursor,
  type MarkupItem,
  type MarkupLineType,
  type MarkupPoint,
  type MarkupStyle,
  type MarkupTool,
} from 'vsfx-viewer';

interface MarkupOverlayProps {
  active: boolean;
  tool: MarkupTool;
  style: MarkupStyle;
  items: MarkupItem[];
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  onAddItem: (item: MarkupItem) => void;
  onUpdateItem: (id: string, updater: (prev: MarkupItem) => MarkupItem) => void;
}

function uid(): string {
  return `mk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function dashArray(lineType: MarkupLineType, w: number): number[] | undefined {
  if (lineType === 'dashed') return [w * 3, w * 2];
  if (lineType === 'dashdot') return [w * 4, w * 1.6, w, w * 1.6];
  return undefined;
}

/** Đường viền mây (revision cloud) quanh hình chữ nhật [x0..x1, y0..y1] */
function cloudPath(x0: number, y0: number, x1: number, y1: number): string {
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  const w = maxX - minX, h = maxY - minY;
  if (w < 4 || h < 4) return '';
  const step = Math.max(18, Math.min(34, Math.min(w, h) / 2.2));
  const nx = Math.max(2, Math.round(w / step));
  const ny = Math.max(2, Math.round(h / step));
  const dx = w / nx, dy = h / ny;
  const rx = dx * 0.55, ry = dy * 0.55;
  const parts: string[] = [`M ${minX.toFixed(1)} ${minY.toFixed(1)}`];
  for (let i = 0; i < nx; i++) parts.push(`A ${rx.toFixed(1)} ${rx.toFixed(1)} 0 0 1 ${(minX + (i + 1) * dx).toFixed(1)} ${minY.toFixed(1)}`);
  for (let i = 0; i < ny; i++) parts.push(`A ${ry.toFixed(1)} ${ry.toFixed(1)} 0 0 1 ${maxX.toFixed(1)} ${(minY + (i + 1) * dy).toFixed(1)}`);
  for (let i = 0; i < nx; i++) parts.push(`A ${rx.toFixed(1)} ${rx.toFixed(1)} 0 0 1 ${(maxX - (i + 1) * dx).toFixed(1)} ${maxY.toFixed(1)}`);
  for (let i = 0; i < ny; i++) parts.push(`A ${ry.toFixed(1)} ${ry.toFixed(1)} 0 0 1 ${minX.toFixed(1)} ${(maxY - (i + 1) * dy).toFixed(1)}`);
  parts.push('Z');
  return parts.join(' ');
}

export const MarkupOverlay: React.FC<MarkupOverlayProps> = ({
  active,
  tool,
  style,
  items,
  selectedId,
  onSelectId,
  onAddItem,
  onUpdateItem,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const layerRef = useRef<Konva.Layer | null>(null);
  const trRef = useRef<Konva.Transformer | null>(null);
  const imgCache = useRef(new Map<string, HTMLImageElement>());
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [textDraft, setTextDraft] = useState<{ pt: MarkupPoint; value: string } | null>(null);
  const textInputRef = useRef<HTMLInputElement>(null);

  // Refs cho handler Konva không bị stale closure
  const propsRef = useRef({ active, tool, style, items, selectedId, size, onSelectId, onAddItem, onUpdateItem });
  propsRef.current = { active, tool, style, items, selectedId, size, onSelectId, onAddItem, onUpdateItem };

  const interactive = active && tool !== 'pan' && tool !== 'orbit';

  const commitText = () => {
    if (!textDraft) return;
    const val = textDraft.value.trim();
    if (val) {
      propsRef.current.onAddItem({ id: uid(), kind: 'text', style: { ...propsRef.current.style }, start: textDraft.pt, text: val });
    }
    setTextDraft(null);
  };

  useEffect(() => {
    if (textDraft) textInputRef.current?.focus();
  }, [textDraft]);

  useEffect(() => {
    if (hostRef.current) hostRef.current.style.cursor = '';
  }, [active, tool]);

  // Khởi tạo Konva Stage, Layer, Transformer & ResizeObserver
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    setSize({ w, h });

    const stage = new Konva.Stage({ container: el, width: w, height: h });
    const layer = new Konva.Layer();
    const tr = new Konva.Transformer({
      rotateEnabled: false,
      ignoreStroke: true,
      anchorSize: 8,
      anchorCornerRadius: 2,
      borderStroke: '#0696d7',
      anchorStroke: '#0696d7',
      borderDash: [4, 3],
    });
    layer.add(tr);
    stage.add(layer);
    stageRef.current = stage;
    layerRef.current = layer;
    trRef.current = tr;

    let drawing: MarkupItem | null = null;
    let draftNode: Konva.Shape | null = null;

    const toNorm = (pos: { x: number; y: number }): MarkupPoint => {
      const { w: W, h: H } = propsRef.current.size;
      return { x: Math.min(1, Math.max(0, pos.x / Math.max(1, W))), y: Math.min(1, Math.max(0, pos.y / Math.max(1, H))) };
    };

    stage.on('mousedown touchstart', e => {
      const p = propsRef.current;
      if (!p.active || p.tool === 'pan' || p.tool === 'orbit') return;
      const pos = stage.getPointerPosition();
      if (!pos) return;

      if (p.tool === 'text') {
        setTextDraft({ pt: toNorm(pos), value: '' });
        return;
      }

      if (p.tool === 'select') {
        if (e.target === stage) {
          p.onSelectId(null);
        } else {
          let n: Konva.Node | null = e.target;
          while (n && !n.hasName('mk-node')) n = n.getParent();
          p.onSelectId(n ? n.id() : null);
        }
        return;
      }

      p.onSelectId(null);
      const pt = toNorm(pos);
      const sw = p.style.width, dash = dashArray(p.style.lineType, sw), col = p.style.color;
      if (p.tool === 'pen') {
        drawing = { id: uid(), kind: 'pen', style: { ...p.style }, points: [pt] };
        draftNode = new Konva.Line({ points: [pos.x, pos.y], stroke: col, strokeWidth: sw, dash, lineCap: 'round', lineJoin: 'round', tension: 0.35 });
      } else if (p.tool === 'arrow') {
        drawing = { id: uid(), kind: 'arrow', style: { ...p.style }, start: pt, end: pt };
        draftNode = new Konva.Arrow({ points: [pos.x, pos.y, pos.x, pos.y], stroke: col, fill: col, strokeWidth: sw, dash, pointerLength: Math.max(10, sw * 3.2), pointerWidth: Math.max(9, sw * 2.8) });
      } else if (p.tool === 'rect') {
        drawing = { id: uid(), kind: 'rect', style: { ...p.style }, start: pt, end: pt };
        draftNode = new Konva.Rect({ x: pos.x, y: pos.y, width: 0, height: 0, stroke: col, strokeWidth: sw, dash });
      } else if (p.tool === 'ellipse') {
        drawing = { id: uid(), kind: 'ellipse', style: { ...p.style }, start: pt, end: pt };
        draftNode = new Konva.Ellipse({ x: pos.x, y: pos.y, radiusX: 0, radiusY: 0, stroke: col, strokeWidth: sw, dash });
      } else if (p.tool === 'cloud') {
        drawing = { id: uid(), kind: 'cloud', style: { ...p.style }, start: pt, end: pt };
        draftNode = new Konva.Path({ data: '', stroke: col, strokeWidth: sw, dash, lineJoin: 'round' });
      }
      if (draftNode) { layer.add(draftNode); layer.batchDraw(); }
    });

    stage.on('mousemove touchmove', () => {
      if (!drawing || !draftNode) return;
      const pos = stage.getPointerPosition();
      if (!pos) return;
      const p = propsRef.current;
      const { w: W, h: H } = p.size;
      const pt = toNorm(pos);

      if (drawing.kind === 'pen' && drawing.points && draftNode instanceof Konva.Line) {
        const last = drawing.points[drawing.points.length - 1];
        if (Math.hypot((pt.x - last.x) * W, (pt.y - last.y) * H) < 2.5) return;
        drawing.points.push(pt);
        draftNode.points([...draftNode.points(), pos.x, pos.y]);
      } else if (drawing.start) {
        drawing.end = pt;
        const x0 = drawing.start.x * W, y0 = drawing.start.y * H;
        if (drawing.kind === 'arrow' && draftNode instanceof Konva.Arrow) {
          draftNode.points([x0, y0, pos.x, pos.y]);
        } else if (drawing.kind === 'rect' && draftNode instanceof Konva.Rect) {
          draftNode.setAttrs({ x: Math.min(x0, pos.x), y: Math.min(y0, pos.y), width: Math.abs(pos.x - x0), height: Math.abs(pos.y - y0) });
        } else if (drawing.kind === 'ellipse' && draftNode instanceof Konva.Ellipse) {
          draftNode.setAttrs({ x: (x0 + pos.x) / 2, y: (y0 + pos.y) / 2, radiusX: Math.abs(pos.x - x0) / 2, radiusY: Math.abs(pos.y - y0) / 2 });
        } else if (drawing.kind === 'cloud' && draftNode instanceof Konva.Path) {
          draftNode.data(cloudPath(x0, y0, pos.x, pos.y));
        }
      }
      layer.batchDraw();
    });

    const finishDraw = () => {
      if (!drawing) return;
      const finished = drawing;
      drawing = null;
      draftNode?.destroy();
      draftNode = null;
      layer.batchDraw();
      const { w: W, h: H } = propsRef.current.size;
      if (finished.kind === 'pen') {
        if ((finished.points?.length ?? 0) >= 2) propsRef.current.onAddItem(finished);
      } else if (finished.start && finished.end) {
        const dist = Math.hypot((finished.end.x - finished.start.x) * W, (finished.end.y - finished.start.y) * H);
        if (dist >= 4) propsRef.current.onAddItem(finished);
      }
    };
    stage.on('mouseup touchend', finishDraw);

    const ro = new ResizeObserver(() => {
      const nw = Math.max(1, el.clientWidth), nh = Math.max(1, el.clientHeight);
      stage.width(nw);
      stage.height(nh);
      setSize({ w: nw, h: nh });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      stage.destroy();
      stageRef.current = null;
      layerRef.current = null;
      trRef.current = null;
    };
  }, []);

  // Đồng bộ danh sách MarkupItem -> Konva nodes & Transformer
  useEffect(() => {
    const layer = layerRef.current;
    const tr = trRef.current;
    if (!layer || !tr) return;

    for (const n of layer.find('.mk-node')) n.destroy();

    const { w: W, h: H } = size;
    const canDrag = active && tool === 'select';
    let selectedNode: Konva.Shape | null = null;

    const bindCommit = (node: Konva.Shape, item: MarkupItem) => {
      const origX = node.x(), origY = node.y();
      const commitTransform = () => {
        const dx = node.x() - origX, dy = node.y() - origY;
        const sx = node.scaleX(), sy = node.scaleY();
        node.position({ x: origX, y: origY });
        node.scale({ x: 1, y: 1 });
        propsRef.current.onUpdateItem(item.id, prev => {
          const mapPt = (pt: MarkupPoint): MarkupPoint => ({
            x: (pt.x * W * sx + dx) / W,
            y: (pt.y * H * sy + dy) / H,
          });
          if (prev.kind === 'pen' && prev.points) {
            return { ...prev, points: prev.points.map(mapPt) };
          }
          if (prev.kind === 'text' && prev.start) {
            return {
              ...prev,
              start: { x: (prev.start.x * W + dx) / W, y: (prev.start.y * H + dy) / H },
            };
          }
          if (prev.start && prev.end) {
            return { ...prev, start: mapPt(prev.start), end: mapPt(prev.end) };
          }
          return prev;
        });
      };
      node.on('dragend transformend', () => {
        if (hostRef.current && propsRef.current.tool === 'select') hostRef.current.style.cursor = VIEWER_CURSORS.pan;
        commitTransform();
      });
    };

    for (const item of items) {
      const sw = item.style.width;
      const dash = dashArray(item.style.lineType, sw);
      const col = item.style.color;
      const base = { id: item.id, name: 'mk-node', draggable: canDrag, hitStrokeWidth: 12 };
      let node: Konva.Shape | null = null;

      if (item.kind === 'pen' && item.points?.length) {
        const pts: number[] = [];
        for (const p of item.points) pts.push(p.x * W, p.y * H);
        node = new Konva.Line({ ...base, points: pts, stroke: col, strokeWidth: sw, dash, lineCap: 'round', lineJoin: 'round', tension: 0.35 });
      } else if (item.kind === 'arrow' && item.start && item.end) {
        node = new Konva.Arrow({
          ...base,
          points: [item.start.x * W, item.start.y * H, item.end.x * W, item.end.y * H],
          stroke: col, fill: col, strokeWidth: sw, dash,
          pointerLength: Math.max(10, sw * 3.2), pointerWidth: Math.max(9, sw * 2.8),
        });
      } else if (item.kind === 'rect' && item.start && item.end) {
        node = new Konva.Rect({
          ...base,
          x: Math.min(item.start.x, item.end.x) * W, y: Math.min(item.start.y, item.end.y) * H,
          width: Math.abs(item.end.x - item.start.x) * W, height: Math.abs(item.end.y - item.start.y) * H,
          stroke: col, strokeWidth: sw, dash,
        });
      } else if (item.kind === 'ellipse' && item.start && item.end) {
        node = new Konva.Ellipse({
          ...base,
          x: ((item.start.x + item.end.x) / 2) * W, y: ((item.start.y + item.end.y) / 2) * H,
          radiusX: (Math.abs(item.end.x - item.start.x) * W) / 2, radiusY: (Math.abs(item.end.y - item.start.y) * H) / 2,
          stroke: col, strokeWidth: sw, dash,
        });
      } else if (item.kind === 'cloud' && item.start && item.end) {
        const d = cloudPath(item.start.x * W, item.start.y * H, item.end.x * W, item.end.y * H);
        if (d) node = new Konva.Path({ ...base, data: d, stroke: col, strokeWidth: sw, dash, lineJoin: 'round' });
      } else if (item.kind === 'text' && item.start) {
        const fs = Math.max(14, sw * 5 + 8);
        node = new Konva.Text({
          ...base,
          x: item.start.x * W, y: item.start.y * H - fs,
          text: item.text ?? '', fill: col, fontSize: fs, fontStyle: '600', fontFamily: 'sans-serif',
        });
      } else if (item.kind === 'image' && item.start && item.end && item.src) {
        const src = item.src;
        let img = imgCache.current.get(src);
        if (!img) {
          img = new Image();
          img.onload = () => layer.batchDraw();
          img.src = src;
          imgCache.current.set(src, img);
        }
        node = new Konva.Image({
          ...base,
          image: img,
          x: Math.min(item.start.x, item.end.x) * W, y: Math.min(item.start.y, item.end.y) * H,
          width: Math.abs(item.end.x - item.start.x) * W, height: Math.abs(item.end.y - item.start.y) * H,
        });
      }

      if (node) {
        if (canDrag) {
          node.on('mouseenter', () => {
            if (propsRef.current.tool === 'select' && hostRef.current) hostRef.current.style.cursor = VIEWER_CURSORS.pan;
          });
          node.on('mouseleave', () => {
            if (hostRef.current) hostRef.current.style.cursor = '';
          });
          node.on('dragstart', () => {
            if (hostRef.current) hostRef.current.style.cursor = VIEWER_CURSORS.panActive;
          });
        }
        // Với Rect/Ellipse/Text/Image đã dùng x/y riêng, cần cộng delta từ x/y gốc khi drag/transform
        if (item.kind === 'rect' || item.kind === 'ellipse' || item.kind === 'image') {
          const origX = node.x(), origY = node.y();
          node.on('dragend transformend', () => {
            if (hostRef.current && propsRef.current.tool === 'select') hostRef.current.style.cursor = VIEWER_CURSORS.pan;
            const dx = node!.x() - origX, dy = node!.y() - origY;
            const sx = node!.scaleX(), sy = node!.scaleY();
            const nw = (node as Konva.Rect).width?.() ? (node as Konva.Rect).width() * sx : 0;
            const nh = (node as Konva.Rect).height?.() ? (node as Konva.Rect).height() * sy : 0;
            node!.scale({ x: 1, y: 1 });
            propsRef.current.onUpdateItem(item.id, prev => {
              if (!prev.start || !prev.end) return prev;
              if (prev.kind === 'ellipse') {
                const cx = (origX + dx) / W, cy = (origY + dy) / H;
                const rx = ((node as Konva.Ellipse).radiusX() * sx) / W;
                const ry = ((node as Konva.Ellipse).radiusY() * sy) / H;
                return { ...prev, start: { x: cx - rx, y: cy - ry }, end: { x: cx + rx, y: cy + ry } };
              }
              const x0 = (origX + dx) / W, y0 = (origY + dy) / H;
              return { ...prev, start: { x: x0, y: y0 }, end: { x: x0 + nw / W, y: y0 + nh / H } };
            });
          });
        } else {
          bindCommit(node, item);
        }
        layer.add(node);
        if (active && item.id === selectedId) selectedNode = node;
      }
    }

    tr.nodes(selectedNode ? [selectedNode] : []);
    tr.moveToTop();
    if (!canDrag && hostRef.current) hostRef.current.style.cursor = '';
    layer.batchDraw();
  }, [items, size, active, tool, selectedId]);

  return (
    <div
      className="markup-overlay-layer"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 15,
        pointerEvents: interactive ? 'auto' : 'none',
        touchAction: interactive ? 'none' : 'auto',
        cursor: interactive ? getMarkupCursor(tool, style.color) : undefined,
      }}
    >
      <div ref={hostRef} style={{ width: '100%', height: '100%' }} />

      {textDraft && (
        <input
          ref={textInputRef}
          type="text"
          className="markup-text-input"
          placeholder="Nhập chữ..."
          value={textDraft.value}
          onChange={e => setTextDraft({ ...textDraft, value: e.target.value })}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); commitText(); }
            if (e.key === 'Escape') { e.preventDefault(); setTextDraft(null); }
          }}
          onBlur={commitText}
          style={{
            position: 'absolute',
            left: `${Math.min(size.w - 160, Math.max(8, textDraft.pt.x * size.w))}px`,
            top: `${Math.min(size.h - 40, Math.max(8, textDraft.pt.y * size.h - 18))}px`,
            color: style.color,
            fontSize: `${Math.max(14, style.width * 5 + 8)}px`,
          }}
        />
      )}
    </div>
  );
};
