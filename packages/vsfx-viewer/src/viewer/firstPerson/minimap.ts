import * as THREE from 'three';
import { isLowMemoryDevice } from '../../vsfx/device';
import type { ViewerContext } from '../types';
import { VIEWER_CURSORS } from '../cursors';
import { FP_EYE } from './constants';

// Minimap 2D (chỉ ở 1st Person): chụp MẶT BẰNG một lần (nhìn từ trên xuống, cắt bỏ phần cao hơn đầu) vào ảnh 2D,
// rồi mọi thao tác (đi bộ, pan, zoom, xoay quạt) chỉ là vẽ ảnh đó lên canvas 2D — không dựng lại cảnh 3D mỗi khung hình.
// Chụp lại (một lần render + đọc pixel) chỉ khi: đổi tầng (> 1 m), vùng nhìn thấy vượt ra ngoài vùng đã chụp, hoặc zoom lệch quá 2×.
const MINI_SIZE = 190;      // px
const MINI_MARGIN = 12;     // px
const MINI_HALF0 = 20;      // m, nửa cạnh vùng hiển thị mặc định
const MINI_BAKE_PX = 640;   // kích thước ảnh chụp (px)
const MINI_BAKE_GAP = 220;  // ms, giãn cách tối thiểu giữa 2 lần chụp
const MINI_BG = '#eef2f6';

export interface Minimap {
  show(): void;
  hide(): void;
  /** vẽ lại ngay (sau khi cảnh chính vừa được dựng) */
  draw(): void;
  /** vẽ lại nếu người dùng vừa pan/zoom minimap (không đụng tới cảnh chính) */
  drawIfDirty(): void;
}

