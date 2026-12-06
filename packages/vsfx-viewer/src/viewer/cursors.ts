import type { MarkupTool } from '../types/markup';
import type { NavCommand } from '../types/nav';

/**
 * Phong cách con trỏ chuẩn Autodesk Viewer trên khung 32×32 (tỉ lệ 1:1 với buffer con trỏ hệ điều hành, không nhoè):
 *  - Mọi công cụ trỏ/chọn đều có tam giác vuông nhỏ ở góc trên-trái (hotspot tại đỉnh (2, 2)) để click/bắt điểm chính xác tuyệt đối,
 *    nhường toàn bộ vùng [7..29, 7..28] cho biểu tượng chế độ kích thước lớn, rõ nét.
 *  - Biểu tượng nền trắng (#ffffff), viền đen sắc (#111111) kèm hào quang trắng mờ bên ngoài để nổi bật trên cả nền sáng lẫn nền tối.
 */
const INK = '#111111';
const FILL = '#ffffff';
const ACTIVE_FILL = '#dff3fc';
const ACCENT = '#0696d7';

function svgCursor(body: string, hx = 2, hy = 2, fallback = 'default'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hx} ${hy}, ${fallback}`;
}

/** Vẽ một hình khép kín theo chuẩn Autodesk: hào quang trắng ngoài -> nền trắng (hoặc màu) -> viền đen sắc nét. */
function outlinedPath(d: string, fill = FILL, strokeWidth = 1.45): string {
  return (
    `<path d="${d}" stroke="${FILL}" stroke-width="${(strokeWidth + 1.8).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/** Tam giác vuông chỉ điểm đặc trưng của Autodesk Viewer ở góc trên-trái — hotspot đặt đúng tại mũi (2, 2). */
const HOTSPOT_CORNER =
  `<path d="M2 2H8L2 8Z" stroke="${FILL}" stroke-width="2.8" stroke-linejoin="round"/>` +
  `<path d="M2 2H8L2 8Z" fill="${FILL}" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`;

/** Đặt biểu tượng công cụ sát lại gần tam giác chỉ điểm (hotspot) ở góc trên-trái, giữ tam giác nổi lên trên. */
function withCorner(body: string, dx = -3, dy = -3): string {
  return `<g transform="translate(${dx} ${dy})">${body}</g>${HOTSPOT_CORNER}`;
}

/** Vòng dải lụa 3D xoay ngang kèm đầu mũi tên phía trước (mẫu Orbit của Autodesk Viewer). */
const ORBIT_RIBBON_PATH =
  'M7.4 19.5A11.5 5.4 0 1 1 18.2 21.5L18.2 24.8L12.5 19.8L18.2 15.2L18.2 18.5A7.6 2.4 0 1 0 10.5 17.7Z';

/** Mũi tên đôi phối cảnh 3D xa-nhỏ gần-to (mẫu Zoom của Autodesk Viewer). */
const ZOOM_PERSP_PATH =
  'M17 4.2L22.8 9.2H19.8L21.6 17.5H26.8L17 26.2L7.2 17.5H12.4L14.2 9.2H11.2Z';

/** Bàn tay mở nghiêng nhẹ (mẫu Pan của Autodesk Viewer). */
const PAN_OPEN_HAND =
  `<g transform="rotate(-14 18 18)">` +
  outlinedPath(
    'M12.6 19.8V11A1.5 1.5 0 0 1 15.6 11V9.7A1.5 1.5 0 0 1 18.6 9.7V10.7A1.5 1.5 0 0 1 21.6 10.7V12.6A1.4 1.4 0 0 1 24.4 12.6V20.2C24.4 23.8 21.8 26.2 18.2 26.2H16C13.4 26.2 11.5 24.6 9.4 21.5L8.2 19.7A1.4 1.4 0 0 1 10.5 18.1Z',
  ) +
  `<path d="M15.6 11V16.8M18.6 10.7V16.8M21.6 12.6V17.2" stroke="${INK}" stroke-width="1.3" stroke-linecap="round"/>` +
  `</g>`;

