export type MarkupTool =
  | 'pan'
  | 'orbit'
  | 'select'
  | 'pen'
  | 'text'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'cloud'
  | 'image';

export type MarkupLineType = 'solid' | 'dashdot' | 'dashed';

export interface MarkupPoint {
  /** Toạ độ chuẩn hoá 0..1 theo chiều rộng / cao viewport */
  x: number;
  y: number;
}

export interface MarkupStyle {
  color: string;
  /** Bề dày nét (px): 1.5 (XS), 2.5 (S), 4 (M), 6 (L), 9 (XL) */
  width: number;
  lineType: MarkupLineType;
}

export interface MarkupItem {
  id: string;
  kind: 'pen' | 'text' | 'arrow' | 'rect' | 'ellipse' | 'cloud' | 'image';
  style: MarkupStyle;
  /** Dùng cho 'pen': danh sách điểm */
  points?: MarkupPoint[];
  /** Dùng cho 'arrow', 'rect', 'ellipse', 'cloud', 'image': điểm đầu & điểm cuối */
  start?: MarkupPoint;
  end?: MarkupPoint;
  /** Dùng cho 'text' */
  text?: string;
  /** Dùng cho 'image' (data URL) */
  src?: string;
}

export const MARKUP_WIDTH_STEPS = [
  { label: 'XS', px: 1.5 },
  { label: 'S', px: 2.5 },
  { label: 'M', px: 4 },
  { label: 'L', px: 6 },
  { label: 'XL', px: 9 },
] as const;

export const MARKUP_BASIC_COLORS = [
  '#ff0000',
  '#ff8000',
  '#ffe600',
  '#00e600',
  '#0000ff',
  '#6600ff',
  '#ff00ff',
  '#000000',
  '#ffffff',
] as const;