/** @param getYaw hướng nhìn hiện tại (rad, quanh trục Y thế giới) để xoay hình quạt */
export function createMinimap(c: ViewerContext, getYaw: () => number): Minimap {
  const { renderer, scene, perspCamera } = c;

  let miniHalf = MINI_HALF0, miniOffX = 0, miniOffZ = 0;   // tâm bản đồ = vị trí người + (miniOffX, miniOffZ)
  let miniDirty = false;
  const miniCam = new THREE.OrthographicCamera(-MINI_HALF0, MINI_HALF0, MINI_HALF0, -MINI_HALF0, 0.1, 5000);
  const miniClip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  let miniEl: HTMLDivElement | null = null;
  let miniCanvas: HTMLCanvasElement | null = null;
  let miniCtx: CanvasRenderingContext2D | null = null;
  let miniArrow: SVGSVGElement | null = null;
  let miniFan: SVGPathElement | null = null;
  let miniFanHalf = -1;
  let miniPos: SVGGElement | null = null;
  let miniReset: HTMLButtonElement | null = null;
  let miniInfo: HTMLDivElement | null = null;
  let miniRT: THREE.WebGLRenderTarget | null = null;
  let miniBake: HTMLCanvasElement | null = null;     // ảnh mặt bằng đã chụp
  let bake: { cx: number; cz: number; y: number; half: number; vis: number; clip: string } | null = null; // vùng thế giới ảnh phủ (nửa cạnh = half)
  let miniLastBake = 0;
  let miniRetry: number | null = null;

  const lowMem = isLowMemoryDevice();
  const miniSize = lowMem ? 124 : MINI_SIZE;
  const bakePx = lowMem ? 320 : MINI_BAKE_PX;
  /** chữ ký các mặt phẳng cắt của cảnh chính (Section): đổi thì ảnh mặt bằng đã chụp không còn đúng */
  const clipSig = () => renderer.clippingPlanes.map(p => `${p.normal.x.toFixed(3)},${p.normal.y.toFixed(3)},${p.normal.z.toFixed(3)},${p.constant.toFixed(2)}`).join('|');
  /** các kích thước dưới đây là ở cỡ công trình thật (m); co theo cỡ model như người xem (xem `fpScaleFor`) */
  const scale = () => c.state.fpScale;
  const half0 = () => MINI_HALF0 * scale();

  const show = () => {
    if (miniEl) return;
    miniEl = document.createElement('div');
    Object.assign(miniEl.style, {
      position: 'absolute', top: `${MINI_MARGIN}px`, right: `${MINI_MARGIN}px`, width: `${miniSize}px`, height: `${miniSize}px`,
      border: '2px solid var(--border-strong)', borderRadius: '6px', boxShadow: 'var(--shadow-subbar)',
      pointerEvents: 'auto', cursor: VIEWER_CURSORS.pan, touchAction: 'none', zIndex: '20', boxSizing: 'border-box', overflow: 'hidden',
      background: MINI_BG,
    } as Partial<CSSStyleDeclaration>);
    miniCanvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    miniCanvas.width = miniCanvas.height = Math.round(miniSize * dpr);
    Object.assign(miniCanvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' } as Partial<CSSStyleDeclaration>);
    miniCtx = miniCanvas.getContext('2d');
    miniEl.appendChild(miniCanvas);
    miniEl.insertAdjacentHTML('beforeend', `<svg width="100%" height="100%" viewBox="-50 -50 100 100" style="position:absolute;inset:0;overflow:hidden;pointer-events:none">
      <g class="mini-pos"><g class="mini-arrow"><path class="mini-fan" d="M0 0 L-17 -34 A38 38 0 0 1 17 -34 Z" fill="rgba(0,153,229,0.22)" stroke="rgba(0,153,229,0.6)" stroke-width="0.8"/>
      <circle r="7" fill="#0099e5" stroke="#fff" stroke-width="2.5"/></g></g></svg>`);
    miniArrow = miniEl.querySelector('.mini-arrow') as unknown as SVGSVGElement;
    miniFan = miniEl.querySelector('.mini-fan') as SVGPathElement | null;
    miniFanHalf = -1;
    miniPos = miniEl.querySelector('.mini-pos') as unknown as SVGGElement;
    miniHalf = half0(); miniOffX = 0; miniOffZ = 0; bake = null; miniLastBake = 0;

    miniReset = document.createElement('button');
    miniReset.textContent = '◎';
    miniReset.title = 'Về vị trí của tôi / mặc định (nhấp đúp bản đồ)';
    Object.assign(miniReset.style, {
      position: 'absolute', right: '3px', bottom: '3px', width: '22px', height: '22px', padding: '0', lineHeight: '20px',
      font: '14px/20px sans-serif', borderRadius: '4px', cursor: 'pointer', color: 'var(--text-main)',
      background: 'var(--surface-toolbar)', border: '1px solid var(--border-color)', opacity: '0', transition: 'opacity 0.15s',
      pointerEvents: 'auto',
    } as Partial<CSSStyleDeclaration>);
    miniEl.appendChild(miniReset);

    miniInfo = document.createElement('div');
    Object.assign(miniInfo.style, {
      position: 'absolute', left: '4px', bottom: '4px', padding: '2px 6px', borderRadius: '4px', pointerEvents: 'none',
      font: '600 10.5px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace', color: 'var(--text-main)', whiteSpace: 'pre',
      background: 'color-mix(in srgb, var(--surface-toolbar) 88%, transparent)', border: '1px solid var(--border-color)',
    } as Partial<CSSStyleDeclaration>);
    miniEl.appendChild(miniInfo);

    const resetMini = () => { miniHalf = half0(); miniOffX = 0; miniOffZ = 0; miniDirty = true; };
    miniReset.addEventListener('click', e => { e.stopPropagation(); resetMini(); });
    miniReset.addEventListener('pointerdown', e => e.stopPropagation());
    miniEl.addEventListener('dblclick', e => { e.stopPropagation(); resetMini(); });

    // kéo = pan (bản đồ đi theo con trỏ)
    let drag: { x: number; y: number } | null = null;
    miniEl.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      drag = { x: e.clientX, y: e.clientY };
      miniEl!.setPointerCapture(e.pointerId);
      miniEl!.style.cursor = VIEWER_CURSORS.panActive;
    });
    miniEl.addEventListener('pointermove', e => {
      if (!drag) return;
      const mpp = (2 * miniHalf) / miniSize; // mét / px
      miniOffX -= (e.clientX - drag.x) * mpp;
      miniOffZ -= (e.clientY - drag.y) * mpp;
      drag = { x: e.clientX, y: e.clientY };
      miniDirty = true;
    });
    const endDrag = (e: PointerEvent) => {
      if (!drag) return;
      drag = null;
      miniEl!.style.cursor = VIEWER_CURSORS.pan;
      if (miniEl!.hasPointerCapture(e.pointerId)) miniEl!.releasePointerCapture(e.pointerId);
    };
    miniEl.addEventListener('pointerup', endDrag);
    miniEl.addEventListener('pointercancel', endDrag);

    // con lăn = zoom quanh con trỏ
    miniEl.addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();
      const r = miniEl!.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width - 0.5, fy = (e.clientY - r.top) / r.height - 0.5;
      const oldHalf = miniHalf;
      miniHalf = THREE.MathUtils.clamp(oldHalf * Math.pow(1.002, e.deltaY), 2 * scale(), 400 * scale());
      miniOffX += fx * 2 * (oldHalf - miniHalf);   // giữ điểm dưới con trỏ đứng yên
      miniOffZ += fy * 2 * (oldHalf - miniHalf);
      miniDirty = true;
    }, { passive: false });

    c.el.appendChild(miniEl);
    miniDirty = true;
  };

  const hide = () => {
    miniEl?.remove(); miniEl = null; miniCanvas = null; miniCtx = null; miniArrow = null; miniFan = null; miniPos = null; miniReset = null; miniInfo = null;
    miniRT?.dispose(); miniRT = null; miniBake = null; bake = null;
    if (miniRetry != null) { clearTimeout(miniRetry); miniRetry = null; }
  };

  /** chụp mặt bằng quanh (cx, cz) ở độ cao mắt y vào ảnh 2D — render 3D MỘT lần, không chiếm màn hình chính */
  const doBake = (cx: number, cz: number, y: number) => {
    const W = bakePx;
    if (!miniRT) {
      miniRT = new THREE.WebGLRenderTarget(W, W, { depthBuffer: true });
      miniRT.texture.colorSpace = THREE.SRGBColorSpace; // render vào target cần tự mã hoá sRGB
    }
    const half = miniHalf * 2;                          // ảnh phủ vùng rộng gấp 2 vùng nhìn thấy -> đi bộ/pan được một đoạn không phải chụp lại
    miniCam.left = -half; miniCam.right = half; miniCam.top = half; miniCam.bottom = -half;
    const sc = scale();
    miniCam.near = 0.1 * sc; miniCam.far = 5000 * sc;
    miniCam.position.set(cx, y + 500 * sc, cz);
    miniCam.up.set(0, 0, -1);
    miniCam.lookAt(cx, y, cz);
    miniCam.updateProjectionMatrix();
    miniClip.constant = y + 0.8 * sc;
    const prevClips = renderer.clippingPlanes;
    const prevBg = scene.background;
    const prevRT = renderer.getRenderTarget();
    // mặt phẳng cắt của người dùng (Section) vẫn áp lên minimap để khớp cảnh chính; nắp mặt cắt (stencil) thì ẩn — nếu vẽ trong lượt
    // này (không có stencil của cảnh chính) nó phủ cam vàng-đen lên toàn bản đồ
    const capVisible = c.capGroup.visible;
    c.capGroup.visible = false;
    renderer.clippingPlanes = [miniClip, ...prevClips];
    scene.background = new THREE.Color(0xeef2f6);
    renderer.setRenderTarget(miniRT);
    renderer.render(scene, miniCam);
    const buf = new Uint8Array(W * W * 4);
    renderer.readRenderTargetPixels(miniRT, 0, 0, W, W, buf);
    renderer.setRenderTarget(prevRT);
    scene.background = prevBg;
    c.capGroup.visible = capVisible;
    renderer.clippingPlanes = prevClips;
    // readPixels trả hàng từ dưới lên -> lật dọc khi chép vào ảnh
    if (!miniBake) { miniBake = document.createElement('canvas'); miniBake.width = miniBake.height = W; }
    const bctx = miniBake.getContext('2d')!;
    const img = bctx.createImageData(W, W);
    const row = W * 4;
    for (let r = 0; r < W; r++) img.data.set(buf.subarray((W - 1 - r) * row, (W - r) * row), r * row);
    bctx.putImageData(img, 0, 0);
    bake = { cx, cz, y, half, vis: miniHalf, clip: clipSig() };
    miniLastBake = performance.now();
  };

  /** vẽ minimap bằng canvas 2D; chụp lại mặt bằng nếu cần (giới hạn tần suất) */
  const draw = () => {
    miniDirty = false;
    if (!miniEl || !miniCtx || !miniCanvas) return;
    const p = perspCamera.position;
    const cx = p.x + miniOffX, cz = p.z + miniOffZ;
    const stale = !bake || bake.clip !== clipSig() || Math.abs(p.y - bake.y) > 1.0 * scale() || miniHalf > bake.vis * 1.8 || miniHalf < bake.vis / 2.2
      || Math.max(Math.abs(cx - bake.cx), Math.abs(cz - bake.cz)) > bake.half - miniHalf;
    if (stale) {
      const wait = MINI_BAKE_GAP - (performance.now() - miniLastBake);
      if (!bake || wait <= 0) doBake(cx, cz, p.y);
      else if (miniRetry == null) miniRetry = window.setTimeout(() => { miniRetry = null; miniDirty = true; }, wait);
    }
    const ctx2 = miniCtx, S = miniCanvas.width;
    ctx2.setTransform(1, 0, 0, 1, 0, 0);
    ctx2.fillStyle = MINI_BG;
    ctx2.fillRect(0, 0, S, S);
    if (bake && miniBake) {
      const k = S / (2 * miniHalf);                     // px canvas / mét
      const x = (bake.cx - bake.half - cx) * k + S / 2, y = (bake.cz - bake.half - cz) * k + S / 2;
      ctx2.imageSmoothingQuality = 'high';
      ctx2.drawImage(miniBake, x, y, 2 * bake.half * k, 2 * bake.half * k);
    }
    // hình quạt = góc nhìn ngang của camera, nới rộng hơn một chút (tối thiểu ±32° trên màn hình dọc) để dễ quan sát hướng nhìn
    const rawHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(perspCamera.fov) / 2) * perspCamera.aspect);
    const half = Math.min(THREE.MathUtils.degToRad(65), Math.max(THREE.MathUtils.degToRad(32), rawHalf * 1.25));
    if (miniFan && Math.abs(half - miniFanHalf) > 1e-3) {
      miniFanHalf = half;
      const R = 52, sx = (R * Math.sin(half)).toFixed(1), sy = (-R * Math.cos(half)).toFixed(1);
      miniFan.setAttribute('d', `M0 0 L-${sx} ${sy} A${R} ${R} 0 0 1 ${sx} ${sy} Z`);
    }
    // vị trí người trên bản đồ (khi đã pan/zoom): 100 đơn vị viewBox = 2·miniHalf mét; màn hình xuống = +z
    miniPos?.setAttribute('transform', `translate(${((-miniOffX / (2 * miniHalf)) * 100).toFixed(2)} ${((-miniOffZ / (2 * miniHalf)) * 100).toFixed(2)})`);
    if (miniReset) miniReset.style.opacity = miniHalf !== half0() || miniOffX || miniOffZ ? '1' : '0';
    // Z của BÀN CHÂN theo toạ độ file (m)
    if (miniInfo) {
      const foot = p.y - FP_EYE * scale();                         // bàn chân = mắt − chiều cao người
      const elev = foot - c.world.position.y;
      const txt = `Z = ${elev.toFixed(scale() < 0.1 ? 4 : 2)} m`;
      if (miniInfo.textContent !== txt) miniInfo.textContent = txt;
    }
    // hướng nhìn (sin y, cos y) trong (x, z); màn hình: phải = +x, lên = −z  =>  góc cùng chiều kim đồng hồ = π − yaw
    miniArrow?.setAttribute('transform', `rotate(${((Math.PI - getYaw()) * 180 / Math.PI).toFixed(1)}) scale(0.32)`);
  };

  const drawIfDirty = () => { if (miniDirty) draw(); };

  return { show, hide, draw, drawIfDirty };
}