/** Bàn tay nắm lại khi đang kéo Pan. */
const PAN_GRAB_HAND =
  `<g transform="rotate(-10 18 18)">` +
  outlinedPath(
    'M11.8 19.5V15.2A1.55 1.55 0 0 1 14.9 15.2V14.4A1.55 1.55 0 0 1 18 14.4V14.8A1.55 1.55 0 0 1 21.1 14.8V15.8A1.45 1.45 0 0 1 24 15.8V20.4C24 23.6 21.5 25.8 18 25.8H15.6C12.8 25.8 10.8 23.8 10.4 20.6A1.5 1.5 0 0 1 11.8 19.5Z',
    ACTIVE_FILL,
  ) +
  `<path d="M14.9 15.2V18.2M18 14.8V18.2M21.1 15.8V18.5M10.9 19.8C12.6 18.5 15.1 18.5 16.8 19.5" stroke="${INK}" stroke-width="1.3" stroke-linecap="round"/>` +
  `</g>`;

/** Bộ con trỏ chuẩn phong cách Autodesk Viewer cho mọi chế độ của khung nhìn. */
export const VIEWER_CURSORS = {
  /** Orbit (chờ): tam giác mũi nhọn + vòng dải xoay 3D ngang */
  orbit: svgCursor(withCorner(outlinedPath(ORBIT_RIBBON_PATH, FILL)), 2, 2, 'default'),

  /** Orbit (đang kéo xoay): dải xoay 3D sáng xanh phản hồi thao tác giữ chuột */
  orbitActive: svgCursor(withCorner(outlinedPath(ORBIT_RIBBON_PATH, ACTIVE_FILL)), 2, 2, 'grabbing'),

  /** Pan (chờ): tam giác mũi nhọn + bàn tay mở */
  pan: svgCursor(withCorner(PAN_OPEN_HAND), 2, 2, 'grab'),

  /** Pan (đang kéo trượt): tam giác mũi nhọn + bàn tay nắm */
  panActive: svgCursor(withCorner(PAN_GRAB_HAND), 2, 2, 'grabbing'),

  /** Zoom (chờ): tam giác mũi nhọn + mũi tên đôi phối cảnh 3D */
  zoom: svgCursor(withCorner(outlinedPath(ZOOM_PERSP_PATH, FILL), -2.5, -2), 2, 2, 'zoom-in'),

  /** Zoom In (đang phóng tới): nhấn màu xanh nửa mũi tên tiến vào xa */
  zoomIn: svgCursor(
    withCorner(
      outlinedPath(ZOOM_PERSP_PATH, FILL) +
        `<path d="M17 5.3L20.8 8.6H18.9L19.6 13H14.4L15.1 8.6H13.2Z" fill="${ACTIVE_FILL}"/>` +
        outlinedPath(ZOOM_PERSP_PATH, 'none'),
      -2.5,
      -2,
    ),
    2,
    2,
    'zoom-in',
  ),

  /** Zoom Out (đang thu lùi): nhấn màu xanh nửa mũi tên lùi về gần */
  zoomOut: svgCursor(
    withCorner(
      outlinedPath(ZOOM_PERSP_PATH, FILL) +
        `<path d="M13.5 14H20.5L21.3 18.1H24.9L17 25L9.1 18.1H12.7Z" fill="${ACTIVE_FILL}"/>` +
        outlinedPath(ZOOM_PERSP_PATH, 'none'),
      -2.5,
      -2,
    ),
    2,
    2,
    'zoom-out',
  ),

  /** Measure (thước đo): tam giác mũi nhọn + thanh kích thước |———| + thước kẻ 4 vạch chia */
  measure: svgCursor(
    withCorner(
      `<path d="M8 10V15.4M28 10V15.4M8 12.7H28" stroke="${FILL}" stroke-width="3.3" stroke-linecap="round"/>` +
        `<path d="M8 10V15.4M28 10V15.4M8 12.7H28" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>` +
        `<rect x="8" y="18.2" width="20" height="7.8" rx="0.6" stroke="${FILL}" stroke-width="3.2" stroke-linejoin="round"/>` +
        `<rect x="8" y="18.2" width="20" height="7.8" rx="0.6" fill="${FILL}" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>` +
        `<path d="M12 18.5V21.8M16 18.5V21.8M20 18.5V21.8M24 18.5V21.8" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`,
    ),
    2,
    2,
    'crosshair',
  ),

  /** 1st Person (đi bộ BimWalk): tam giác mũi nhọn + hình người bước đi nền trắng viền đen + mũi tên hướng nhìn */
  firstPerson: svgCursor(
    withCorner(
      `<circle cx="16.5" cy="8.6" r="2.5" stroke="${FILL}" stroke-width="3"/>` +
        `<circle cx="16.5" cy="8.6" r="2.5" fill="${FILL}" stroke="${INK}" stroke-width="1.4"/>` +
        outlinedPath(
          'M14.2 12.6H18.8L22.2 16.5L20.6 18L18.4 15.6L17.9 19.2L21.2 26.2L18.9 27.1L16.2 21.2L13.6 27.1L11.4 26.1L14.3 19.2L14.6 15.6L12.3 18.1L10.7 16.6Z',
          FILL,
          1.35,
        ) +
        `<path d="M24 12.5L27.5 15.5L24 18.5" stroke="${FILL}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M24 12.5L27.5 15.5L24 18.5" stroke="${INK}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    ),
    2,
    2,
    'grab',
  ),

  /** 1st Person (đang giữ chuột quay đầu): tâm ngắm mắt nhìn 4 hướng nền trắng viền đen */
  firstPersonLook: svgCursor(
    outlinedPath('M16 3.5L19.4 7.4H12.6ZM16 28.5L19.4 24.6H12.6ZM3.5 16L7.4 12.6V19.4ZM28.5 16L24.6 12.6V19.4Z', ACTIVE_FILL, 1.35) +
      outlinedPath('M9.5 16C11.2 12.7 13.5 11.2 16 11.2C18.5 11.2 20.8 12.7 22.5 16C20.8 19.3 18.5 20.8 16 20.8C13.5 20.8 11.2 19.3 9.5 16Z', FILL, 1.45) +
      `<circle cx="16" cy="16" r="2.3" fill="${INK}"/>`,
    16,
    16,
    'grabbing',
  ),

  /** Section / Cutting (mặt cắt): tam giác mũi nhọn + khối hộp 3D bị tấm mặt phẳng cắt ngang */
  section: svgCursor(
    withCorner(
      outlinedPath('M11 13.2L18.5 9.2L26 13.2V22.8L18.5 26.8L11 22.8Z', FILL, 1.4) +
        `<path d="M11 13.2L18.5 17.2L26 13.2M18.5 17.2V26.8" stroke="${INK}" stroke-width="1.25" stroke-linejoin="round"/>` +
        outlinedPath('M8.2 18L15.5 14.2L28.8 18L21.5 21.8Z', ACTIVE_FILL, 1.4),
    ),
    2,
    2,
    'default',
  ),

  /** Modify Move: tam giác mũi nhọn + mũi tên 4 hướng */
  modifyMove: svgCursor(
    withCorner(
      outlinedPath(
        'M18 7.5L21 10.8H19.1V15.9H24.2V14L27.5 17L24.2 20V18.1H19.1V23.2H21L18 26.5L15 23.2H16.9V18.1H11.8V20L8.5 17L11.8 14V15.9H16.9V10.8H15Z',
        FILL,
        1.3,
      ),
    ),
    2,
    2,
    'move',
  ),

  /** Modify Rotate: tam giác mũi nhọn + mũi tên xoay tròn */
  modifyRotate: svgCursor(
    withCorner(
      outlinedPath(
        'M25.5 12.2A8.5 8.5 0 1 0 26.2 18.8L24.1 18.1A6.3 6.3 0 1 1 23.6 13.8L21.2 14.6L26.8 16.5L27.4 10.6Z',
        FILL,
        1.3,
      ),
    ),
    2,
    2,
    'grab',
  ),

  /** Modify Scale: tam giác mũi nhọn + ô vuông & mũi tên phóng to chéo */
  modifyScale: svgCursor(
    withCorner(
      outlinedPath('M9.5 17.5H17.5V25.5H9.5Z', FILL, 1.35) +
        outlinedPath('M18.5 15.5L23.5 10.5L21.5 8.5H27.5V14.5L25.5 12.5L20.5 17.5Z', ACTIVE_FILL, 1.3),
    ),
    2,
    2,
    'nwse-resize',
  ),

  /** Section Move: rê/kéo mũi tên đẩy mặt phẳng cắt (mũi tên khối 2 đầu + đường mặt cắt ngang) */
  sectionMove: svgCursor(
    `<path d="M5 16H27" stroke="${FILL}" stroke-width="3.6" stroke-linecap="round"/>` +
      `<path d="M5 16H27" stroke="${INK}" stroke-width="1.6" stroke-dasharray="3 2.5" stroke-linecap="round"/>` +
      outlinedPath(
        'M16 3.5L21.2 8.8H18V23.2H21.2L16 28.5L10.8 23.2H14V8.8H10.8Z',
        ACTIVE_FILL,
        1.45,
      ),
    16,
    16,
    'ns-resize',
  ),

  /** Section Rotate: rê/kéo cung xoay mặt phẳng cắt (dải cung tròn trắng viền đen 2 đầu mũi tên) */
  sectionRotate: svgCursor(
    outlinedPath(
      'M8.2 10.6A9.8 9.8 0 1 1 10.6 23.8L12.6 21.8L6.8 21.6L7 27.4L9 25.4A12 12 0 1 0 6.4 9L4.4 7L4.6 12.8L10.4 12.6Z',
      ACTIVE_FILL,
      1.35,
    ) +
      `<circle cx="16" cy="16" r="2.2" fill="${FILL}" stroke="${INK}" stroke-width="1.4"/>`,
    16,
    16,
    'grab',
  ),

  /** Explode (bung tách mô hình): tam giác mũi nhọn + 4 khối vuông nền trắng viền đen tách rời 4 góc */
  explode: svgCursor(
    withCorner(
      outlinedPath('M9.5 9.5H16.2V16.2H9.5ZM20.3 9.5H27V16.2H20.3ZM9.5 20.3H16.2V27H9.5ZM20.3 20.3H27V27H20.3Z', FILL, 1.4),
    ),
    2,
    2,
    'default',
  ),

  /** Shift + kéo khoanh vùng chọn: tam giác mũi nhọn + khung chữ nhật nét đứt kèm 4 chốt góc trắng */
  boxSelect: svgCursor(
    withCorner(
      `<rect x="10" y="10" width="18" height="16" stroke="${FILL}" stroke-width="3.2"/>` +
        `<rect x="10" y="10" width="18" height="16" fill="rgba(255,255,255,0.12)" stroke="${INK}" stroke-width="1.45" stroke-dasharray="3.2 2.2"/>` +
        outlinedPath('M8.5 8.5H11.8V11.8H8.5ZM26.2 8.5H29.5V11.8H26.2ZM8.5 24.2H11.8V27.5H8.5ZM26.2 24.2H29.5V27.5H26.2Z', FILL, 1.25),
    ),
    2,
    2,
    'crosshair',
  ),

  /** Markup mặc định: tam giác mũi nhọn + cây bút vẽ nền trắng viền đen */
  markup: svgCursor(
    withCorner(
      outlinedPath('M9.5 26.5L11.2 20.6L21.8 10L26 14.2L15.4 24.8Z', FILL, 1.4) +
        `<path d="M11.2 20.6L15.4 24.8M19.5 12.3L23.7 16.5" stroke="${INK}" stroke-width="1.3"/>`,
    ),
    2,
    2,
    'crosshair',
  ),
} as const;

const markupCursorCache = new Map<string, string>();

function normalizeHex(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return m ? `#${m[1].toLowerCase()}` : ACCENT;
}

/**
 * Con trỏ Markup đồng bộ phong cách Autodesk Viewer:
 *  - Tam giác mũi nhọn ở (2, 2) để đặt bút / kéo khung chính xác ngay tại đỉnh con trỏ.
 *  - Biểu tượng công cụ nền trắng viền đen rõ nét bên dưới-phải, nhấn điểm màu theo màu nét đang chọn.
 */
export function getMarkupCursor(tool: MarkupTool, strokeColor = ACCENT): string {
  if (tool === 'pan') return VIEWER_CURSORS.pan;
  if (tool === 'orbit') return VIEWER_CURSORS.orbit;

  const col = normalizeHex(strokeColor);
  const key = `${tool}:${col}`;
  const cached = markupCursorCache.get(key);
  if (cached) return cached;

  let res: string;

  if (tool === 'select') {
    res = svgCursor(
      withCorner(
        `<rect x="9.5" y="10" width="17.5" height="15.5" stroke="${FILL}" stroke-width="3.2"/>` +
          `<rect x="9.5" y="10" width="17.5" height="15.5" stroke="${INK}" stroke-width="1.45" stroke-dasharray="3.2 2.2"/>`,
      ),
      2,
      2,
      'default',
    );
  } else if (tool === 'pen') {
    res = svgCursor(
      withCorner(
        outlinedPath('M9.5 26.5L11.3 20.4L22 9.7L26.3 14L15.6 24.7Z', FILL, 1.4) +
          `<path d="M9.5 26.5L11.3 20.4L15.6 24.7Z" fill="${col}" stroke="${INK}" stroke-width="1.35" stroke-linejoin="round"/>` +
          `<path d="M19.7 12L24 16.3L26.3 14L22 9.7Z" fill="${col}" stroke="${INK}" stroke-width="1.35" stroke-linejoin="round"/>`,
      ),
      2,
      2,
      'crosshair',
    );
  } else if (tool === 'text') {
    res = svgCursor(
      withCorner(
        outlinedPath('M10 9.5H26.5V14H24V12.3H19.7V23.7H22V26.2H14.5V23.7H16.8V12.3H12.5V14H10Z', FILL, 1.4),
      ),
      2,
      2,
      'text',
    );
  } else if (tool === 'arrow') {
    res = svgCursor(
      withCorner(
        outlinedPath('M26.5 9.5L26.5 19.2L23.7 16.4L13.4 26.7L10.6 23.9L20.9 13.6L18.1 10.8Z', FILL, 1.4),
      ),
      2,
      2,
      'crosshair',
    );
  } else if (tool === 'rect') {
    res = svgCursor(
      withCorner(
        outlinedPath('M9.5 11H27.5V26H9.5ZM12.5 14V23H24.5V14Z', FILL, 1.35),
      ),
      2,
      2,
      'crosshair',
    );
  } else if (tool === 'ellipse') {
    res = svgCursor(
      withCorner(
        outlinedPath(
          'M18.5 10.5A9.2 7.8 0 1 1 18.49 10.5ZM18.5 13.4A6.2 4.9 0 1 0 18.51 13.4Z',
          FILL,
          1.35,
        ),
      ),
      2,
      2,
      'crosshair',
    );
  } else {
    // 'cloud' | 'image'
    res = svgCursor(
      withCorner(
        outlinedPath(
          'M12.5 25.2A3.6 3.6 0 0 1 11.8 18.1A5 5 0 0 1 21.4 15.8A4.1 4.1 0 0 1 23.2 25.2Z',
          FILL,
          1.4,
        ),
      ),
      2,
      2,
      'crosshair',
    );
  }

  markupCursorCache.set(key, res);
  return res;
}

export type ActiveDragCursor = 'orbit' | 'pan' | 'zoom' | 'zoom-in' | 'zoom-out' | null;
export type SectionHandleCursor = 'arrow' | 'rotU' | 'rotV' | null;
export type ModifyCursorMode = 'translate' | 'rotate' | 'scale' | null;
export type ModifyGizmoCursor = 'hover' | 'drag' | null;

export interface CursorManager {
  setMode(navCommand: NavCommand, firstPerson: boolean): void;
  setModifyMode(mode: ModifyCursorMode): void;
  setModifyGizmo(state: ModifyGizmoCursor): void;
  setFirstPerson(on: boolean): void;
  setCubeHover(hover: boolean): void;
  setSectionHandle(handle: SectionHandleCursor): void;
  setBoxSelecting(active: boolean): void;
  setFpLooking(active: boolean): void;
  setActiveDrag(drag: ActiveDragCursor): void;
  refresh(): void;
}

/** Quản lý tập trung con trỏ trên canvas theo độ ưu tiên (tay nắm mặt cắt > kéo/khoanh vùng > ViewCube > công cụ đang bật). */
export function createCursorManager(dom: HTMLElement): CursorManager {
  let navCommand: NavCommand = 'orbit';
  let firstPerson = false;
  let modifyMode: ModifyCursorMode = null;
  let modifyGizmo: ModifyGizmoCursor = null;
  let cubeHover = false;
  let sectionHandle: SectionHandleCursor = null;
  let boxSelecting = false;
  let fpLooking = false;
  let activeDrag: ActiveDragCursor = null;
  let applied = '';

  const resolve = (): string => {
    if (sectionHandle === 'arrow') return VIEWER_CURSORS.sectionMove;
    if (sectionHandle === 'rotU' || sectionHandle === 'rotV') return VIEWER_CURSORS.sectionRotate;
    if (boxSelecting) return VIEWER_CURSORS.boxSelect;
    if (fpLooking) return VIEWER_CURSORS.firstPersonLook;
    if (activeDrag === 'orbit') return VIEWER_CURSORS.orbitActive;
    if (activeDrag === 'pan') return VIEWER_CURSORS.panActive;
    if (activeDrag === 'zoom-in') return VIEWER_CURSORS.zoomIn;
    if (activeDrag === 'zoom-out') return VIEWER_CURSORS.zoomOut;
    if (activeDrag === 'zoom') return VIEWER_CURSORS.zoom;
    if (modifyGizmo === 'drag') return 'grabbing';
    if (modifyGizmo === 'hover') return 'grab';
    if (cubeHover) return 'pointer';
    if (modifyMode === 'translate') return VIEWER_CURSORS.modifyMove;
    if (modifyMode === 'rotate') return VIEWER_CURSORS.modifyRotate;
    if (modifyMode === 'scale') return VIEWER_CURSORS.modifyScale;
    if (navCommand === 'measure') return VIEWER_CURSORS.measure;
    if (firstPerson) return VIEWER_CURSORS.firstPerson;
    switch (navCommand) {
      case 'pan': return VIEWER_CURSORS.pan;
      case 'zoom': return VIEWER_CURSORS.zoom;
      case 'section': return VIEWER_CURSORS.section;
      case 'explode': return VIEWER_CURSORS.explode;
      case 'markup': return VIEWER_CURSORS.markup;
      case 'orbit':
      case 'view':
      default:
        return VIEWER_CURSORS.orbit;
    }
  };

  const sync = () => {
    const next = resolve();
    if (next !== applied) {
      applied = next;
      dom.style.cursor = next;
    }
  };

  return {
    setMode(cmd, fp) {
      navCommand = cmd;
      firstPerson = fp;
      sync();
    },
    setModifyMode(mode) {
      if (modifyMode === mode) return;
      modifyMode = mode;
      sync();
    },
    setModifyGizmo(state) {
      if (modifyGizmo === state) return;
      modifyGizmo = state;
      sync();
    },
    setFirstPerson(on) {
      firstPerson = on;
      if (!on) fpLooking = false;
      sync();
    },
    setCubeHover(hover) {
      if (cubeHover === hover) return;
      cubeHover = hover;
      sync();
    },
    setSectionHandle(handle) {
      if (sectionHandle === handle) return;
      sectionHandle = handle;
      sync();
    },
    setBoxSelecting(active) {
      if (boxSelecting === active) return;
      boxSelecting = active;
      sync();
    },
    setFpLooking(active) {
      if (fpLooking === active) return;
      fpLooking = active;
      sync();
    },
    setActiveDrag(drag) {
      if (activeDrag === drag) return;
      activeDrag = drag;
      sync();
    },
    refresh() {
      applied = '';
      sync();
    },
  };
}
