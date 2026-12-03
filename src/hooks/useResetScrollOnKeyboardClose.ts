import { useEffect } from 'react';
/* Port từ smart_building_fe (src/hooks/use-reset-scroll-on-keyboard-close.ts): sửa dải trống ở đáy trên iPad sau khi bàn phím đóng.
 * Đi cùng phần CSS khoá cửa sổ trong styles.css (html/body/.app-container). */

/**
 * When to nudge after a signal that the keyboard (or an autofill sheet) may have closed. iOS keeps
 * moving the page for ~1 s (measured), so an early nudge can be undone: try early for a short gap,
 * and again until it has settled.
 */
const NUDGE_AT_MS = [150, 450, 900, 1600];
/** The nudge itself can make the viewport change; ignore those changes so it cannot loop. */
const QUIET_AFTER_NUDGE_MS = 800;
/**
 * With a field still focused, the keyboard is "closed" once the visual viewport is back to this
 * share of the tallest it has been at this width (measured on iPad: ~203 of 702 with the keyboard
 * up, 618+ without).
 */
const KEYBOARD_CLOSED_RATIO = 0.75;
/** A field just focused: the keyboard is still sliding up, so its height says nothing yet. */
const KEYBOARD_SETTLE_MS = 900;

const isTextField = (el: Element | null) =>
  !!el && (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable);

let nudging = false;
let touching = false;
let quietUntil = 0;
let focusedAt = 0;
let baselineWidth = 0;
let baselineHeight = 0;

/** The tallest the visual viewport has been at the current width (resets on rotation). */
function trackBaseline() {
  const vv = window.visualViewport;
  const height = Math.max(vv?.height ?? 0, window.innerHeight);
  if (window.innerWidth !== baselineWidth) {
    baselineWidth = window.innerWidth;
    baselineHeight = 0;
  }
  baselineHeight = Math.max(baselineHeight, height);
}

/** Focus is still in a field, but the soft keyboard is gone (picking an autofill suggestion). */
function keyboardClosedWhileFocused() {
  const vv = window.visualViewport;
  if (!vv || Date.now() - focusedAt < KEYBOARD_SETTLE_MS) return false;
  return vv.height >= baselineHeight * KEYBOARD_CLOSED_RATIO;
}

/**
 * Makes the window scrollable for a moment, scrolls it 1px and puts it back.
 *
 * Measured on iPad Chrome: after the keyboard closes, the page is left scrolled (`scrollY` 84) and
 * the viewport stays 84px short (`innerHeight` 618 instead of 702), so a blank strip shows at the
 * bottom. Setting `scrollTo(0, 0)` is not enough (iOS re-applies the offset, and the strip stays);
 * a real scroll that moves the document and returns makes WebKit recompute the viewport. The window
 * never scrolls in this app (the shell is a fixed box), so the spacer is what gives it room to move.
 */
function nudgeViewport() {
  // The attempts are close together: one must finish (spacer removed) before the next starts.
  if (nudging) return;
  nudging = true;
  const spacer = document.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  spacer.style.cssText =
    'position:absolute;top:0;left:0;width:1px;height:3000px;pointer-events:none';
  document.body.appendChild(spacer);
  window.scrollTo(0, 1);
  window.setTimeout(() => {
    window.scrollTo(0, 0);
    spacer.remove();
    nudging = false;
    quietUntil = Date.now() + QUIET_AFTER_NUDGE_MS;
  }, 100);
}

let timers: number[] = [];
const cancel = () => {
  timers.forEach((id) => window.clearTimeout(id));
  timers = [];
};

/** Runs the nudge chain (a new signal restarts it). Touch devices only. */
function schedule() {
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  cancel();
  for (const delay of NUDGE_AT_MS) {
    timers.push(
      window.setTimeout(() => {
        trackBaseline();
        // A finger is down: moving the page under it would fight the gesture. `touchend` retries.
        if (touching) return;
        // Still typing (keyboard up): iOS is allowed to scroll for the field, so leave it.
        if (!isTextField(document.activeElement) || keyboardClosedWhileFocused()) {
          nudgeViewport();
        }
      }, delay),
    );
  }
}

