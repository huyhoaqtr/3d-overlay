/** Công cụ điều hướng / thao tác đang chọn trong khung nhìn. */
export type NavCommand = 'orbit' | 'pan' | 'zoom' | 'measure' | 'section' | 'explode' | 'view' | 'markup' | 'modify';

/** Trục của mặt phẳng cắt (null = tắt). */
export type SectionType = 'x' | 'y' | 'z' | null;
