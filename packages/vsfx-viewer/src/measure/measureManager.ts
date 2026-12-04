import * as THREE from 'three';
import {
  computeSnapPoint,
  getUnsnappedPointOnPlane,
  type SnapLayer,
  type SnapType,
} from './snapGeometry';

export type MeasureUnit = 'm' | 'cm' | 'mm' | 'ft' | 'in';
export type MeasurePrecision = 'Auto' | 0 | 1 | 2 | 3 | 4;

export interface MeasureState {
  armed: boolean;
  activePointCount: number;
  measureCount: number;
  hasSelection: boolean;
}

interface MeasurePath {
  id: string;
  points: [number, number, number][];
  finished: boolean;
  totalDistanceMeters: number;
  label: HTMLDivElement | null;
  previewElement: HTMLDivElement | null;
  previewPoint: [number, number, number] | null;
  previewSnapped: boolean;
  previewSnapType: SnapType | null;
  previewEdge: [[number, number, number], [number, number, number]] | null;
  overlay: SVGSVGElement | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const COLOR_DEFAULT = '#009bff';
const COLOR_DEFAULT_BG = 'rgb(0, 155, 255)';
const COLOR_SELECTED = '#ff0000';
const COLOR_SELECTED_BG = 'rgb(255, 0, 0)';
const COLOR_INTERMEDIATE = '#ff9800';
const PREVIEW_SIZE = 10;
const LABEL_MIN_WIDTH = 84;
const POINT_TOLERANCE = 1e-7;
const CAMERA_PLANE_CLIP_MARGIN = 1e-3;

const UNIT_MULTIPLIER: Record<MeasureUnit, number> = {
  m: 1,
  cm: 100,
  mm: 1000,
  ft: 1 / 0.3048,
  in: 1 / 0.0254,
};

const _v = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();

function createId(): string {
  return `measure-path-${Math.random().toString(36).slice(2, 10)}`;
}

function areSamePoints(
  a: [number, number, number] | null | undefined,
  b: [number, number, number] | null | undefined,
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a[0] - b[0]) <= POINT_TOLERANCE &&
    Math.abs(a[1] - b[1]) <= POINT_TOLERANCE &&
    Math.abs(a[2] - b[2]) <= POINT_TOLERANCE
  );
}

function pointDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

function formatDistance(
  meters: number,
  unit: MeasureUnit,
  precision: MeasurePrecision,
): string {
  const value = meters * UNIT_MULTIPLIER[unit];
  let digits: number;
  if (precision === 'Auto') {
    if (value >= 1000) digits = 0;
    else if (value >= 10) digits = 1;
    else if (value >= 0.1) digits = 2;
    else if (value >= 0.001) digits = 3;
    else digits = value > 0 ? Math.floor(-Math.log10(value)) + 1 : 2;
  } else {
    digits = precision;
  }
  digits = Math.max(0, Math.min(10, digits));
  let formatted = value.toFixed(digits);
  if (precision === 'Auto') {
    formatted = formatted.replace(/\.0+$/, '').replace(/\.$/, '');
  }
  if (+formatted !== value) formatted = `~ ${formatted}`;
  return `${formatted} ${unit}`;
}

export class MeasureManager {
  private paths: MeasurePath[] = [];
  private activePath: MeasurePath | null = null;
  private selectedPathId: string | null = null;
  private armed = false;
  private unit: MeasureUnit = 'm';
  private precision: MeasurePrecision = 'Auto';
  private lastPointer: { x: number; y: number } | null = null;
  private lastSnapLogAt = 0;
  private hoverSnap: { x: number; y: number; snap: NonNullable<ReturnType<typeof computeSnapPoint>> } | null = null;
  private raycaster = new THREE.Raycaster();

  constructor(
    private overlayRoot: HTMLDivElement,
    private getContext: () => {
      camera: THREE.Camera;
      layers: Iterable<SnapLayer>;
      clippingPlanes: readonly THREE.Plane[];
      width: number;
      height: number;
      controlsTarget: THREE.Vector3;
    } | null,
    private onStateChange?: (state: MeasureState) => void,
  ) {}

  get isArmed(): boolean {
    return this.armed;
  }

