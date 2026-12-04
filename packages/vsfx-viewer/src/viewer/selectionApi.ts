import type { SelectionController } from '../vsfx';
import type { LayerState, ViewerCallbacks, ViewerContext } from './types';

/** Gom thao tác chọn/ẩn xuyên mọi layer và báo kết quả qua callback (dùng ở tương tác chuột, handle, đồng bộ layer). */
export interface SelectionApi {
  reportHidden(): void;
  reportSelection(): void;
  /** chọn `id` trong layer `l` (null = bỏ chọn ở mọi layer) */
  selectIn(l: LayerState | null, id: number | null): void;
  /** chọn nhiều `ids` trong layer `l` */
  selectManyIn(l: LayerState | null, ids: Iterable<number>): void;
  /** thêm / bỏ chọn `id` trong layer `l` (Ctrl/Shift+Click) */
  toggleIn(l: LayerState, id: number): void;
}

export function createSelectionApi(
  getCtx: () => ViewerContext | null,
  getCallbacks: () => ViewerCallbacks,
): SelectionApi {
  const reportHidden = () => {
    const c = getCtx();
    if (c && c.renderer.clippingPlanes.length) c.updateSectionCaps();
    getCallbacks().onHiddenChange?.(!!c && [...c.layers.values()].some(l => l.model.hasHidden));
  };

  const reportSelection = () => {
    const c = getCtx();
    if (!c) return;
    const cbs = getCallbacks();
    const infos: { l: LayerState; info: NonNullable<ReturnType<SelectionController['getSelectionInfo']>> }[] = [];
    for (const l of c.layers.values()) {
      const info = l.selection.getSelectionInfo();
      if (info) infos.push({ l, info });
    }
    if (!infos.length) {
      c.active = null;
      cbs.onSelect?.(null);
      return;
    }
    c.active = infos[0].l;
    if (infos.length === 1) {
      cbs.onSelect?.({ ...infos[0].info, file: infos[0].l.name });
      return;
    }
    let totalCount = 0, tris = 0, lines = 0;
    const allHandles: string[] = [];
    for (const { info } of infos) {
      totalCount += info.count ?? 1;
      tris += info.triangles;
      lines += info.lines;
      if (info.handles?.length) allHandles.push(...info.handles);
      else if (info.handle) allHandles.push(info.handle);
    }
    cbs.onSelect?.({
      ...infos[0].info,
      handle: `${totalCount} đối tượng`,
      name: 'Nhiều đối tượng',
      triangles: tris,
      lines,
      count: totalCount,
      handles: allHandles,
      file: `${infos.length} mô hình`,
    });
  };

  const selectIn = (l: LayerState | null, id: number | null) => {
    const c = getCtx();
    if (!c) return;
    for (const other of c.layers.values()) if (other !== l) other.selection.select(null);
    c.active = l && id != null ? l : null;
    if (l) l.selection.select(id);
    reportSelection();
  };

  const selectManyIn = (l: LayerState | null, ids: Iterable<number>) => {
    const c = getCtx();
    if (!c) return;
    for (const other of c.layers.values()) if (other !== l) other.selection.select(null);
    const arr = [...ids];
    c.active = l && arr.length > 0 ? l : null;
    if (l) l.selection.selectMany(arr, false);
    reportSelection();
  };

  const toggleIn = (l: LayerState, id: number) => {
    l.selection.toggle(id);
    reportSelection();
  };

  return { reportHidden, reportSelection, selectIn, selectManyIn, toggleIn };
}
