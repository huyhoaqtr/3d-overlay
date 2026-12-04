/** Nhãn tạm thời (mờ dần sau ~1.3 s) báo tốc độ đi khi bấm +/−. */
export function createSpeedToast(host: HTMLElement) {
  let el: HTMLDivElement | null = null;
  let timer: number | null = null;

  const show = (text: string) => {
    if (!el) {
      el = document.createElement('div');
      Object.assign(el.style, {
        position: 'absolute', left: '50%', top: '14px', transform: 'translateX(-50%)', zIndex: '35',
        padding: '5px 12px', borderRadius: '6px', font: '600 12px/1.3 sans-serif', pointerEvents: 'none',
        background: 'var(--surface-toolbar)', color: 'var(--text-main)', border: '1px solid var(--border-color)',
        boxShadow: 'var(--shadow-subbar)', transition: 'opacity 0.25s',
      } as Partial<CSSStyleDeclaration>);
      host.appendChild(el);
    }
    el.textContent = text;
    el.style.opacity = '1';
    if (timer != null) clearTimeout(timer);
    timer = window.setTimeout(() => { if (el) el.style.opacity = '0'; }, 1300);
  };

  /** ẩn ngay (khi thoát 1st Person) */
  const hide = () => { if (el) el.style.opacity = '0'; };

  const dispose = () => {
    if (timer != null) clearTimeout(timer);
    timer = null;
    el?.remove();
    el = null;
  };

  return { show, hide, dispose };
}
