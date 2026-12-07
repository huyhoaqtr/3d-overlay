import * as THREE from 'three';
import type { NavCommand } from '../types/nav';
import type { ViewerContext } from './types';

/**
 * Gán nút chuột / cảm ứng của OrbitControls và con trỏ theo công cụ đang chọn (Orbit / Pan / Zoom / Measure…).
 * Chuột phải luôn pan ở mọi chế độ; cảm ứng 2 ngón vẫn zoom + pan.
 */
export function applyNavMode(c: ViewerContext, navCommand: NavCommand, firstPerson: boolean, modifyNav: 'orbit' | 'pan' | 'zoom' = 'orbit') {
  const nav = navCommand === 'modify' ? modifyNav : navCommand;
  if (nav === 'pan') {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  } else if (nav === 'zoom') {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.DOLLY, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.controls.touches = { ONE: THREE.TOUCH.DOLLY_PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  } else {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  }
  if (navCommand === 'measure') {
    c.measure.activate();
  } else {
    c.measure.deactivate();
  }
  c.modify.setActive(navCommand === 'modify');
  c.cursors.setMode(nav, firstPerson);
  // Zoom chuột con lăn luôn dùng chung được
  c.controls.enableZoom = true;
}
