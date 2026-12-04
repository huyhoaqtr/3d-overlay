import type { ViewerContext, ViewerHandle } from './types';

/** Phím tắt: Esc bỏ chọn, H ẩn / Shift+H hiện tất cả, I cô lập, F vừa khung cả mô hình, Z zoom tới đối tượng đang chọn; phím của Measure (Enter/Esc/Delete) đi trước. */
export function createKeyboardShortcuts(c: ViewerContext, getHandle: () => ViewerHandle) {
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (c.measure.handleKeyDown(e)) return;
    const h = getHandle();
    if (e.key === 'Escape') h.clearSelection();
    else if (e.key === 'h' || e.key === 'H') e.shiftKey ? h.showAll() : h.hideSelected();
    else if (e.key === 'i' || e.key === 'I') h.isolateSelected();
    else if (e.key === 'f' || e.key === 'F') h.fitToView?.();
    else if (e.key === 'z' || e.key === 'Z') { if (!e.ctrlKey && !e.metaKey) h.zoomToSelection?.(); }
  };
  window.addEventListener('keydown', onKey);
  return {
    dispose() {
      window.removeEventListener('keydown', onKey);
    },
  };
}
