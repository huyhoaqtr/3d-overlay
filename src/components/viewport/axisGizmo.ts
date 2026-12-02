import * as THREE from 'three';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 156;
const CX = SIZE / 2;
const CY = SIZE / 2;
const AXIS_LEN = 54;
const LABEL_DIST = 68;

interface AxisDef {
  label: string;
  color: string;
  dir: THREE.Vector3;
}

// Hệ toạ độ BIM/file (Z lên -> Three.js +Y, file +Y -> Three.js -Z, file +X -> Three.js +X)
const AXES: AxisDef[] = [
  { label: 'X', color: '#ef4444', dir: new THREE.Vector3(1, 0, 0) },
  { label: 'Y', color: '#22c55e', dir: new THREE.Vector3(0, 0, -1) },
  { label: 'Z', color: '#3b82f6', dir: new THREE.Vector3(0, 1, 0) },
];

export interface AxisGizmo {
  syncToCamera(camera: THREE.Camera): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * Hiển thị hệ trục toạ độ mũi tên XYZ ở góc dưới-trái khung nhìn, tự xoay theo hướng camera.
 */
export function createAxisGizmo(container: HTMLElement): AxisGizmo {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
  svg.style.cssText =
    `position:absolute;left:16px;bottom:10px;width:${SIZE}px;height:${SIZE}px;` +
    'pointer-events:none;z-index:15;overflow:visible;';
  container.appendChild(svg);

  const invQuat = new THREE.Quaternion();
  const tmp = new THREE.Vector3();

  const items = AXES.map(def => {
    const g = document.createElementNS(SVG_NS, 'g');
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', `${CX}`);
    line.setAttribute('y1', `${CY}`);
    line.setAttribute('stroke', def.color);
    line.setAttribute('stroke-width', '3.2');
    line.setAttribute('stroke-linecap', 'round');

    const arrow = document.createElementNS(SVG_NS, 'polygon');
    arrow.setAttribute('fill', def.color);

    const text = document.createElementNS(SVG_NS, 'text');
    text.textContent = def.label;
    text.setAttribute('fill', def.color);
    text.setAttribute('font-size', '14');
    text.setAttribute('font-weight', '700');
    text.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');

    g.append(line, arrow, text);
    return { def, g, line, arrow, text, depth: 0 };
  });

  const originDot = document.createElementNS(SVG_NS, 'circle');
  originDot.setAttribute('cx', `${CX}`);
  originDot.setAttribute('cy', `${CY}`);
  originDot.setAttribute('r', '3.8');
  originDot.setAttribute('fill', '#64748b');

  const syncToCamera = (camera: THREE.Camera) => {
    invQuat.copy(camera.quaternion).invert();

    for (const item of items) {
      tmp.copy(item.def.dir).applyQuaternion(invQuat);
      item.depth = tmp.z;

      const dx = tmp.x;
      const dy = -tmp.y; // SVG Y hướng xuống
      const len2D = Math.hypot(dx, dy);
      const ex = CX + dx * AXIS_LEN;
      const ey = CY + dy * AXIS_LEN;

      // Rút ngắn nhẹ đoạn thân để đầu mũi tên nhọn gọn
      const shaftEnd = len2D > 0.12 ? Math.max(0, AXIS_LEN - 7) : AXIS_LEN;
      item.line.setAttribute('x2', `${CX + dx * shaftEnd}`);
      item.line.setAttribute('y2', `${CY + dy * shaftEnd}`);

      if (len2D > 0.12) {
        const ux = dx / len2D;
        const uy = dy / len2D;
        const px = -uy;
        const py = ux;
        const base = AXIS_LEN - 11;
        const bx = CX + dx * base;
        const by = CY + dy * base;
        const w = 5;
        item.arrow.setAttribute(
          'points',
          `${ex.toFixed(1)},${ey.toFixed(1)} ${(bx + px * w).toFixed(1)},${(by + py * w).toFixed(1)} ${(bx - px * w).toFixed(1)},${(by - py * w).toFixed(1)}`,
        );
        item.arrow.style.display = '';
      } else {
        item.arrow.style.display = 'none';
      }

      const lx = CX + dx * LABEL_DIST;
      const ly = CY + dy * LABEL_DIST;
      item.text.setAttribute('x', `${lx.toFixed(1)}`);
      item.text.setAttribute('y', `${ly.toFixed(1)}`);

      const alpha = tmp.z < -0.25 ? '0.55' : '1';
      item.g.style.opacity = alpha;
    }

    const sorted = [...items].sort((a, b) => a.depth - b.depth);
    svg.replaceChildren(...sorted.map(i => i.g), originDot);
  };

  return {
    syncToCamera,
    setVisible(visible: boolean) {
      svg.style.display = visible ? 'block' : 'none';
    },
    dispose() {
      if (svg.parentNode) svg.parentNode.removeChild(svg);
    },
  };
}
