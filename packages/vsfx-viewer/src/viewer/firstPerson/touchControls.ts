/**
 * Bộ điều khiển cảm ứng cho chế độ 1st Person trên điện thoại / máy tính bảng:
 *  - Góc dưới trái: Joystick ảo (kéo để đi tới/lùi/trái/phải liên tục theo mọi hướng).
 *  - Góc dưới phải: Lưới 2×2 đồng bộ 4 nút (cột trái: + / − tốc độ; cột phải: nâng / hạ độ cao).
 * Hỗ trợ đa điểm: tay trái giữ joystick đi bộ đồng thời tay phải vuốt màn hình xoay góc nhìn.
 */
export interface TouchControls {
  show(): void;
  hide(): void;
  /** vector di chuyển hiện tại từ joystick: x = ngang [-1..1], y = tiến/lùi [-1..1] */
  readonly move: { x: number; y: number };
  /** trạng thái giữ nút nâng/hạ độ cao */
  readonly up: boolean;
  readonly down: boolean;
  dispose(): void;
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0 || window.matchMedia?.('(pointer: coarse)').matches === true;
}

const ICONS = {
  up: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="6" x2="12" y2="18"/><line x1="6" y1="12" x2="18" y2="12"/></svg>',
  minus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="12" x2="18" y2="12"/></svg>',
};

