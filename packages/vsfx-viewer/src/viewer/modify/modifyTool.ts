import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { SelectionInfo } from '../../vsfx';
import type { ModifyChange, ModifyMode, ModifyState, ViewerContext } from '../types';
import { applyNavMode } from '../navMode';

export interface ModifiedItem {
  uid: string;
  layerKey: number;
  entityId: number;
  name: string;
  handle: string;
  sourceHandle: string;
  group: THREE.Group;
  initPos: THREE.Vector3;
  meshes: THREE.Mesh[];
  highlights: THREE.Object3D[];
}

export interface ModifyTool {
  setActive(on: boolean): void;
  isActive(): boolean;
  setMode(mode: ModifyMode): void;
  setNav(nav: 'orbit' | 'pan' | 'zoom' | null): void;
  isDragging(): boolean;
  setPosition(x: number, y: number, z: number): void;
  setRotation(rx: number, ry: number, rz: number): void;
  setScale(sx: number, sy: number, sz: number): void;
  duplicate(): void;
  deleteSelected(): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  syncFromSelection(): void;
  syncCamera(): void;
  pickModified(clientX: number, clientY: number): { item: ModifiedItem; distance: number; point: THREE.Vector3 } | null;
  selectModified(item: ModifiedItem, additive: boolean): void;
  boxSelect(x0: number, y0: number, x1: number, y1: number, projScreen: THREE.Matrix4, crossing: boolean, additive: boolean, clipPlanes?: readonly THREE.Plane[]): void;
  clearModifiedSelection(silent?: boolean): void;
  getSelectedSelectionInfo(): SelectionInfo | null;
  getSelectedBounds(target?: THREE.Box3): THREE.Box3 | null;
  clearAll(): void;
  exportChanges(): ModifyChange[];
  dispose(): void;
}

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;
const HIGHLIGHT_COLOR = 0xff9800;
const MAX_HISTORY = 50;

interface ItemTransform {
  item: ModifiedItem;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
}

type HistoryEntry =
  | {
      kind: 'transform';
      extracted: ModifiedItem[];
      before: ItemTransform[];
      after: ItemTransform[];
    }
  | {
      kind: 'duplicate';
      extracted: ModifiedItem[];
      clones: ModifiedItem[];
      prevSelectedUids: string[];
    }
  | {
      kind: 'delete';
      supersededOrig: { layerKey: number; entityIds: number[] }[];
      removedItems: ModifiedItem[];
    };