  getState(): MeasureState {
    return {
      armed: this.armed,
      activePointCount: this.activePath?.points.length ?? 0,
      measureCount: this.paths.length,
      hasSelection: this.selectedPathId !== null,
    };
  }

  private emitState() {
    this.onStateChange?.(this.getState());
  }

  setUnit(unit: MeasureUnit) {
    if (this.unit === unit) return;
    this.unit = unit;
    this.updateAll();
  }

  setPrecision(precision: MeasurePrecision) {
    if (this.precision === precision) return;
    this.precision = precision;
    this.updateAll();
  }

  activate() {
    if (this.armed && this.activePath) return;
    this.armed = true;
    this.clearSelection();
    if (!this.activePath) {
      this.activePath = this.createEmptyPath();
    }
    this.emitState();
  }

  deactivate() {
    if (!this.armed && !this.activePath) return;
    this.armed = false;
    if (this.activePath) {
      if (this.activePath.points.length >= 2) {
        this.finishActive(false);
      } else {
        this.cancelActive(false);
      }
    }
    this.lastPointer = null;
    this.emitState();
  }

  private createEmptyPath(): MeasurePath {
    return {
      id: createId(),
      points: [],
      finished: false,
      totalDistanceMeters: 0,
      label: null,
      previewElement: null,
      previewPoint: null,
      previewSnapped: false,
      previewSnapType: null,
      previewEdge: null,
      overlay: null,
    };
  }

  private getCameraFrame(camera: THREE.Camera) {
    const isPersp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera;
    if (!isPersp) return null;
    camera.getWorldPosition(_camPos);
    camera.getWorldDirection(_camDir);
    return {
      eye: [_camPos.x, _camPos.y, _camPos.z] as [number, number, number],
      forward: [_camDir.x, _camDir.y, _camDir.z] as [number, number, number],
    };
  }

  private forwardDepth(
    frame: { eye: [number, number, number]; forward: [number, number, number] },
    p: [number, number, number],
  ): number {
    return (
      (p[0] - frame.eye[0]) * frame.forward[0] +
      (p[1] - frame.eye[1]) * frame.forward[1] +
      (p[2] - frame.eye[2]) * frame.forward[2]
    );
  }

  private clipSegmentToCameraPlane(
    frame: { eye: [number, number, number]; forward: [number, number, number] },
    front: [number, number, number],
    behind: [number, number, number],
  ): [number, number, number] {
    const depthFront = this.forwardDepth(frame, front);
    const depthBehind = this.forwardDepth(frame, behind);
    const span = depthFront - depthBehind;
    if (Math.abs(span) < 1e-9) return front;
    const t = Math.max(0, depthFront / span - CAMERA_PLANE_CLIP_MARGIN);
    return [
      front[0] + (behind[0] - front[0]) * t,
      front[1] + (behind[1] - front[1]) * t,
      front[2] + (behind[2] - front[2]) * t,
    ];
  }

  private projectPoint(
    camera: THREE.Camera,
    width: number,
    height: number,
    p: [number, number, number],
    frame: { eye: [number, number, number]; forward: [number, number, number] } | null,
  ): { x: number; y: number } | null {
    if (frame && this.forwardDepth(frame, p) <= 0) return null;
    _v.set(p[0], p[1], p[2]).project(camera);
    if (!Number.isFinite(_v.x) || !Number.isFinite(_v.y) || _v.z > 1) return null;
    return {
      x: (_v.x * 0.5 + 0.5) * width,
      y: (-_v.y * 0.5 + 0.5) * height,
    };
  }

  private getPathPreviewPoint(path: MeasurePath): [number, number, number] | null {
    if (
      !path.finished &&
      path.points.length > 0 &&
      path.previewPoint &&
      !areSamePoints(path.points[path.points.length - 1], path.previewPoint)
    ) {
      return path.previewPoint;
    }
    return null;
  }

  private getPathDisplayDistance(path: MeasurePath): number {
    let total = 0;
    for (let i = 1; i < path.points.length; i++) {
      total += pointDistance(path.points[i - 1], path.points[i]);
    }
    const preview = this.getPathPreviewPoint(path);
    if (preview && path.points.length > 0) {
      total += pointDistance(path.points[path.points.length - 1], preview);
    }
    return total;
  }