export function createTouchControls(
  host: HTMLElement,
  onSpeedStep: (up: boolean) => void,
  onInput: () => void,
): TouchControls {
  let root: HTMLDivElement | null = null;
  const move = { x: 0, y: 0 };
  let up = false;
  let down = false;
  let joyPointerId: number | null = null;

  const show = () => {
    if (!isTouchDevice() || root) return;
    root = document.createElement('div');
    Object.assign(root.style, {
      position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '25',
      userSelect: 'none', WebkitUserSelect: 'none',
    } as Partial<CSSStyleDeclaration>);

    // ---- Joystick ảo (góc dưới trái, nằm trên BottomToolbar)
    const JOY_SIZE = 104, KNOB_SIZE = 38, MAX_R = (JOY_SIZE - KNOB_SIZE) / 2 + 6;
    const joy = document.createElement('div');
    Object.assign(joy.style, {
      position: 'absolute', left: '16px', bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))',
      width: `${JOY_SIZE}px`, height: `${JOY_SIZE}px`, borderRadius: '50%',
      background: 'color-mix(in srgb, var(--surface-toolbar) 72%, transparent)',
      border: '1px solid var(--border-strong)',
      boxShadow: 'var(--shadow-subbar), inset 0 0 0 1px rgba(255,255,255,0.08)',
      backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
      pointerEvents: 'auto', touchAction: 'none',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    } as Partial<CSSStyleDeclaration>);

    // Vòng định hướng mảnh + 4 chấm chỉ hướng
    joy.innerHTML = `<svg width="100%" height="100%" viewBox="0 0 104 104" style="position:absolute;inset:0;pointer-events:none;opacity:0.35">
      <circle cx="52" cy="52" r="30" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="3 4"/>
      <circle cx="52" cy="12" r="1.8" fill="currentColor"/><circle cx="52" cy="92" r="1.8" fill="currentColor"/>
      <circle cx="12" cy="52" r="1.8" fill="currentColor"/><circle cx="92" cy="52" r="1.8" fill="currentColor"/>
    </svg>`;
    joy.style.color = 'var(--text-main)';

    const knob = document.createElement('div');
    Object.assign(knob.style, {
      width: `${KNOB_SIZE}px`, height: `${KNOB_SIZE}px`, borderRadius: '50%',
      background: 'var(--surface-toolbar)',
      border: '2px solid var(--accent-color, #0696d7)',
      boxShadow: '0 3px 10px rgba(0,0,0,0.22)',
      pointerEvents: 'none',
      transform: 'translate(0px, 0px)', transition: 'transform 0.08s ease-out',
    } as Partial<CSSStyleDeclaration>);
    joy.appendChild(knob);

    const updateJoy = (clientX: number, clientY: number) => {
      const r = joy.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let dx = clientX - cx, dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > MAX_R) { dx = (dx / dist) * MAX_R; dy = (dy / dist) * MAX_R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // chuẩn hoá [-1..1] với deadzone nhỏ 12%
      const nx = dx / MAX_R, ny = -dy / MAX_R;
      move.x = Math.abs(nx) < 0.12 ? 0 : nx;
      move.y = Math.abs(ny) < 0.12 ? 0 : ny;
      onInput();
    };
    const resetJoy = () => {
      joyPointerId = null;
      move.x = 0; move.y = 0;
      knob.style.transition = 'transform 0.14s ease-out';
      knob.style.transform = 'translate(0px, 0px)';
    };
    joy.addEventListener('pointerdown', e => {
      e.stopPropagation();
      joyPointerId = e.pointerId;
      joy.setPointerCapture?.(e.pointerId);
      knob.style.transition = 'none';
      updateJoy(e.clientX, e.clientY);
    });
    joy.addEventListener('pointermove', e => {
      if (e.pointerId !== joyPointerId) return;
      e.stopPropagation();
      updateJoy(e.clientX, e.clientY);
    });
    joy.addEventListener('pointerup', e => { if (e.pointerId === joyPointerId) { e.stopPropagation(); resetJoy(); } });
    joy.addEventListener('pointercancel', e => { if (e.pointerId === joyPointerId) resetJoy(); });
    joy.addEventListener('lostpointercapture', e => { if (e.pointerId === joyPointerId) resetJoy(); });

    // ---- Lưới 2×2 đồng bộ 4 nút ở góc dưới phải (cột trái: + / − tốc độ; cột phải: ▲ / ▼ độ cao)
    const pad = document.createElement('div');
    Object.assign(pad.style, {
      position: 'absolute', right: '16px', bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))',
      display: 'grid', gridTemplateColumns: 'repeat(2, 42px)', gridTemplateRows: 'repeat(2, 42px)',
      gap: '8px', pointerEvents: 'none',
    } as Partial<CSSStyleDeclaration>);

    const baseBg = 'color-mix(in srgb, var(--surface-toolbar) 86%, transparent)';
    const makeBtn = (svg: string, title: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.title = title;
      b.innerHTML = svg;
      Object.assign(b.style, {
        width: '42px', height: '42px', borderRadius: '11px', padding: '0',
        color: 'var(--text-main)', background: baseBg,
        border: '1px solid var(--border-strong)', boxShadow: 'var(--shadow-subbar)',
        backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
        pointerEvents: 'auto', touchAction: 'none', cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        transition: 'transform 0.08s ease, background-color 0.1s ease, color 0.1s ease',
      } as Partial<CSSStyleDeclaration>);
      return b;
    };

    const setPressed = (btn: HTMLButtonElement, active: boolean) => {
      btn.style.background = active ? 'var(--accent-color, #0696d7)' : baseBg;
      btn.style.color = active ? '#fff' : 'var(--text-main)';
      btn.style.transform = active ? 'scale(0.94)' : 'scale(1)';
    };

    const bindHold = (btn: HTMLButtonElement, setVal: (v: boolean) => void) => {
      let pid: number | null = null;
      const start = (e: PointerEvent) => {
        e.stopPropagation();
        pid = e.pointerId;
        btn.setPointerCapture?.(e.pointerId);
        setVal(true);
        setPressed(btn, true);
        onInput();
      };
      const end = (e: PointerEvent) => {
        if (pid !== null && e.pointerId !== pid) return;
        e.stopPropagation();
        pid = null;
        setVal(false);
        setPressed(btn, false);
      };
      btn.addEventListener('pointerdown', start);
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', end);
      btn.addEventListener('lostpointercapture', end);
    };

    const bindTap = (btn: HTMLButtonElement, onTap: () => void) => {
      let pid: number | null = null;
      btn.addEventListener('pointerdown', e => {
        e.stopPropagation();
        pid = e.pointerId;
        btn.setPointerCapture?.(e.pointerId);
        setPressed(btn, true);
      });
      const release = (e: PointerEvent, fire: boolean) => {
        if (pid !== null && e.pointerId !== pid) return;
        e.stopPropagation();
        pid = null;
        setPressed(btn, false);
        if (fire) onTap();
      };
      btn.addEventListener('pointerup', e => release(e, true));
      btn.addEventListener('pointercancel', e => release(e, false));
    };

    // Hàng 1: + (tốc độ) | ▲ (lên cao)
    // Hàng 2: − (tốc độ) | ▼ (xuống thấp)
    const btnFast = makeBtn(ICONS.plus, 'Tăng tốc độ đi');
    const btnUp = makeBtn(ICONS.up, 'Nâng độ cao mắt');
    const btnSlow = makeBtn(ICONS.minus, 'Giảm tốc độ đi');
    const btnDown = makeBtn(ICONS.down, 'Hạ độ cao mắt');

    bindTap(btnFast, () => onSpeedStep(true));
    bindTap(btnSlow, () => onSpeedStep(false));
    bindHold(btnUp, v => { up = v; });
    bindHold(btnDown, v => { down = v; });

    pad.append(btnFast, btnUp, btnSlow, btnDown);
    root.append(joy, pad);
    host.appendChild(root);
  };

  const hide = () => {
    joyPointerId = null;
    move.x = 0; move.y = 0;
    up = false; down = false;
    root?.remove();
    root = null;
  };

  return {
    show,
    hide,
    get move() { return move; },
    get up() { return up; },
    get down() { return down; },
    dispose: hide,
  };
}