export function createModifyTool(
  c: ViewerContext,
  onStateChange: (state: ModifyState) => void,
  onSelectionChange: () => void,
): ModifyTool {
  let active = false;
  let mode: ModifyMode = 'translate';
  let nav: 'orbit' | 'pan' | 'zoom' | null = null;
  let nextUid = 1;
  let internalSync = false;

  const items = new Map<string, ModifiedItem>();
  const selectedUids = new Set<string>();
  const copyCounters = new Map<string, number>();

  const pivot = new THREE.Group();
  c.world.add(pivot);

  const tc = new TransformControls(c.camera, c.renderer.domElement);
  tc.size = 0.5;
  const tcHelper = tc.getHelper();
  const helperMats: THREE.Material[] = [];
  tcHelper.traverse(obj => {
    if ((obj as { tag?: string }).tag !== 'helper') return;
    const m = (obj as { material?: THREE.Material }).material;
    if (!m) return;
    const cloned = m.clone() as THREE.LineBasicMaterial;
    const color = obj.name === 'X' ? 0xff0000 : obj.name === 'Y' ? 0x00ff00 : obj.name === 'Z' ? 0x0000ff : 0xf59e0b;
    cloned.color.setHex(color);
    cloned.opacity = 0.75;
    (obj as THREE.Mesh | THREE.Line).material = cloned;
    helperMats.push(cloned);
  });
  // Giữ nguyên màu trục đang chọn (không tô vàng) và làm mờ các trục còn lại
  const gizmoObj = tcHelper.children.find(ch => 'gizmo' in ch) as
    | (THREE.Object3D & { gizmo: Record<string, THREE.Object3D> })
    | undefined;
  if (gizmoObj) {
    const origUpdate = gizmoObj.updateMatrixWorld.bind(gizmoObj);
    gizmoObj.updateMatrixWorld = (force?: boolean) => {
      origUpdate(force);
      if (!tc.enabled || !tc.axis) return;
      const activeAxes = tc.axis.split('');
      const handles = gizmoObj.gizmo[mode]?.children ?? [];
      for (const h of handles) {
        const mat = (h as THREE.Mesh | THREE.Line).material as (THREE.Material & { color?: THREE.Color; _color?: THREE.Color; _opacity?: number }) | undefined;
        if (!mat || !mat._color || !mat.color) continue;
        mat.color.copy(mat._color);
        const isMatch = h.name === tc.axis || activeAxes.includes(h.name);
        mat.opacity = isMatch ? 1.0 : Math.min(mat._opacity ?? 1, 0.2);
      }
    };
  }
  c.scene.add(tcHelper);
  tc.attach(pivot);
  tc.enabled = false;
  tcHelper.visible = false;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  // Snapshot for delta transform during gizmo drag
  let pivotStartInv = new THREE.Matrix4();
  let itemStartMats = new Map<string, THREE.Matrix4>();

  const applyTcSettings = () => {
    tc.setMode(mode);
    tc.showX = true;
    tc.showY = true;
    tc.showZ = true;
    tc.showXY = true;
    tc.showYZ = true;
    tc.showXZ = true;
    tc.showXYZE = false;
  };
  applyTcSettings();

  const hasAnySelection = () => {
    if (selectedUids.size > 0) return true;
    for (const l of c.layers.values()) if (l.selection.getSelectedIds().length > 0) return true;
    return false;
  };

  const getSelectionCount = () => {
    let n = selectedUids.size;
    for (const l of c.layers.values()) n += l.selection.getSelectedIds().length;
    return n;
  };

  const hasAnyEdits = () => {
    if (items.size > 0 || undoStack.length > 0) return true;
    for (const l of c.layers.values()) if (l.model.hasSuperseded()) return true;
    return false;
  };

  const emitState = () => {
    const count = getSelectionCount();
    const rot = pivot.rotation;
    onStateChange({
      active,
      mode,
      selectedCount: count,
      position: count ? [pivot.position.x, pivot.position.y, pivot.position.z] : [0, 0, 0],
      rotation: count ? [rot.x * RAD2DEG, rot.y * RAD2DEG, rot.z * RAD2DEG] : [0, 0, 0],
      scale: count ? [pivot.scale.x, pivot.scale.y, pivot.scale.z] : [1, 1, 1],
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      hasEdits: hasAnyEdits(),
    });
  };

  const highlightMat = new THREE.MeshBasicMaterial({
    color: HIGHLIGHT_COLOR,
    transparent: true,
    opacity: 0.35,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const sharedMats = new Map<string, THREE.Material>();

  const setItemHighlight = (item: ModifiedItem, on: boolean) => {
    for (const h of item.highlights) h.parent?.remove(h);
    item.highlights = [];
    if (!on) return;
    for (const src of item.meshes) {
      const ov = new THREE.Mesh(src.geometry, highlightMat);
      ov.raycast = () => { };
      item.group.add(ov);
      item.highlights.push(ov);
    }
  };

  const updatePivotFromSelection = () => {
    const count = getSelectionCount();
    if (!count) {
      tcHelper.visible = false;
      pivot.position.set(0, 0, 0);
      pivot.rotation.set(0, 0, 0);
      pivot.scale.set(1, 1, 1);
      pivot.updateMatrixWorld();
      emitState();
      c.invalidate();
      return;
    }

    if (selectedUids.size === 1 && count === 1) {
      const item = items.get([...selectedUids][0])!;
      pivot.position.copy(item.group.position);
      pivot.quaternion.copy(item.group.quaternion);
      pivot.scale.copy(item.group.scale);
    } else {
      const localBox = new THREE.Box3();
      const tmp = new THREE.Box3();
      c.world.updateMatrixWorld(true);
      const invWorld = c.world.matrixWorld.clone().invert();
      for (const uid of selectedUids) {
        const it = items.get(uid);
        if (!it) continue;
        tmp.setFromObject(it.group).applyMatrix4(invWorld);
        localBox.union(tmp);
      }
      for (const l of c.layers.values()) {
        const lb = l.selection.getSelectionBox();
        if (!lb) continue;
        const s = l.holder.scale.x;
        localBox.expandByPoint(lb.min.clone().multiplyScalar(s));
        localBox.expandByPoint(lb.max.clone().multiplyScalar(s));
      }
      if (!localBox.isEmpty()) localBox.getCenter(pivot.position);
      pivot.rotation.set(0, 0, 0);
      pivot.scale.set(1, 1, 1);
    }
    pivot.updateMatrixWorld();
    tcHelper.visible = active && nav === null;
    emitState();
    c.invalidate();
  };

  const extractEntity = (layerKey: number, entityId: number): ModifiedItem | null => {
    const l = c.layers.get(layerKey);
    if (!l) return null;
    const rawParts = l.model.extractEntityParts(entityId);
    if (!rawParts.length) return null;

    const s = l.holder.scale.x;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const scaledParts = rawParts.map(p => {
      const verts = new Float32Array(p.verts.length);
      for (let i = 0; i + 2 < p.verts.length; i += 3) {
        const x = p.verts[i] * s, y = p.verts[i + 1] * s, z = p.verts[i + 2] * s;
        verts[i] = x; verts[i + 1] = y; verts[i + 2] = z;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      const edges = new Float32Array(p.edges.length);
      for (let i = 0; i + 2 < p.edges.length; i += 3) {
        const x = p.edges[i] * s, y = p.edges[i + 1] * s, z = p.edges[i + 2] * s;
        edges[i] = x; edges[i + 1] = y; edges[i + 2] = z;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      return { ...p, verts, edges };
    });

    const center = minX <= maxX
      ? new THREE.Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5)
      : new THREE.Vector3();
    const group = new THREE.Group();
    group.position.copy(center);

    const meshes: THREE.Mesh[] = [];
    for (const p of scaledParts) {
      for (let i = 0; i + 2 < p.verts.length; i += 3) {
        p.verts[i] -= center.x; p.verts[i + 1] -= center.y; p.verts[i + 2] -= center.z;
      }
      for (let i = 0; i + 2 < p.edges.length; i += 3) {
        p.edges[i] -= center.x; p.edges[i + 1] -= center.y; p.edges[i + 2] -= center.z;
      }
      if (p.verts.length && p.kind !== 'wire') {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(p.verts, 3));
        if (p.colors) g.setAttribute('color', new THREE.BufferAttribute(p.colors, 3, p.colorsNormalized));
        if (p.kind === 'glass') g.computeVertexNormals();
        const srcMat = p.material as THREE.MeshLambertMaterial & THREE.MeshStandardMaterial;
        const matKey = `${p.kind}:${srcMat.uuid}:${p.colors ? 1 : 0}`;
        let mat = sharedMats.get(matKey);
        if (!mat) {
          mat = p.kind === 'glass'
            ? new THREE.MeshStandardMaterial({
                color: srcMat.color?.clone() ?? 0xffffff,
                emissive: srcMat.emissive?.clone() ?? 0x000000,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: srcMat.opacity ?? 0.5,
                roughness: srcMat.roughness ?? 0.3,
                metalness: srcMat.metalness ?? 0,
                depthWrite: false,
              })
            : new THREE.MeshLambertMaterial({
                ...(p.colors ? { vertexColors: true } : { color: srcMat.color?.clone() ?? 0xffffff }),
                side: THREE.DoubleSide,
                flatShading: true,
                polygonOffset: true,
                polygonOffsetFactor: 1,
                polygonOffsetUnits: 1,
              });
          sharedMats.set(matKey, mat);
        }
        const m = new THREE.Mesh(g, mat);
        group.add(m);
        meshes.push(m);
      }
      if (p.edges.length) {
        const eg = new THREE.BufferGeometry();
        eg.setAttribute('position', new THREE.BufferAttribute(p.edges, 3));
        const srcEdgeMat = p.edgeMaterial as THREE.LineBasicMaterial;
        const edgeKey = `edge:${srcEdgeMat.uuid}`;
        let edgeMat = sharedMats.get(edgeKey);
        if (!edgeMat) {
          edgeMat = new THREE.LineBasicMaterial({
            color: srcEdgeMat.color?.clone() ?? 0x1a1a1a,
            transparent: srcEdgeMat.transparent,
            opacity: srcEdgeMat.opacity,
            depthWrite: srcEdgeMat.depthWrite,
          });
          sharedMats.set(edgeKey, edgeMat);
        }
        const lines = new THREE.LineSegments(eg, edgeMat);
        lines.raycast = () => { };
        group.add(lines);
      }
    }

    c.world.add(group);
    group.updateMatrix();
    const uid = `mod_${nextUid++}`;
    const item: ModifiedItem = {
      uid,
      layerKey,
      entityId,
      name: l.model.entityNames[entityId] || `Object #${entityId}`,
      handle: l.model.entityHandles[entityId] || `#${entityId}`,
      sourceHandle: l.model.entityHandles[entityId] || `#${entityId}`,
      group,
      initPos: center.clone(),
      meshes,
      highlights: [],
    };
    items.set(uid, item);
    return item;
  };

  /** Chuyển các entity gốc đang chọn sang ModifiedItem (ẩn bản gốc) để biến đổi trực tiếp. */
  const ensureExtracted = (skipPivotUpdate = false): ModifiedItem[] => {
    const extracted: ModifiedItem[] = [];
    internalSync = true;
    try {
      for (const l of c.layers.values()) {
        const ids = l.selection.getSelectedIds();
        if (!ids.length) continue;
        for (const id of ids) {
          const item = extractEntity(l.key, id);
          if (item) {
            selectedUids.add(item.uid);
            setItemHighlight(item, true);
            extracted.push(item);
          }
        }
        l.model.setSuperseded(ids, true);
        l.selection.select(null);
      }
    } finally {
      internalSync = false;
    }
    if (extracted.length) {
      if (!skipPivotUpdate) updatePivotFromSelection();
      onSelectionChange();
    }
    return extracted;
  };

  const snapshotSelected = () => {
    pivot.updateMatrix();
    pivotStartInv.copy(pivot.matrix).invert();
    itemStartMats.clear();
    for (const uid of selectedUids) {
      const it = items.get(uid);
      if (!it) continue;
      it.group.updateMatrix();
      itemStartMats.set(uid, it.group.matrix.clone());
    }
  };

  const applyPivotDelta = () => {
    pivot.updateMatrix();
    const delta = pivot.matrix.clone().multiply(pivotStartInv);
    for (const [uid, startM] of itemStartMats) {
      const it = items.get(uid);
      if (!it) continue;
      const next = delta.clone().multiply(startM);
      next.decompose(it.group.position, it.group.quaternion, it.group.scale);
      it.group.updateMatrixWorld(true);
    }
  };

  const undoStack: HistoryEntry[] = [];
  const redoStack: HistoryEntry[] = [];

  const attachItem = (item: ModifiedItem) => {
    c.world.add(item.group);
    item.group.updateMatrixWorld(true);
    items.set(item.uid, item);
  };

  const detachItem = (item: ModifiedItem) => {
    setItemHighlight(item, false);
    item.group.parent?.remove(item.group);
    items.delete(item.uid);
    selectedUids.delete(item.uid);
  };

  const captureSelectedTransforms = (): ItemTransform[] => {
    const out: ItemTransform[] = [];
    for (const uid of selectedUids) {
      const it = items.get(uid);
      if (!it) continue;
      out.push({
        item: it,
        pos: it.group.position.clone(),
        quat: it.group.quaternion.clone(),
        scale: it.group.scale.clone(),
      });
    }
    return out;
  };

  const transformsEqual = (a: ItemTransform[], b: ItemTransform[]): boolean => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      if (x.item !== y.item) return false;
      if (x.pos.distanceToSquared(y.pos) > 1e-10) return false;
      if (1 - Math.abs(x.quat.dot(y.quat)) > 1e-8) return false;
      if (x.scale.distanceToSquared(y.scale) > 1e-10) return false;
    }
    return true;
  };

  const applyTransforms = (list: ItemTransform[]) => {
    for (const t of list) {
      t.item.group.position.copy(t.pos);
      t.item.group.quaternion.copy(t.quat);
      t.item.group.scale.copy(t.scale);
      t.item.group.updateMatrixWorld(true);
    }
  };

  const setEntitiesSuperseded = (list: ModifiedItem[], on: boolean) => {
    const byLayer = new Map<number, number[]>();
    for (const it of list) {
      if (it.entityId < 0) continue;
      const arr = byLayer.get(it.layerKey);
      if (arr) arr.push(it.entityId); else byLayer.set(it.layerKey, [it.entityId]);
    }
    for (const [lk, ids] of byLayer) c.layers.get(lk)?.model.setSuperseded(ids, on);
  };

  let pendingExtracted: ModifiedItem[] = [];
  let pendingBefore: ItemTransform[] | null = null;
  let dragProxy: THREE.Group | null = null;
  const DRAG_PROXY_THRESHOLD = 20;

  const destroyDragProxy = () => {
    if (!dragProxy) return;
    dragProxy.parent?.remove(dragProxy);
    const disposed = new Set<THREE.BufferGeometry>();
    dragProxy.traverse(obj => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        if (!disposed.has(obj.geometry)) {
          disposed.add(obj.geometry);
          obj.geometry.dispose();
        }
      }
    });
    dragProxy = null;
    for (const uid of selectedUids) {
      const it = items.get(uid);
      if (it) it.group.visible = true;
    }
  };

  const buildDragProxy = () => {
    destroyDragProxy();
    if (selectedUids.size <= DRAG_PROXY_THRESHOLD) return;
    pivot.updateMatrix();
    const invPivot = pivot.matrix.clone().invert();
    const relM = new THREE.Matrix4();

    type MeshBucket = { mat: THREE.Material; verts: number; hasColor: boolean; pos: Float32Array; col: Float32Array | null; offset: number };
    type EdgeBucket = { mat: THREE.Material; verts: number; pos: Float32Array; offset: number };
    const meshBuckets = new Map<THREE.Material, MeshBucket>();
    const edgeBuckets = new Map<THREE.Material, EdgeBucket>();

    // Pass 1: đếm tổng số đỉnh theo từng material
    for (const uid of selectedUids) {
      const it = items.get(uid);
      if (!it) continue;
      for (const child of it.group.children) {
        if (it.highlights.includes(child)) continue;
        if (child instanceof THREE.Mesh) {
          const pos = child.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
          if (!pos?.count) continue;
          const mat = child.material as THREE.Material;
          let b = meshBuckets.get(mat);
          if (!b) { b = { mat, verts: 0, hasColor: false, pos: null!, col: null, offset: 0 }; meshBuckets.set(mat, b); }
          b.verts += pos.count;
          if (child.geometry.getAttribute('color')) b.hasColor = true;
        } else if (child instanceof THREE.LineSegments) {
          const pos = child.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
          if (!pos?.count) continue;
          const mat = child.material as THREE.Material;
          let b = edgeBuckets.get(mat);
          if (!b) { b = { mat, verts: 0, pos: null!, offset: 0 }; edgeBuckets.set(mat, b); }
          b.verts += pos.count;
        }
      }
    }

    for (const b of meshBuckets.values()) {
      b.pos = new Float32Array(b.verts * 3);
      if (b.hasColor) b.col = new Float32Array(b.verts * 3);
    }
    for (const b of edgeBuckets.values()) b.pos = new Float32Array(b.verts * 3);

    // Pass 2: biến đổi đỉnh về hệ local của pivot và gộp vào buffer
    for (const uid of selectedUids) {
      const it = items.get(uid);
      if (!it) continue;
      it.group.updateMatrix();
      relM.multiplyMatrices(invPivot, it.group.matrix);
      const e = relM.elements;
      const e0 = e[0], e1 = e[1], e2 = e[2], e4 = e[4], e5 = e[5], e6 = e[6];
      const e8 = e[8], e9 = e[9], e10 = e[10], e12 = e[12], e13 = e[13], e14 = e[14];

      for (const child of it.group.children) {
        if (it.highlights.includes(child)) continue;
        if (child instanceof THREE.Mesh) {
          const posAttr = child.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
          if (!posAttr?.count) continue;
          const b = meshBuckets.get(child.material as THREE.Material)!;
          const src = posAttr.array as Float32Array;
          const dst = b.pos;
          let o = b.offset * 3;
          for (let i = 0, n = posAttr.count * 3; i < n; i += 3) {
            const x = src[i], y = src[i + 1], z = src[i + 2];
            dst[o++] = e0 * x + e4 * y + e8 * z + e12;
            dst[o++] = e1 * x + e5 * y + e9 * z + e13;
            dst[o++] = e2 * x + e6 * y + e10 * z + e14;
          }
          if (b.col) {
            const colAttr = child.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
            const cDst = b.col;
            let co = b.offset * 3;
            if (colAttr) {
              const scale = colAttr.normalized ? 1 / 65535 : 1;
              const cSrc = colAttr.array;
              for (let i = 0, n = posAttr.count * 3; i < n; i++) cDst[co++] = cSrc[i] * scale;
            } else {
              for (let i = 0, n = posAttr.count * 3; i < n; i++) cDst[co++] = 1;
            }
          }
          b.offset += posAttr.count;
        } else if (child instanceof THREE.LineSegments) {
          const posAttr = child.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
          if (!posAttr?.count) continue;
          const b = edgeBuckets.get(child.material as THREE.Material)!;
          const src = posAttr.array as Float32Array;
          const dst = b.pos;
          let o = b.offset * 3;
          for (let i = 0, n = posAttr.count * 3; i < n; i += 3) {
            const x = src[i], y = src[i + 1], z = src[i + 2];
            dst[o++] = e0 * x + e4 * y + e8 * z + e12;
            dst[o++] = e1 * x + e5 * y + e9 * z + e13;
            dst[o++] = e2 * x + e6 * y + e10 * z + e14;
          }
          b.offset += posAttr.count;
        }
      }
      it.group.visible = false;
    }

    const proxy = new THREE.Group();
    for (const b of meshBuckets.values()) {
      if (!b.verts) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
      if (b.col) g.setAttribute('color', new THREE.BufferAttribute(b.col, 3));
      const m = new THREE.Mesh(g, b.mat);
      m.raycast = () => { };
      const hl = new THREE.Mesh(g, highlightMat);
      hl.raycast = () => { };
      proxy.add(m, hl);
    }
    for (const b of edgeBuckets.values()) {
      if (!b.verts) continue;
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
      const l = new THREE.LineSegments(eg, b.mat);
      l.raycast = () => { };
      proxy.add(l);
    }
    pivot.add(proxy);
    dragProxy = proxy;
  };

  let tcDragging = false;
  const syncGizmoCursor = () => {
    const canInteract = active && nav === null && tcHelper.visible;
    c.cursors.setModifyGizmo(
      !canInteract ? null : tcDragging ? 'drag' : tc.axis ? 'hover' : null,
    );
  };

  tc.addEventListener('change', () => {
    syncGizmoCursor();
    c.invalidate();
  });

  tc.addEventListener('dragging-changed', (e: { value: unknown }) => {
    const dragging = !!e.value;
    tcDragging = dragging;
    c.controls.enabled = !dragging && !c.state.fpActive;
    if (dragging) {
      pendingExtracted = ensureExtracted(true);
      pendingBefore = captureSelectedTransforms();
      snapshotSelected();
      buildDragProxy();
    } else {
      if (dragProxy) {
        applyPivotDelta();
        destroyDragProxy();
      }
      if (pendingBefore) {
        const after = captureSelectedTransforms();
        if (!transformsEqual(pendingBefore, after)) {
          pushHistory({ kind: 'transform', extracted: pendingExtracted, before: pendingBefore, after });
        }
        pendingExtracted = [];
        pendingBefore = null;
      }
      emitState();
    }
    syncGizmoCursor();
    c.invalidate();
  });

  tc.addEventListener('objectChange', () => {
    if (mode === 'scale') {
      pivot.scale.set(
        Math.max(1e-4, pivot.scale.x),
        Math.max(1e-4, pivot.scale.y),
        Math.max(1e-4, pivot.scale.z),
      );
    }
    if (!dragProxy) applyPivotDelta();
    emitState();
    c.invalidate();
  });

  const setNdFromClient = (clientX: number, clientY: number) => {
    const rect = c.renderer.domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  };

  const cloneModifiedItem = (src: ModifiedItem): ModifiedItem => {
    const group = new THREE.Group();
    group.position.copy(src.group.position);
    group.quaternion.copy(src.group.quaternion);
    group.scale.copy(src.group.scale);
    const meshes: THREE.Mesh[] = [];
    for (const child of src.group.children) {
      if (src.highlights.includes(child)) continue;
      if (child instanceof THREE.Mesh) {
        const m = new THREE.Mesh(
          child.geometry.clone(),
          child.material,
        );
        group.add(m);
        meshes.push(m);
      } else if (child instanceof THREE.LineSegments) {
        const l = new THREE.LineSegments(
          child.geometry.clone(),
          child.material,
        );
        l.raycast = () => { };
        group.add(l);
      }
    }
    c.world.add(group);
    group.updateMatrix();
    const box = new THREE.Box3().setFromObject(group);
    const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
    group.position.x += Math.min(2, Math.max(0.25, size.x * 0.15));
    group.position.z += Math.min(2, Math.max(0.25, size.z * 0.15));
    group.updateMatrixWorld(true);
    const baseName = src.name.replace(/ \(Copy(?: \d+)?\)$/, '');
    const baseHandle = src.handle.replace(/(?:-copy)+$|-\d+$/, '');
    const seq = (copyCounters.get(baseHandle) ?? 1) + 1;
    copyCounters.set(baseHandle, seq);
    const uid = `mod_${nextUid++}`;
    const item: ModifiedItem = {
      uid,
      layerKey: src.layerKey,
      entityId: -1,
      name: seq === 2 ? `${baseName} (Copy)` : `${baseName} (Copy ${seq - 1})`,
      handle: `${baseHandle}-${seq}`,
      sourceHandle: src.sourceHandle,
      group,
      initPos: src.initPos.clone(),
      meshes,
      highlights: [],
    };
    items.set(uid, item);
    return item;
  };

  const removeModifiedItem = (item: ModifiedItem) => {
    detachItem(item);
    for (const child of item.group.children) {
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose();
      }
    }
  };

  const disposeEntry = (entry: HistoryEntry) => {
    const list =
      entry.kind === 'transform' ? entry.extracted :
      entry.kind === 'duplicate' ? [...entry.extracted, ...entry.clones] :
      entry.removedItems;
    for (const it of list) {
      if (!items.has(it.uid)) removeModifiedItem(it);
    }
  };

  function pushHistory(entry: HistoryEntry) {
    while (redoStack.length) {
      const e = redoStack.pop()!;
      disposeEntry(e);
    }
    undoStack.push(entry);
    if (undoStack.length > MAX_HISTORY) {
      const old = undoStack.shift()!;
      disposeEntry(old);
    }
  }

  const clearHistory = () => {
    while (undoStack.length) disposeEntry(undoStack.pop()!);
    while (redoStack.length) disposeEntry(redoStack.pop()!);
  };

  const selectStateAfterHistory = (
    modItems: ModifiedItem[],
    origPairs?: { layerKey: number; entityIds: number[] }[],
  ) => {
    internalSync = true;
    try {
      for (const l of c.layers.values()) l.selection.select(null);
      for (const uid of selectedUids) {
        const it = items.get(uid);
        if (it) setItemHighlight(it, false);
      }
      selectedUids.clear();
      for (const it of modItems) {
        if (!items.has(it.uid)) continue;
        selectedUids.add(it.uid);
        setItemHighlight(it, true);
      }
      if (origPairs) {
        for (const { layerKey, entityIds } of origPairs) {
          c.layers.get(layerKey)?.selection.selectMany(entityIds, true);
        }
      }
    } finally {
      internalSync = false;
    }
    updatePivotFromSelection();
    onSelectionChange();
    c.invalidate();
  };

  return {
    setActive(on) {
      if (active === on) return;
      active = on;
      if (!on) nav = null;
      tc.enabled = on && nav === null;
      tcHelper.visible = on && nav === null && hasAnySelection();
      c.cursors.setModifyMode(on && nav === null ? mode : null);
      syncGizmoCursor();
      emitState();
      c.invalidate();
    },
    isActive: () => active,
    setMode(m) {
      mode = m;
      nav = null;
      tc.enabled = active;
      tcHelper.visible = active && hasAnySelection();
      applyTcSettings();
      if (active) applyNavMode(c, 'modify', c.state.fpActive, 'orbit');
      c.cursors.setModifyMode(active ? mode : null);
      syncGizmoCursor();
      emitState();
      c.invalidate();
    },
    setNav(n) {
      nav = n;
      tc.enabled = active && nav === null;
      tcHelper.visible = active && nav === null && hasAnySelection();
      if (active) applyNavMode(c, 'modify', c.state.fpActive, nav ?? 'orbit');
      c.cursors.setModifyMode(active && nav === null ? mode : null);
      syncGizmoCursor();
      c.invalidate();
    },
    isDragging: () => tcDragging || (active && nav === null && !!tc.axis),
    setPosition(x, y, z) {
      if (!hasAnySelection()) return;
      const extracted = ensureExtracted();
      const before = captureSelectedTransforms();
      snapshotSelected();
      pivot.position.set(x, y, z);
      applyPivotDelta();
      const after = captureSelectedTransforms();
      if (!transformsEqual(before, after)) {
        pushHistory({ kind: 'transform', extracted, before, after });
      }
      emitState();
      c.invalidate();
    },
    setRotation(rx, ry, rz) {
      if (!hasAnySelection()) return;
      const extracted = ensureExtracted();
      const before = captureSelectedTransforms();
      snapshotSelected();
      pivot.rotation.set(rx * DEG2RAD, ry * DEG2RAD, rz * DEG2RAD);
      applyPivotDelta();
      const after = captureSelectedTransforms();
      if (!transformsEqual(before, after)) {
        pushHistory({ kind: 'transform', extracted, before, after });
      }
      emitState();
      c.invalidate();
    },
    setScale(sx, sy, sz) {
      if (!hasAnySelection()) return;
      const extracted = ensureExtracted();
      const before = captureSelectedTransforms();
      snapshotSelected();
      pivot.scale.set(
        Math.max(1e-4, Number.isFinite(sx) ? sx : 1),
        Math.max(1e-4, Number.isFinite(sy) ? sy : 1),
        Math.max(1e-4, Number.isFinite(sz) ? sz : 1),
      );
      applyPivotDelta();
      const after = captureSelectedTransforms();
      if (!transformsEqual(before, after)) {
        pushHistory({ kind: 'transform', extracted, before, after });
      }
      emitState();
      c.invalidate();
    },
    duplicate() {
      if (!hasAnySelection()) return;
      const prevSelectedUids = [...selectedUids];
      const extracted = ensureExtracted();
      const clones: ModifiedItem[] = [];
      for (const uid of [...selectedUids]) {
        const it = items.get(uid);
        if (it) clones.push(cloneModifiedItem(it));
      }
      for (const uid of selectedUids) {
        const it = items.get(uid);
        if (it) setItemHighlight(it, false);
      }
      selectedUids.clear();
      for (const cl of clones) {
        selectedUids.add(cl.uid);
        setItemHighlight(cl, true);
      }
      pushHistory({ kind: 'duplicate', extracted, clones, prevSelectedUids });
      updatePivotFromSelection();
      onSelectionChange();
    },
    deleteSelected() {
      if (!hasAnySelection()) return;
      const supersededOrig: { layerKey: number; entityIds: number[] }[] = [];
      const removedItems: ModifiedItem[] = [];
      internalSync = true;
      try {
        for (const l of c.layers.values()) {
          const ids = l.selection.getSelectedIds();
          if (ids.length) {
            l.model.setSuperseded(ids, true);
            l.selection.select(null);
            supersededOrig.push({ layerKey: l.key, entityIds: ids });
          }
        }
        for (const uid of [...selectedUids]) {
          const it = items.get(uid);
          if (it) {
            detachItem(it);
            removedItems.push(it);
          }
        }
      } finally {
        internalSync = false;
      }
      if (supersededOrig.length || removedItems.length) {
        pushHistory({ kind: 'delete', supersededOrig, removedItems });
      }
      updatePivotFromSelection();
      onSelectionChange();
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return;
      redoStack.push(entry);
      if (entry.kind === 'transform') {
        applyTransforms(entry.before);
        if (entry.extracted.length) {
          const extractedSet = new Set(entry.extracted);
          for (const it of entry.extracted) detachItem(it);
          setEntitiesSuperseded(entry.extracted, false);
          const remainingMods = entry.before.map(t => t.item).filter(it => !extractedSet.has(it));
          const origPairs = new Map<number, number[]>();
          for (const it of entry.extracted) {
            if (it.entityId < 0) continue;
            const arr = origPairs.get(it.layerKey);
            if (arr) arr.push(it.entityId); else origPairs.set(it.layerKey, [it.entityId]);
          }
          selectStateAfterHistory(remainingMods, [...origPairs].map(([layerKey, entityIds]) => ({ layerKey, entityIds })));
        } else {
          selectStateAfterHistory(entry.before.map(t => t.item));
        }
      } else if (entry.kind === 'duplicate') {
        for (const cl of entry.clones) detachItem(cl);
        for (const it of entry.extracted) detachItem(it);
        setEntitiesSuperseded(entry.extracted, false);
        const prevMods = entry.prevSelectedUids.map(uid => items.get(uid)).filter((x): x is ModifiedItem => !!x);
        const origPairs = new Map<number, number[]>();
        for (const it of entry.extracted) {
          if (it.entityId < 0) continue;
          const arr = origPairs.get(it.layerKey);
          if (arr) arr.push(it.entityId); else origPairs.set(it.layerKey, [it.entityId]);
        }
        selectStateAfterHistory(prevMods, [...origPairs].map(([layerKey, entityIds]) => ({ layerKey, entityIds })));
      } else {
        for (const { layerKey, entityIds } of entry.supersededOrig) {
          c.layers.get(layerKey)?.model.setSuperseded(entityIds, false);
        }
        for (const it of entry.removedItems) attachItem(it);
        selectStateAfterHistory(entry.removedItems, entry.supersededOrig);
      }
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return;
      undoStack.push(entry);
      if (entry.kind === 'transform') {
        for (const it of entry.extracted) attachItem(it);
        setEntitiesSuperseded(entry.extracted, true);
        applyTransforms(entry.after);
        selectStateAfterHistory(entry.after.map(t => t.item));
      } else if (entry.kind === 'duplicate') {
        for (const it of entry.extracted) attachItem(it);
        setEntitiesSuperseded(entry.extracted, true);
        for (const cl of entry.clones) attachItem(cl);
        selectStateAfterHistory(entry.clones);
      } else {
        for (const { layerKey, entityIds } of entry.supersededOrig) {
          c.layers.get(layerKey)?.model.setSuperseded(entityIds, true);
        }
        for (const it of entry.removedItems) detachItem(it);
        selectStateAfterHistory([]);
      }
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    syncFromSelection() {
      if (internalSync) return;
      updatePivotFromSelection();
    },
    syncCamera() {
      tc.camera = c.camera;
    },
    pickModified(clientX, clientY) {
      if (!items.size) return null;
      setNdFromClient(clientX, clientY);
      raycaster.setFromCamera(ndc, c.camera);
      const targets: THREE.Object3D[] = [];
      for (const it of items.values()) targets.push(...it.meshes);
      if (!targets.length) return null;
      const hits = raycaster.intersectObjects(targets, false);
      const planes = c.renderer.clippingPlanes;
      const hit = planes.length
        ? hits.find(h => planes.every(pl => pl.distanceToPoint(h.point) >= 0))
        : hits[0];
      if (!hit) return null;
      for (const it of items.values()) {
        if (it.meshes.includes(hit.object as THREE.Mesh)) {
          return { item: it, distance: hit.distance, point: hit.point };
        }
      }
      return null;
    },
    selectModified(item, additive) {
      if (!additive) {
        for (const uid of selectedUids) {
          const it = items.get(uid);
          if (it) setItemHighlight(it, false);
        }
        selectedUids.clear();
      }
      if (additive && selectedUids.has(item.uid)) {
        selectedUids.delete(item.uid);
        setItemHighlight(item, false);
      } else {
        selectedUids.add(item.uid);
        setItemHighlight(item, true);
      }
      updatePivotFromSelection();
    },
    boxSelect(x0, y0, x1, y1, projScreen, crossing, additive, clipPlanes = []) {
      if (!additive) {
        for (const uid of selectedUids) {
          const it = items.get(uid);
          if (it) setItemHighlight(it, false);
        }
        selectedUids.clear();
      }
      if (!items.size) {
        updatePivotFromSelection();
        return;
      }
      const box = new THREE.Box3();
      const tmp = new THREE.Box3();
      const mvp = new THREE.Matrix4();
      const v = new THREE.Vector3();
      const hasClip = clipPlanes.length > 0;
      const segIntersectsRect = (ax: number, ay: number, bx: number, by: number): boolean => {
        if ((ax < x0 && bx < x0) || (ax > x1 && bx > x1) || (ay < y0 && by < y0) || (ay > y1 && by > y1)) return false;
        let t0 = 0, t1 = 1;
        const dx = bx - ax, dy = by - ay;
        const clip = (p: number, q: number): boolean => {
          if (Math.abs(p) < 1e-12) return q >= 0;
          const r = q / p;
          if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
          else { if (r < t0) return false; if (r < t1) t1 = r; }
          return true;
        };
        return clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dy, ay - y0) && clip(dy, y1 - ay);
      };
      const triHitsRect = (
        ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
      ): boolean => {
        if ((ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1) ||
            (bx >= x0 && bx <= x1 && by >= y0 && by <= y1) ||
            (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1)) return true;
        if (segIntersectsRect(ax, ay, bx, by) || segIntersectsRect(bx, by, cx, cy) || segIntersectsRect(cx, cy, ax, ay)) return true;
        const s1 = (x0 - bx) * (ay - by) - (ax - bx) * (y0 - by);
        const s2 = (x0 - cx) * (by - cy) - (bx - cx) * (y0 - cy);
        const s3 = (x0 - ax) * (cy - ay) - (cx - ax) * (y0 - ay);
        return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
      };
      for (const it of items.values()) {
        const layer = c.layers.get(it.layerKey);
        if (layer && !layer.holder.visible) continue;
        box.makeEmpty();
        for (const m of it.meshes) {
          tmp.setFromObject(m);
          box.union(tmp);
        }
        if (box.isEmpty()) continue;
        const e = projScreen.elements;
        let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
        let inFront = 0, insideAll = true;
        for (let corner = 0; corner < 8; corner++) {
          const vx = corner & 1 ? box.max.x : box.min.x;
          const vy = corner & 2 ? box.max.y : box.min.y;
          const vz = corner & 4 ? box.max.z : box.min.z;
          const cw = e[3] * vx + e[7] * vy + e[11] * vz + e[15];
          if (cw <= 1e-6) { insideAll = false; continue; }
          inFront++;
          const nx = (e[0] * vx + e[4] * vy + e[8] * vz + e[12]) / cw;
          const ny = (e[1] * vx + e[5] * vy + e[9] * vz + e[13]) / cw;
          const nz = (e[2] * vx + e[6] * vy + e[10] * vz + e[14]) / cw;
          if (nx < pMinX) pMinX = nx; if (nx > pMaxX) pMaxX = nx;
          if (ny < pMinY) pMinY = ny; if (ny > pMaxY) pMaxY = ny;
          if (nx < x0 || nx > x1 || ny < y0 || ny > y1 || nz < -1 || nz > 1) insideAll = false;
        }
        if (!inFront || pMaxX < x0 || pMinX > x1 || pMaxY < y0 || pMinY > y1) continue;
        let matched = insideAll;
        if (!matched) {
          if (!crossing) {
            matched = true;
            outerEnc: for (const m of it.meshes) {
              const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
              if (!pos) continue;
              mvp.multiplyMatrices(projScreen, m.matrixWorld);
              const me = mvp.elements;
              for (let i = 0; i < pos.count; i++) {
                const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
                if (hasClip) {
                  v.set(vx, vy, vz).applyMatrix4(m.matrixWorld);
                  let clipped = false;
                  for (let p = 0; p < clipPlanes.length; p++) if (clipPlanes[p].distanceToPoint(v) < 0) { clipped = true; break; }
                  if (clipped) continue;
                }
                const cw = me[3] * vx + me[7] * vy + me[11] * vz + me[15];
                if (cw <= 1e-6) { matched = false; break outerEnc; }
                const nx = (me[0] * vx + me[4] * vy + me[8] * vz + me[12]) / cw;
                const ny = (me[1] * vx + me[5] * vy + me[9] * vz + me[13]) / cw;
                const nz = (me[2] * vx + me[6] * vy + me[10] * vz + me[14]) / cw;
                if (nx < x0 || nx > x1 || ny < y0 || ny > y1 || nz < -1 || nz > 1) { matched = false; break outerEnc; }
              }
            }
          } else {
            outerCross: for (const m of it.meshes) {
              const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
              if (!pos) continue;
              mvp.multiplyMatrices(projScreen, m.matrixWorld);
              const me = mvp.elements;
              for (let i = 0; i + 2 < pos.count; i += 3) {
                const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
                const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
                const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
                const aw = me[3] * ax + me[7] * ay + me[11] * az + me[15];
                const bw = me[3] * bx + me[7] * by + me[11] * bz + me[15];
                const cw = me[3] * cx + me[7] * cy + me[11] * cz + me[15];
                if (aw <= 1e-6 || bw <= 1e-6 || cw <= 1e-6) continue;
                const nax = (me[0] * ax + me[4] * ay + me[8] * az + me[12]) / aw;
                const nay = (me[1] * ax + me[5] * ay + me[9] * az + me[13]) / aw;
                const nbx = (me[0] * bx + me[4] * by + me[8] * bz + me[12]) / bw;
                const nby = (me[1] * bx + me[5] * by + me[9] * bz + me[13]) / bw;
                const ncx = (me[0] * cx + me[4] * cy + me[8] * cz + me[12]) / cw;
                const ncy = (me[1] * cx + me[5] * cy + me[9] * cz + me[13]) / cw;
                if (triHitsRect(nax, nay, nbx, nby, ncx, ncy)) {
                  matched = true;
                  break outerCross;
                }
              }
            }
          }
        }
        if (matched) {
          selectedUids.add(it.uid);
          setItemHighlight(it, true);
        }
      }
      updatePivotFromSelection();
    },
    clearModifiedSelection(silent = false) {
      if (!selectedUids.size) return;
      for (const uid of selectedUids) {
        const it = items.get(uid);
        if (it) setItemHighlight(it, false);
      }
      selectedUids.clear();
      if (!silent) updatePivotFromSelection();
    },
    getSelectedSelectionInfo() {
      if (!selectedUids.size) return null;
      const list = [...selectedUids].map(uid => items.get(uid)).filter((x): x is ModifiedItem => !!x);
      if (!list.length) return null;
      let tris = 0, lines = 0;
      const box = new THREE.Box3();
      const tmp = new THREE.Box3();
      for (const it of list) {
        for (const m of it.meshes) tris += (m.geometry.getAttribute('position')?.count ?? 0) / 3;
        tmp.setFromObject(it.group);
        box.union(tmp);
      }
      const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
      const first = list[0];
      const layerName = c.layers.get(first.layerKey)?.name;
      return {
        id: first.entityId,
        handle: list.length === 1 ? first.handle : `${list.length} đối tượng`,
        name: list.length === 1 ? first.name : 'Nhiều đối tượng',
        triangles: tris,
        lines,
        size: [size.x, size.z, size.y],
        handles: list.map(x => x.handle),
        ...(list.length > 1 ? { count: list.length } : {}),
        ...(layerName ? { file: layerName } : {}),
      };
    },
    getSelectedBounds(target = new THREE.Box3()) {
      if (!selectedUids.size) return null;
      target.makeEmpty();
      const tmp = new THREE.Box3();
      for (const uid of selectedUids) {
        const it = items.get(uid);
        if (!it) continue;
        tmp.setFromObject(it.group);
        target.union(tmp);
      }
      return target.isEmpty() ? null : target;
    },
    clearAll() {
      clearHistory();
      copyCounters.clear();
      for (const it of [...items.values()]) removeModifiedItem(it);
      for (const l of c.layers.values()) l.model.clearSuperseded();
      internalSync = true;
      try {
        for (const l of c.layers.values()) l.selection.select(null);
      } finally {
        internalSync = false;
      }
      updatePivotFromSelection();
      onSelectionChange();
      c.invalidate();
    },
    exportChanges() {
      const out: ModifyChange[] = [];
      const extractedKeys = new Set<string>();
      const ident = new THREE.Matrix4();
      const invInit = new THREE.Matrix4();
      const rigidMat = new THREE.Matrix4();
      const unitScale = new THREE.Vector3(1, 1, 1);
      const delta = new THREE.Matrix4();
      for (const it of items.values()) {
        it.group.updateMatrix();
        invInit.makeTranslation(-it.initPos.x, -it.initPos.y, -it.initPos.z);
        // IfcLocalPlacement chỉ biểu diễn tịnh tiến + xoay; tách scale ra để không làm lệch Location khi nhân với T(-initPos)
        rigidMat.compose(it.group.position, it.group.quaternion, unitScale);
        delta.multiplyMatrices(rigidMat, invInit);
        const s = it.group.scale;
        const hasScale = Math.abs(s.x - 1) > 1e-5 || Math.abs(s.y - 1) > 1e-5 || Math.abs(s.z - 1) > 1e-5;
        const scaleArr: [number, number, number] | undefined = hasScale ? [s.x, s.y, s.z] : undefined;
        const centerArr: [number, number, number] | undefined = hasScale ? [it.initPos.x, it.initPos.y, it.initPos.z] : undefined;
        if (it.entityId >= 0) {
          extractedKeys.add(`${it.layerKey}:${it.entityId}`);
          const d = delta.elements;
          const id = ident.elements;
          let same = true;
          for (let k = 0; k < 16; k++) if (Math.abs(d[k] - id[k]) > 1e-6) { same = false; break; }
          if (!same || hasScale) {
            out.push({
              kind: 'transform',
              layerKey: it.layerKey,
              handle: it.handle,
              sourceHandle: it.sourceHandle,
              name: it.name,
              matrix: delta.toArray([] as number[]),
              ...(scaleArr ? { scale: scaleArr, initCenter: centerArr } : {}),
            });
          }
        } else {
          out.push({
            kind: 'duplicate',
            layerKey: it.layerKey,
            handle: it.handle,
            sourceHandle: it.sourceHandle,
            name: it.name,
            matrix: delta.toArray([] as number[]),
            ...(scaleArr ? { scale: scaleArr, initCenter: centerArr } : {}),
          });
        }
      }
      for (const l of c.layers.values()) {
        for (const id of l.model.getSupersededIds()) {
          if (extractedKeys.has(`${l.key}:${id}`)) continue;
          const h = l.model.entityHandles[id] || `#${id}`;
          out.push({
            kind: 'delete',
            layerKey: l.key,
            handle: h,
            sourceHandle: h,
            name: l.model.entityNames[id] || `Object #${id}`,
          });
        }
      }
      return out;
    },
    dispose() {
      this.clearAll();
      for (const m of helperMats) m.dispose();
      for (const m of sharedMats.values()) m.dispose();
      sharedMats.clear();
      highlightMat.dispose();
      tc.dispose();
      c.scene.remove(tcHelper);
      c.world.remove(pivot);
    },
  };
}