  private renderPathOverlay(path: MeasurePath) {
    const ctx = this.getContext();
    if (!ctx) return;
    const { camera, width, height } = ctx;

    const displayPoints = [...path.points];
    const previewPt = this.getPathPreviewPoint(path);
    let previewAppended = false;
    if (previewPt) {
      displayPoints.push(previewPt);
      previewAppended = true;
    }

    // 1 điểm vẫn vẽ chấm điểm đầu: trên cảm ứng không có rê chuột (không có điểm xem trước) nên trước đây phải đặt
    // điểm thứ 2 mới thấy gì
    if (displayPoints.length === 0) {
      this.removePathOverlay(path);
      return;
    }

    const isSelected = this.selectedPathId === path.id;
    const strokeColor = isSelected ? COLOR_SELECTED : COLOR_DEFAULT;

    if (!path.overlay) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.dataset.measurePathId = path.id;
      svg.style.position = 'absolute';
      svg.style.inset = '0';
      svg.style.width = '100%';
      svg.style.height = '100%';
      svg.style.pointerEvents = 'none';
      svg.style.zIndex = '12';
      this.overlayRoot.appendChild(svg);
      path.overlay = svg;
    }

    const svg = path.overlay;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren();

    const frame = this.getCameraFrame(camera);
    const projected = displayPoints.map(p => this.projectPoint(camera, width, height, p, frame));

    for (let i = 1; i < projected.length; i++) {
      const prev3D = displayPoints[i - 1];
      const curr3D = displayPoints[i];
      let prev = projected[i - 1];
      let curr = projected[i];

      if (frame) {
        const prevBehind = this.forwardDepth(frame, prev3D) <= 0;
        const currBehind = this.forwardDepth(frame, curr3D) <= 0;
        if (prevBehind && currBehind) continue;
        if (prevBehind !== currBehind) {
          const front3D = prevBehind ? curr3D : prev3D;
          const behind3D = prevBehind ? prev3D : curr3D;
          const clipped = this.projectPoint(
            camera,
            width,
            height,
            this.clipSegmentToCameraPlane(frame, front3D, behind3D),
            frame,
          );
          if (!clipped) continue;
          if (prevBehind) prev = clipped;
          else curr = clipped;
        }
      }

      if (!prev || !curr) continue;

      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', `${prev.x}`);
      line.setAttribute('y1', `${prev.y}`);
      line.setAttribute('x2', `${curr.x}`);
      line.setAttribute('y2', `${curr.y}`);
      line.setAttribute('stroke', strokeColor);
      line.setAttribute('stroke-width', '2');
      line.setAttribute('data-testid', 'ruler-line');
      path.overlay.appendChild(line);
    }

