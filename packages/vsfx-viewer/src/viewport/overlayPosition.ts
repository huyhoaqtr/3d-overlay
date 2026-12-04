/** Góc khung nhìn mà một lớp phủ (ViewCube, đồng hồ FPS, hệ trục XYZ) bám vào. */
export type OverlayCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/**
 * Vị trí lớp phủ: bám vào góc `corner`, cách cạnh trái/phải `x` px và cạnh trên/dưới `y` px (px CSS).
 * Trường nào bỏ trống thì lấy giá trị mặc định của lớp phủ đó.
 */
export interface OverlayPosition {
  corner?: OverlayCorner;
  /** khoảng cách tới cạnh trái (góc *-left) hoặc cạnh phải (góc *-right), px */
  x?: number;
  /** khoảng cách tới cạnh trên (góc top-*) hoặc cạnh dưới (góc bottom-*), px */
  y?: number;
}

export type ResolvedOverlayPosition = Required<OverlayPosition>;

/** ghép vị trí người dùng truyền với mặc định (bỏ qua giá trị không phải số hữu hạn) */
export function resolveOverlayPosition(pos: OverlayPosition | null | undefined, def: ResolvedOverlayPosition): ResolvedOverlayPosition {
  const num = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return { corner: pos?.corner ?? def.corner, x: num(pos?.x, def.x), y: num(pos?.y, def.y) };
}

/**
 * Góc trên-trái (px CSS, gốc ở góc trên-trái khung nhìn `vw`×`vh`) của ô `w`×`h` đặt theo `p`.
 * WebGL dùng gốc dưới-trái: `glY = vh - top - h`.
 */
export function overlayTopLeft(p: ResolvedOverlayPosition, vw: number, vh: number, w: number, h: number): [number, number] {
  const left = p.corner.endsWith('left') ? p.x : vw - p.x - w;
  const top = p.corner.startsWith('top') ? p.y : vh - p.y - h;
  return [left, top];
}