/**
 * Signing in swaps the form for the app: the focused field is removed from the page, which fires no
 * `focusout`, while the keyboard closes. The layout that appears runs the nudge chain once itself.
 */
export function useNudgeViewportOnMount() {
  useEffect(() => schedule(), []);
}

/**
 * iPadOS Chrome/Safari scroll the window to keep a focused input above the keyboard and do not
 * restore the viewport when it closes (see `nudgeViewport`). Once the keyboard is gone, nudge it.
 * Signals: a field losing focus, the viewport changing, the window or tab regaining focus, a field
 * changing. Choosing a suggestion from the keyboard's autofill bar closes the keyboard but leaves
 * the field focused, with no `focusout`; there the viewport height tells that the keyboard is gone.
 *
 * Touch devices only: with a mouse, blurring a field must not move the page.
 */
/**
 * Có khung cuộn nào (từ `el` lên tới body) còn cuộn được theo hướng ngón tay đang kéo không.
 * dx/dy = độ dời ngón tay từ lần touchmove trước (dy > 0: kéo xuống → nội dung cuộn lên).
 */
function canScroll(el: Element | null, dx: number, dy: number): boolean {
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable="true"]')) return true;
    const s = getComputedStyle(el);
    if (Math.abs(dy) >= Math.abs(dx)) {
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1) {
        if (dy > 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      }
    } else if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      if (dx > 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
    }
  }
  return false;
}

export function useResetScrollOnKeyboardClose() {
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) return;

    trackBaseline();

    // Chặn từ gốc: một ngón vuốt mà không khung cuộn nào trong app nhận (hoặc khung đã chạm mép)
    // thì iOS sẽ kéo cả trang rồi nudge mới kéo về — thấy "cuộn được rồi bị giật xuống".
    // Huỷ touchmove đó để trang không nhúc nhích. Hai ngón (pinch) để nguyên.
    let lastX = 0, lastY = 0;
    const onMoveStart = (e: TouchEvent) => {
      if (e.touches.length === 1) { lastX = e.touches[0].clientX; lastY = e.touches[0].clientY; }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !e.cancelable) return;
      const t = e.touches[0];
      const dx = t.clientX - lastX, dy = t.clientY - lastY;
      lastX = t.clientX; lastY = t.clientY;
      if (!canScroll(e.target as Element, dx, dy)) e.preventDefault();
    };
    document.addEventListener('touchstart', onMoveStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });

    const onFocusOut = () => schedule();
    const onFocusIn = () => {
      focusedAt = Date.now();
      cancel();
    };
    const onViewportResize = () => {
      if (nudging || Date.now() < quietUntil) return;
      schedule();
    };
    // The page panned by a gesture (a swipe that the app's own scrolling did not take) stays panned
    // after the finger lifts, whatever caused it: put it back, with or without a field involved.
    const panned = () => {
      const v = window.visualViewport;
      return window.scrollY > 0 || (!!v && v.offsetTop > 0 && v.scale <= 1.01);
    };
    const onTouchStart = () => {
      touching = true;
    };
    const onTouchEnd = () => {
      touching = false;
      if (panned()) schedule();
    };
    const onViewportScroll = () => {
      if (touching || nudging || Date.now() < quietUntil) return;
      if (panned()) schedule();
    };
    const onChange = () => schedule();
    const onWindowFocus = () => schedule();
    const onVisible = () => {
      if (document.visibilityState === 'visible') schedule();
    };

    const vv = window.visualViewport;
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('change', onChange);
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onVisible);
    vv?.addEventListener('resize', onViewportResize);
    vv?.addEventListener('scroll', onViewportScroll);
    return () => {
      cancel();
      document.removeEventListener('touchstart', onMoveStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('change', onChange);
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisible);
      vv?.removeEventListener('resize', onViewportResize);
      vv?.removeEventListener('scroll', onViewportScroll);
    };
  }, []);
}