    projected.forEach((pt, idx) => {
      if (!pt) return;
      const isStart = idx === 0;
      const isEnd = idx === projected.length - 1;
      const isIntermediate = !isStart && !isEnd;
      if (isEnd && previewAppended && !path.previewSnapped) return;

      const marker = document.createElementNS(SVG_NS, 'circle');
      marker.setAttribute('cx', `${pt.x}`);
      marker.setAttribute('cy', `${pt.y}`);
      marker.setAttribute('r', '4');
      marker.setAttribute(
        'fill',
        isIntermediate && !isSelected ? COLOR_INTERMEDIATE : strokeColor,
      );
      marker.setAttribute('stroke', '#ffffff');
      marker.setAttribute('stroke-width', isIntermediate ? '1.5' : '2');
      marker.setAttribute(
        'data-testid',
        isStart ? 'ruler-start' : isEnd ? 'ruler-end' : 'ruler-intermediate',
      );
      svg.appendChild(marker);
    });
  }

  private showPreviewPoint(path: MeasurePath) {
    const ctx = this.getContext();
    if (!ctx || !path.previewPoint) return;

    if (!path.previewElement) {
      const el = document.createElement('div');
      el.dataset.measurePreview = 'true';
      el.style.position = 'absolute';
      el.style.width = `${PREVIEW_SIZE}px`;
      el.style.height = `${PREVIEW_SIZE}px`;
      el.style.boxSizing = 'border-box';
      el.style.border = '2px solid #ffffff';
      el.style.borderRadius = '50%';
      el.style.background = COLOR_DEFAULT_BG;
      el.style.pointerEvents = 'none';
      el.style.zIndex = '15';
      this.overlayRoot.appendChild(el);
      path.previewElement = el;
    }

    const frame = this.getCameraFrame(ctx.camera);
    const sp = this.projectPoint(ctx.camera, ctx.width, ctx.height, path.previewPoint, frame);
    if (!sp) {
      path.previewElement.style.display = 'none';
      return;
    }

    path.previewElement.style.left = `${sp.x - PREVIEW_SIZE / 2}px`;
    path.previewElement.style.top = `${sp.y - PREVIEW_SIZE / 2}px`;
    if (path.previewSnapType === 'vertex') {
      path.previewElement.style.background = '#22c55e';
      path.previewElement.style.borderRadius = '2px';
      path.previewElement.style.transform = 'none';
      path.previewElement.style.boxShadow = '0 0 0 3px rgba(34, 197, 94, 0.35)';
    } else if (path.previewSnapType === 'edge') {
      path.previewElement.style.background = '#f59e0b';
      path.previewElement.style.borderRadius = '2px';
      path.previewElement.style.transform = 'rotate(45deg)';
      path.previewElement.style.boxShadow = '0 0 0 3px rgba(245, 158, 11, 0.35)';
    } else {
      path.previewElement.style.background = COLOR_DEFAULT_BG;
      path.previewElement.style.borderRadius = '50%';
      path.previewElement.style.transform = 'none';
      path.previewElement.style.boxShadow = 'none';
    }
    path.previewElement.style.display = 'block';
  }

  private hidePreviewMarker(path: MeasurePath | null) {
    if (path?.previewElement) path.previewElement.style.display = 'none';
  }

  private hidePreviewPoint(path: MeasurePath | null) {
    if (path?.previewElement) path.previewElement.style.display = 'none';
    if (path) {
      path.previewPoint = null;
      path.previewSnapped = false;
      path.previewSnapType = null;
      path.previewEdge = null;
    }
  }

  private updatePathLabel(path: MeasurePath) {
    const ctx = this.getContext();
    if (!ctx) return;

    const previewPt = this.getPathPreviewPoint(path);
    const hasSegments = path.points.length >= 2;
    if (!hasSegments && !previewPt) {
      if (path.label) path.label.style.display = 'none';
      return;
    }

    const totalMeters = this.getPathDisplayDistance(path);
    path.totalDistanceMeters = totalMeters;

    if (!path.label) {
      const label = document.createElement('div');
      label.dataset.measurePathId = path.id;
      label.dataset.measureId = path.id;
      label.dataset.testid = 'ruler-value';
      label.style.position = 'absolute';
      label.style.width = 'max-content';
      label.style.minWidth = `${LABEL_MIN_WIDTH}px`;
      label.style.whiteSpace = 'nowrap';
      label.style.padding = '4px 8px';
      label.style.borderRadius = '5px';
      label.style.color = '#ffffff';
      label.style.font = '600 13px/1.2 sans-serif';
      label.style.textAlign = 'center';
      label.style.zIndex = '14';
      label.style.pointerEvents = 'auto';
      label.style.cursor = 'pointer';
      label.style.userSelect = 'none';
      label.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.25)';
      label.addEventListener('pointerdown', e => e.stopPropagation());
      label.addEventListener('click', e => {
        e.stopPropagation();
        this.selectPath(path.id);
      });
      this.overlayRoot.appendChild(label);
      path.label = label;
    }

    const isSelected = this.selectedPathId === path.id;
    path.label.textContent = formatDistance(totalMeters, this.unit, this.precision);
    path.label.style.background = isSelected ? COLOR_SELECTED_BG : COLOR_DEFAULT_BG;

    const anchor3D = previewPt || path.points[path.points.length - 1];
    const frame = this.getCameraFrame(ctx.camera);
    const sp = this.projectPoint(ctx.camera, ctx.width, ctx.height, anchor3D, frame);

    if (
      !sp ||
      sp.x < 0 ||
      sp.x > ctx.width ||
      sp.y < 0 ||
      sp.y > ctx.height
    ) {
      path.label.style.display = 'none';
      return;
    }

    path.label.style.display = 'block';
    path.label.style.left = `${sp.x + 10}px`;
    path.label.style.top = `${sp.y + 10}px`;
  }

  private updatePath(path: MeasurePath) {
    this.renderPathOverlay(path);
    if (path.previewSnapped) {
      this.showPreviewPoint(path);
    } else {
      this.hidePreviewMarker(path);
    }
    this.updatePathLabel(path);
  }

  private removePathOverlay(path: MeasurePath) {
    if (path.overlay?.parentNode) path.overlay.parentNode.removeChild(path.overlay);
    path.overlay = null;
  }

  private removePathDom(path: MeasurePath) {
    if (path.label?.parentNode) path.label.parentNode.removeChild(path.label);
    path.label = null;
    if (path.previewElement?.parentNode) {
      path.previewElement.parentNode.removeChild(path.previewElement);
    }
    path.previewElement = null;
    this.removePathOverlay(path);
  }

  updateAll() {
    this.hoverSnap = null;
    for (const p of this.paths) this.updatePath(p);
    if (this.activePath) this.updatePath(this.activePath);
  }

  handleMove(screenX: number, screenY: number) {
    this.lastPointer = { x: screenX, y: screenY };
    if (!this.armed) return;
    if (!this.activePath) this.activePath = this.createEmptyPath();
    const ctx = this.getContext();
    if (!ctx) return;

    const snap = computeSnapPoint({
      camera: ctx.camera,
      raycaster: this.raycaster,
      layers: ctx.layers,
      clippingPlanes: ctx.clippingPlanes,
      screenX,
      screenY,
      width: ctx.width,
      height: ctx.height,
    });

    this.hoverSnap = snap ? { x: screenX, y: screenY, snap } : null;
    if (!snap) {
      const anchor =
        this.activePath.points.length > 0
          ? this.activePath.points[this.activePath.points.length - 1]
          : null;
      const fallback = getUnsnappedPointOnPlane({
        camera: ctx.camera,
        raycaster: this.raycaster,
        screenX,
        screenY,
        width: ctx.width,
        height: ctx.height,
        anchorPoint: anchor,
        fallbackTarget: ctx.controlsTarget,
      });
      if (fallback) this.activePath.previewPoint = fallback;
      this.activePath.previewSnapped = false;
      this.activePath.previewSnapType = null;
      this.activePath.previewEdge = null;
      this.hidePreviewMarker(this.activePath);
      this.renderPathOverlay(this.activePath);
      this.updatePathLabel(this.activePath);
      return;
    }

    this.activePath.previewPoint = snap.point;
    this.activePath.previewSnapped = true;
    this.activePath.previewSnapType = snap.snapType;
    this.activePath.previewEdge = snap.snapEdge ?? null;

    const now = performance.now();
    if (snap.snapType === 'vertex' || snap.snapType === 'edge') {
      if (now - this.lastSnapLogAt > 150) {
        this.lastSnapLogAt = now;
        console.log(
          snap.snapType === 'vertex' ? '[measure-snap] HIT GÓC (vertex)' : '[measure-snap] HIT CẠNH (edge)',
          { point: snap.point, ...snap.debug },
        );
      }
    } else if (now - this.lastSnapLogAt > 400) {
      this.lastSnapLogAt = now;
      console.log('[measure-snap] MẶT (face)', { point: snap.point, ...snap.debug });
    }

    this.showPreviewPoint(this.activePath);
    this.renderPathOverlay(this.activePath);
    this.updatePathLabel(this.activePath);
  }

  handleLeave() {
    this.hoverSnap = null;
    if (!this.activePath) return;
    this.hidePreviewPoint(this.activePath);
    this.renderPathOverlay(this.activePath);
    this.updatePathLabel(this.activePath);
  }

  handleClick(screenX: number, screenY: number, detail = 1) {
    if (!this.armed) return;
    const ctx = this.getContext();
    if (!ctx) return;

    this.clearSelection();
    if (!this.activePath) this.activePath = this.createEmptyPath();

    if (detail === 2) {
      if (this.activePath.points.length >= 2) {
        this.finishActive(true);
        this.handleMove(screenX, screenY);
      }
      return;
    }

    const hs = this.hoverSnap;
    const snap =
      hs && Math.abs(hs.x - screenX) <= 1.5 && Math.abs(hs.y - screenY) <= 1.5
        ? hs.snap
        : computeSnapPoint({
            camera: ctx.camera,
            raycaster: this.raycaster,
            layers: ctx.layers,
            clippingPlanes: ctx.clippingPlanes,
            screenX,
            screenY,
            width: ctx.width,
            height: ctx.height,
          });
    if (!snap) return;

    const prev = this.activePath.points[this.activePath.points.length - 1];
    if (areSamePoints(prev, snap.point)) return;

    this.activePath.points.push(snap.point);
    this.activePath.previewPoint = snap.point;
    this.activePath.previewSnapped = true;
    this.activePath.previewSnapType = snap.snapType;
    this.activePath.previewEdge = snap.snapEdge ?? null;
    this.updatePath(this.activePath);
    this.emitState();
  }

  handleKeyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedPathId) {
        this.deleteSelected();
        return true;
      }
      return false;
    }

    if (!this.armed || !this.activePath) return false;

    if (e.key === 'Enter') {
      e.preventDefault();
      if (this.activePath.points.length >= 2) {
        this.finishActive(true);
        if (this.lastPointer) this.handleMove(this.lastPointer.x, this.lastPointer.y);
      }
      return true;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancelActive(true);
      if (this.lastPointer) this.handleMove(this.lastPointer.x, this.lastPointer.y);
      return true;
    }

    return false;
  }

  finishActive(rearm = true): boolean {
    const path = this.activePath;
    if (!path) return false;
    if (path.points.length < 2) {
      this.cancelActive(rearm);
      return false;
    }

    path.finished = true;
    this.hidePreviewPoint(path);
    this.paths.push(path);
    this.activePath = rearm ? this.createEmptyPath() : null;
    this.updatePath(path);
    this.emitState();
    return true;
  }

  cancelActive(rearm = false) {
    if (this.activePath) {
      this.removePathDom(this.activePath);
    }
    this.activePath = rearm ? this.createEmptyPath() : null;
    this.emitState();
  }

  selectPath(pathId: string) {
    const prevId = this.selectedPathId;
    if (prevId === pathId) {
      this.clearSelection();
      return;
    }
    this.selectedPathId = pathId;
    if (prevId) {
      const prev = this.paths.find(p => p.id === prevId);
      if (prev) this.updatePath(prev);
    }
    const next = this.paths.find(p => p.id === pathId);
    if (next) this.updatePath(next);
    this.emitState();
  }

  clearSelection() {
    if (!this.selectedPathId) return;
    const prevId = this.selectedPathId;
    this.selectedPathId = null;
    const prev = this.paths.find(p => p.id === prevId);
    if (prev) this.updatePath(prev);
    this.emitState();
  }

  deleteSelected() {
    if (!this.selectedPathId) return;
    const id = this.selectedPathId;
    this.selectedPathId = null;
    const idx = this.paths.findIndex(p => p.id === id);
    if (idx !== -1) {
      this.removePathDom(this.paths[idx]);
      this.paths.splice(idx, 1);
    }
    this.emitState();
  }

  exportPaths(): [number, number, number][][] {
    return this.paths
      .filter(p => p.finished && p.points.length >= 2)
      .map(p => p.points.map(pt => [pt[0], pt[1], pt[2]] as [number, number, number]));
  }

  importPaths(items: [number, number, number][][]) {
    this.clearAll();
    for (const pts of items) {
      if (pts.length < 2) continue;
      const path = this.createEmptyPath();
      path.points = pts.map(pt => [pt[0], pt[1], pt[2]] as [number, number, number]);
      path.finished = true;
      let dist = 0;
      for (let i = 1; i < path.points.length; i++) dist += pointDistance(path.points[i - 1], path.points[i]);
      path.totalDistanceMeters = dist;
      this.paths.push(path);
      this.updatePath(path);
    }
    this.emitState();
  }

  clearAll() {
    for (const p of this.paths) this.removePathDom(p);
    this.paths = [];
    if (this.activePath) {
      this.removePathDom(this.activePath);
      this.activePath = this.armed ? this.createEmptyPath() : null;
    }
    this.selectedPathId = null;
    this.emitState();
  }

  dispose() {
    for (const p of this.paths) this.removePathDom(p);
    if (this.activePath) this.removePathDom(this.activePath);
    this.paths = [];
    this.activePath = null;
    this.selectedPathId = null;
  }
}
