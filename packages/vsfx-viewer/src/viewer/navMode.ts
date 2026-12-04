import * as THREE from 'three';
import type { NavCommand } from '../types/nav';
import type { ViewerContext } from './types';

/**
 * Gán nút chuột / cảm ứng của OrbitControls và con trỏ theo công cụ đang chọn (Orbit / Pan / Zoom / Measure…).
 * Chuột phải KHÔNG pan (chỉ pan khi bật lệnh Pan); cảm ứng 2 ngón vẫn zoom + pan.
 */
export function applyNavMode(c: ViewerContext, navCommand: NavCommand, firstPerson: boolean) {
  const dom = c.renderer.domElement;
  if (navCommand === 'pan') {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    dom.style.cursor = 'grab';
  } else if (navCommand === 'zoom') {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.DOLLY, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
    c.controls.touches = { ONE: THREE.TOUCH.DOLLY_PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    dom.style.cursor = 'zoom-in';
  } else if (navCommand === 'measure') {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
    c.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    dom.style.cursor = 'crosshair';
  } else {
    c.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
    c.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    dom.style.cursor = 'default';
  }
  if (firstPerson) {
    if (navCommand !== 'measure') dom.style.cursor = 'grab';
  }
  if (navCommand === 'measure') {
    c.measure.activate();
  } else {
    c.measure.deactivate();
  }
  // Zoom chuột con lăn luôn dùng chung được
  c.controls.enableZoom = true;
}
