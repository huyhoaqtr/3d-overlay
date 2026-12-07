import * as THREE from 'three';
import * as WebIFC from 'web-ifc';
import type { ModifyChange } from 'vsfx-viewer';
import { triggerBlobDownload } from './odaApi';

let apiPromise: Promise<WebIFC.IfcAPI> | null = null;

async function getIfcApi(): Promise<WebIFC.IfcAPI> {
  if (!apiPromise) {
    apiPromise = (async () => {
      const api = new WebIFC.IfcAPI();
      api.SetWasmPath(`${import.meta.env.BASE_URL}wasm/`, true);
      await api.Init(undefined, true);
      return api;
    })();
  }
  return apiPromise;
}

// Hệ toạ độ của VSFX viewer (c.world) đã là Z-up trùng hệ IFC (chỉ khác đơn vị mét -> đơn vị file IFC)
function threeMatrixToIfc(mThreeArr: number[], metersToIfc: number): THREE.Matrix4 {
  const mIfc = new THREE.Matrix4().fromArray(mThreeArr);
  mIfc.elements[12] *= metersToIfc;
  mIfc.elements[13] *= metersToIfc;
  mIfc.elements[14] *= metersToIfc;
  return mIfc;
}

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function generateIfcGuid(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // 22 base64-like chars (first char 0..3)
  let out = IFC_GUID_CHARS[bytes[0] & 3];
  for (let i = 1; i < 16; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += IFC_GUID_CHARS[(n >>> 18) & 63];
    out += IFC_GUID_CHARS[(n >>> 12) & 63];
    out += IFC_GUID_CHARS[(n >>> 6) & 63];
    out += IFC_GUID_CHARS[n & 63];
  }
  return out.slice(0, 22);
}

function getLengthUnitToMeters(api: WebIFC.IfcAPI, modelID: number, unitId: number, depth = 0): number | null {
  if (!unitId || depth > 4) return null;
  const u = api.GetLine(modelID, unitId);
  if (!u || u?.UnitType?.value !== 'LENGTHUNIT') return null;
  if (u?.Name?.value === 'METRE') {
    const p = u?.Prefix?.value;
    if (p === 'MILLI') return 0.001;
    if (p === 'CENTI') return 0.01;
    if (p === 'DECI') return 0.1;
    if (p === 'KILO') return 1000;
    if (p === 'MICRO') return 1e-6;
    if (p === 'NANO') return 1e-9;
    return 1;
  }
  if (u?.ConversionFactor?.value) {
    const cf = api.GetLine(modelID, u.ConversionFactor.value);
    const vc = cf?.ValueComponent;
    const val = Number(vc?._representationValue ?? vc?.value ?? vc?._internalValue ?? 0);
    const base = cf?.UnitComponent?.value ? (getLengthUnitToMeters(api, modelID, cf.UnitComponent.value, depth + 1) ?? 1) : 1;
    if (Number.isFinite(val) && val > 0 && base > 0) return val * base;
  }
  const name = String(u?.Name?.value ?? '').toUpperCase();
  if (name === 'FOOT' || name === 'FEET' || name === 'FT') return 0.3048;
  if (name === 'INCH' || name === 'INCHES' || name === 'IN') return 0.0254;
  if (name === 'YARD' || name === 'YARDS' || name === 'YD') return 0.9144;
  if (name === 'MILE' || name === 'MILES') return 1609.344;
  return null;
}

function getMetersToIfcFactor(api: WebIFC.IfcAPI, modelID: number): number {
  try {
    const unitAssignIds = api.GetLineIDsWithType(modelID, WebIFC.IFCUNITASSIGNMENT);
    for (let i = 0; i < unitAssignIds.size(); i++) {
      const ua = api.GetLine(modelID, unitAssignIds.get(i));
      const units: any[] = ua?.Units ?? [];
      for (const uRef of units) {
        const uid = uRef?.value;
        if (!uid) continue;
        const unitToMeters = getLengthUnitToMeters(api, modelID, uid);
        if (unitToMeters && unitToMeters > 0) return 1 / unitToMeters;
      }
    }
  } catch {
    // mặc định mét nếu không đọc được đơn vị
  }
  return 1;
}

function axis2Placement3DToMatrix(api: WebIFC.IfcAPI, modelID: number, p3dId: number): THREE.Matrix4 {
  const p3d = api.GetLine(modelID, p3dId);
  const locLine = p3d?.Location?.value ? api.GetLine(modelID, p3d.Location.value) : null;
  const coords: number[] = (locLine?.Coordinates ?? []).map((c: any) => Number(c?.value ?? c ?? 0));
  const lx = coords[0] ?? 0, ly = coords[1] ?? 0, lz = coords[2] ?? 0;

  const axisLine = p3d?.Axis?.value ? api.GetLine(modelID, p3d.Axis.value) : null;
  const ax: number[] = (axisLine?.DirectionRatios ?? []).map((c: any) => Number(c?.value ?? c ?? 0));
  const zVec = ax.length >= 3 ? new THREE.Vector3(ax[0], ax[1], ax[2]).normalize() : new THREE.Vector3(0, 0, 1);

  const refLine = p3d?.RefDirection?.value ? api.GetLine(modelID, p3d.RefDirection.value) : null;
  const rx: number[] = (refLine?.DirectionRatios ?? []).map((c: any) => Number(c?.value ?? c ?? 0));
  let xVec = rx.length >= 3 ? new THREE.Vector3(rx[0], rx[1], rx[2]).normalize() : new THREE.Vector3(1, 0, 0);
  // trực giao hoá X với Z
  xVec = xVec.clone().addScaledVector(zVec, -xVec.dot(zVec));
  if (xVec.lengthSq() < 1e-10) {
    xVec = Math.abs(zVec.z) < 0.9 ? new THREE.Vector3(0, 0, 1).cross(zVec) : new THREE.Vector3(1, 0, 0).cross(zVec);
  }
  xVec.normalize();
  const yVec = new THREE.Vector3().crossVectors(zVec, xVec).normalize();

  return new THREE.Matrix4().makeBasis(xVec, yVec, zVec).setPosition(lx, ly, lz);
}

function getLocalPlacementWorldMatrix(api: WebIFC.IfcAPI, modelID: number, placementId: number | undefined): THREE.Matrix4 {
  if (!placementId) return new THREE.Matrix4();
  const lp = api.GetLine(modelID, placementId);
  if (!lp) return new THREE.Matrix4();
  const parentM = lp.PlacementRelTo?.value ? getLocalPlacementWorldMatrix(api, modelID, lp.PlacementRelTo.value) : new THREE.Matrix4();
  const relM = lp.RelativePlacement?.value ? axis2Placement3DToMatrix(api, modelID, lp.RelativePlacement.value) : new THREE.Matrix4();
  return parentM.multiply(relM);
}

function createAxis2Placement3DFromMatrix(
  api: WebIFC.IfcAPI,
  modelID: number,
  m: THREE.Matrix4,
  allocId: () => number,
): number {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  m.decompose(pos, quat, scale);
  const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(quat).normalize();
  const zAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();

  const ptId = allocId();
  api.WriteRawLineData(modelID, {
    ID: ptId,
    type: WebIFC.IFCCARTESIANPOINT,
    arguments: [[
      new WebIFC.IFC4.IfcLengthMeasure(pos.x),
      new WebIFC.IFC4.IfcLengthMeasure(pos.y),
      new WebIFC.IFC4.IfcLengthMeasure(pos.z),
    ]],
  });

  const dzId = allocId();
  api.WriteRawLineData(modelID, {
    ID: dzId,
    type: WebIFC.IFCDIRECTION,
    arguments: [[
      new WebIFC.IFC4.IfcReal(zAxis.x),
      new WebIFC.IFC4.IfcReal(zAxis.y),
      new WebIFC.IFC4.IfcReal(zAxis.z),
    ]],
  });

  const dxId = allocId();
  api.WriteRawLineData(modelID, {
    ID: dxId,
    type: WebIFC.IFCDIRECTION,
    arguments: [[
      new WebIFC.IFC4.IfcReal(xAxis.x),
      new WebIFC.IFC4.IfcReal(xAxis.y),
      new WebIFC.IFC4.IfcReal(xAxis.z),
    ]],
  });

  const p3dId = allocId();
  api.WriteRawLineData(modelID, {
    ID: p3dId,
    type: WebIFC.IFCAXIS2PLACEMENT3D,
    arguments: [
      { type: 5, value: ptId },
      { type: 5, value: dzId },
      { type: 5, value: dxId },
    ],
  });
  return p3dId;
}

function sanitizeRawArg(a: any): any {
  if (Array.isArray(a)) return a.map(sanitizeRawArg);
  if (a && typeof a === 'object' && a.type === 4 && !a.name) {
    const num = Number(a.value ?? a._representationValue ?? a._internalValue ?? 0);
    return new WebIFC.IFC4.IfcReal(Number.isFinite(num) ? num : 0);
  }
  return a;
}

function isIdentityMatrix(m: THREE.Matrix4, eps = 1e-6): boolean {
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    const expected = i % 5 === 0 ? 1 : 0;
    if (Math.abs(e[i] - expected) > eps) return false;
  }
  return true;
}

/**
 * Bọc mỗi IfcShapeRepresentation của IfcProductDefinitionShape trong IfcRepresentationMap + IfcMappedItem
 * với IfcCartesianTransformationOperator3DnonUniform để áp dụng Scale [sx, sy, sz] quanh tâm đối tượng.
 */
function createScaledProductDefinitionShape(
  api: WebIFC.IfcAPI,
  modelID: number,
  pdsId: number,
  mWorldOld: THREE.Matrix4,
  initCenterMeters: [number, number, number],
  scaleVec: [number, number, number],
  metersToIfc: number,
  allocId: () => number,
): number | null {
  const pds = api.GetLine(modelID, pdsId);
  const reps: any[] = pds?.Representations ?? [];
  if (!reps.length) return null;

  const [sx, sy, sz] = scaleVec;
  const cWorldIfc = new THREE.Vector3(
    initCenterMeters[0] * metersToIfc,
    initCenterMeters[1] * metersToIfc,
    initCenterMeters[2] * metersToIfc,
  );
  const cLocal = cWorldIfc.applyMatrix4(mWorldOld.clone().invert());

  const zeroPtId = allocId();
  api.WriteRawLineData(modelID, {
    ID: zeroPtId,
    type: WebIFC.IFCCARTESIANPOINT,
    arguments: [[
      new WebIFC.IFC4.IfcLengthMeasure(0),
      new WebIFC.IFC4.IfcLengthMeasure(0),
      new WebIFC.IFC4.IfcLengthMeasure(0),
    ]],
  });
  const originP3dId = allocId();
  api.WriteRawLineData(modelID, {
    ID: originP3dId,
    type: WebIFC.IFCAXIS2PLACEMENT3D,
    arguments: [{ type: 5, value: zeroPtId }, null, null],
  });

  const locPtId = allocId();
  api.WriteRawLineData(modelID, {
    ID: locPtId,
    type: WebIFC.IFCCARTESIANPOINT,
    arguments: [[
      new WebIFC.IFC4.IfcLengthMeasure((1 - sx) * cLocal.x),
      new WebIFC.IFC4.IfcLengthMeasure((1 - sy) * cLocal.y),
      new WebIFC.IFC4.IfcLengthMeasure((1 - sz) * cLocal.z),
    ]],
  });
  const xformOpId = allocId();
  api.WriteRawLineData(modelID, {
    ID: xformOpId,
    type: WebIFC.IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM,
    arguments: [
      null,
      null,
      { type: 5, value: locPtId },
      new WebIFC.IFC4.IfcReal(sx),
      null,
      new WebIFC.IFC4.IfcReal(sy),
      new WebIFC.IFC4.IfcReal(sz),
    ],
  });

  const newRepRefs: { type: number; value: number }[] = [];
  for (const repRef of reps) {
    const rid = repRef?.value as number | undefined;
    if (!rid) continue;
    const repRaw = api.GetRawLineData(modelID, rid);
    if (!repRaw?.arguments?.[0]) {
      newRepRefs.push({ type: 5, value: rid });
      continue;
    }
    const repMapId = allocId();
    api.WriteRawLineData(modelID, {
      ID: repMapId,
      type: WebIFC.IFCREPRESENTATIONMAP,
      arguments: [
        { type: 5, value: originP3dId },
        { type: 5, value: rid },
      ],
    });
    const mappedItemId = allocId();
    api.WriteRawLineData(modelID, {
      ID: mappedItemId,
      type: WebIFC.IFCMAPPEDITEM,
      arguments: [
        { type: 5, value: repMapId },
        { type: 5, value: xformOpId },
      ],
    });
    const newRepId = allocId();
    api.WriteRawLineData(modelID, {
      ID: newRepId,
      type: WebIFC.IFCSHAPEREPRESENTATION,
      arguments: [
        repRaw.arguments[0], // ContextOfItems
        repRaw.arguments[1] ?? { type: 1, value: 'Body' },
        { type: 1, value: 'MappedRepresentation' },
        [{ type: 5, value: mappedItemId }],
      ],
    });
    newRepRefs.push({ type: 5, value: newRepId });
  }
  if (!newRepRefs.length) return null;

  const pdsRaw = api.GetRawLineData(modelID, pdsId);
  const newPdsId = allocId();
  api.WriteRawLineData(modelID, {
    ID: newPdsId,
    type: WebIFC.IFCPRODUCTDEFINITIONSHAPE,
    arguments: [
      pdsRaw?.arguments?.[0] ?? null,
      pdsRaw?.arguments?.[1] ?? null,
      newRepRefs,
    ],
  });
  return newPdsId;
}

function collectRefs(arg: any, out: number[]) {
  if (Array.isArray(arg)) {
    for (let i = 0; i < arg.length; i++) collectRefs(arg[i], out);
  } else if (arg && typeof arg === 'object' && arg.type === 5 && typeof arg.value === 'number') {
    out.push(arg.value);
  }
}

function cleanRelationshipsForDeleted(
  api: WebIFC.IfcAPI,
  modelID: number,
  deletedIds: Set<number>,
): void {
  const relIds = api.GetLineIDsWithType(modelID, WebIFC.IFCRELATIONSHIP, true);
  for (let i = 0; i < relIds.size(); i++) {
    const rid = relIds.get(i);
    if (deletedIds.has(rid)) continue;
    const raw = api.GetRawLineData(modelID, rid);
    if (!raw?.arguments) continue;
    let changed = false;
    let dropRel = false;
    for (let a = 0; a < raw.arguments.length; a++) {
      const arg = raw.arguments[a];
      if (Array.isArray(arg)) {
        const filtered = arg.filter((r: any) => !(r && typeof r === 'object' && r.type === 5 && deletedIds.has(r.value)));
        if (filtered.length !== arg.length) {
          changed = true;
          raw.arguments[a] = filtered;
          if (filtered.length === 0) { dropRel = true; break; }
        }
      } else if (a >= 4 && arg && typeof arg === 'object' && arg.type === 5 && deletedIds.has(arg.value)) {
        dropRel = true;
        break;
      }
    }
    if (dropRel) {
      deletedIds.add(rid);
      api.DeleteLine(modelID, rid);
    } else if (changed) {
      raw.arguments = raw.arguments.map(sanitizeRawArg);
      api.WriteRawLineData(modelID, raw);
    }
  }
}

/**
 * Dọn các quan hệ trỏ tới `deletedIds`, các `IfcTypeObject` không còn được dùng,
 * và xóa dây chuyền toàn bộ thực thể mồ côi (hình học, placement, thuộc tính...)
 * không còn được thực thể sống nào tham chiếu.
 */
function pruneDeletedAndOrphans(
  api: WebIFC.IfcAPI,
  modelID: number,
  deletedIds: Set<number>,
): void {
  // 1. Dọn tham chiếu trong các IfcRelationship tới những object đã xóa; xóa quan hệ rỗng / mất đầu nối 1-1
  cleanRelationshipsForDeleted(api, modelID, deletedIds);

  // 2. Xóa các IfcTypeObject không còn được IfcRelDefinesByType nào dùng (tránh giữ lại RepresentationMap/Brep của type đã xóa hết instance)
  const usedTypes = new Set<number>();
  const relTypeIds = api.GetLineIDsWithType(modelID, WebIFC.IFCRELDEFINESBYTYPE, true);
  for (let i = 0; i < relTypeIds.size(); i++) {
    const rid = relTypeIds.get(i);
    if (deletedIds.has(rid)) continue;
    const raw = api.GetRawLineData(modelID, rid);
    const tid = raw?.arguments?.[5]?.value as number | undefined;
    if (tid) usedTypes.add(tid);
  }
  const allTypes = api.GetLineIDsWithType(modelID, WebIFC.IFCTYPEOBJECT, true);
  let droppedTypes = 0;
  for (let i = 0; i < allTypes.size(); i++) {
    const tid = allTypes.get(i);
    if (!deletedIds.has(tid) && !usedTypes.has(tid)) {
      deletedIds.add(tid);
      api.DeleteLine(modelID, tid);
      droppedTypes++;
    }
  }
  if (droppedTypes > 0) cleanRelationshipsForDeleted(api, modelID, deletedIds);

  // 3. Tập thực thể gốc không bao giờ xóa theo cascade (trừ khi đã nằm trong deletedIds)
  const protectedIds = new Set<number>();
  const protectedTypes = [
    WebIFC.IFCPROJECT,
    WebIFC.IFCPRODUCT,
    WebIFC.IFCRELATIONSHIP,
    WebIFC.IFCREPRESENTATIONCONTEXT,
    WebIFC.IFCUNITASSIGNMENT,
    WebIFC.IFCOWNERHISTORY,
    WebIFC.IFCMATERIAL,
    WebIFC.IFCSTYLEDITEM,
    WebIFC.IFCPRESENTATIONLAYERASSIGNMENT,
  ];
  for (const t of protectedTypes) {
    const ids = api.GetLineIDsWithType(modelID, t, true);
    for (let i = 0; i < ids.size(); i++) {
      const id = ids.get(i);
      if (!deletedIds.has(id)) protectedIds.add(id);
    }
  }

  // 4. Đếm bậc vào (refCount) và danh sách con (refsOut) của các dòng còn sống
  const allIds = api.GetAllLines(modelID);
  const aliveIds: number[] = [];
  const refsOut = new Map<number, number[]>();
  const refCount = new Map<number, number>();
  const styledByItem = new Map<number, number[]>();
  for (let i = 0; i < allIds.size(); i++) {
    const id = allIds.get(i);
    if (deletedIds.has(id)) continue;
    const raw = api.GetRawLineData(modelID, id);
    if (!raw?.arguments) continue;
    aliveIds.push(id);
    const refs: number[] = [];
    if (raw.type === WebIFC.IFCSTYLEDITEM) {
      // IfcStyledItem trỏ ngược tới Item: chỉ sống khi Item còn sống, không được giữ Item sống
      const itemRef = raw.arguments[0]?.type === 5 ? (raw.arguments[0].value as number) : null;
      if (itemRef) {
        const arr = styledByItem.get(itemRef);
        if (arr) arr.push(id); else styledByItem.set(itemRef, [id]);
      }
      for (let a = 1; a < raw.arguments.length; a++) collectRefs(raw.arguments[a], refs);
    } else if (raw.type === WebIFC.IFCPRESENTATIONLAYERASSIGNMENT) {
      // AssignedItems (arg[2]) không giữ ShapeRepresentation của object đã xóa
      for (let a = 0; a < raw.arguments.length; a++) if (a !== 2) collectRefs(raw.arguments[a], refs);
    } else {
      for (let a = 0; a < raw.arguments.length; a++) collectRefs(raw.arguments[a], refs);
    }
    if (refs.length) {
      refsOut.set(id, refs);
      for (let r = 0; r < refs.length; r++) {
        const tgt = refs[r];
        refCount.set(tgt, (refCount.get(tgt) ?? 0) + 1);
      }
    }
  }

  // 5. Cascade xóa mọi thực thể không nằm trong protectedIds có refCount === 0
  const queue: number[] = [];
  for (const id of aliveIds) {
    if (!protectedIds.has(id) && (refCount.get(id) ?? 0) === 0) queue.push(id);
  }
  while (queue.length) {
    const id = queue.pop()!;
    if (deletedIds.has(id)) continue;
    deletedIds.add(id);
    api.DeleteLine(modelID, id);
    for (const sid of styledByItem.get(id) ?? []) {
      protectedIds.delete(sid);
      queue.push(sid);
    }
    const children = refsOut.get(id);
    if (!children) continue;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (deletedIds.has(child) || protectedIds.has(child)) continue;
      const next = (refCount.get(child) ?? 0) - 1;
      refCount.set(child, next);
      if (next <= 0) queue.push(child);
    }
  }

  // 6. Dọn AssignedItems trong IfcPresentationLayerAssignment trỏ tới các item đã bị xóa
  const layerIds = api.GetLineIDsWithType(modelID, WebIFC.IFCPRESENTATIONLAYERASSIGNMENT, true);
  for (let i = 0; i < layerIds.size(); i++) {
    const lid = layerIds.get(i);
    if (deletedIds.has(lid)) continue;
    const raw = api.GetRawLineData(modelID, lid);
    if (!raw?.arguments || !Array.isArray(raw.arguments[2])) continue;
    const filtered = raw.arguments[2].filter((r: any) => !(r && typeof r === 'object' && r.type === 5 && deletedIds.has(r.value)));
    if (filtered.length === 0) {
      deletedIds.add(lid);
      api.DeleteLine(modelID, lid);
    } else if (filtered.length !== raw.arguments[2].length) {
      raw.arguments[2] = filtered;
      raw.arguments = raw.arguments.map(sanitizeRawArg);
      api.WriteRawLineData(modelID, raw);
    }
  }
}

export interface SaveIfcResult {
  data: Uint8Array;
  applied: number;
  skipped: number;
}

export async function applyModifyChangesToIfc(
  ifcBuffer: ArrayBuffer,
  changes: ModifyChange[],
): Promise<SaveIfcResult> {
  let stage = 'init';
  const api = await getIfcApi();
  stage = 'openModel';
  const modelID = api.OpenModel(new Uint8Array(ifcBuffer));
  try {
    stage = 'units';
    const metersToIfc = getMetersToIfcFactor(api, modelID);

    // Lập bảng GlobalId -> expressID cho mọi IfcProduct và đếm ref của IfcLocalPlacement
    stage = 'indexProducts';
    const guidToExpress = new Map<string, number>();
    const placementRefCount = new Map<number, number>();
    const bumpPlacementRef = (pid: number | undefined) => {
      if (!pid) return;
      placementRefCount.set(pid, (placementRefCount.get(pid) ?? 0) + 1);
    };
    const prodIds = api.GetLineIDsWithType(modelID, WebIFC.IFCPRODUCT, true);
    for (let i = 0; i < prodIds.size(); i++) {
      const id = prodIds.get(i);
      const line = api.GetLine(modelID, id);
      const g = line?.GlobalId?.value;
      if (typeof g === 'string' && g) guidToExpress.set(g, id);
      bumpPlacementRef(line?.ObjectPlacement?.value);
    }
    const lpIds = api.GetLineIDsWithType(modelID, WebIFC.IFCLOCALPLACEMENT);
    for (let i = 0; i < lpIds.size(); i++) {
      const lp = api.GetLine(modelID, lpIds.get(i));
      bumpPlacementRef(lp?.PlacementRelTo?.value);
    }

    // Lập bảng expressID -> các quan hệ chứa nó (để duplicate/delete)
    stage = 'indexRels';
    const relArg4Map = new Map<number, number[]>();
    for (const relType of [
      WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE,
      WebIFC.IFCRELDEFINESBYPROPERTIES,
      WebIFC.IFCRELDEFINESBYTYPE,
      WebIFC.IFCRELASSOCIATESMATERIAL,
      WebIFC.IFCRELASSIGNSTOGROUP,
    ]) {
      const relIds = api.GetLineIDsWithType(modelID, relType);
      for (let i = 0; i < relIds.size(); i++) {
        const rid = relIds.get(i);
        const raw = api.GetRawLineData(modelID, rid);
        const list = raw?.arguments?.[4];
        if (!Array.isArray(list)) continue;
        for (const ref of list) {
          const eid = ref?.value;
          if (!eid) continue;
          const arr = relArg4Map.get(eid);
          if (arr) arr.push(rid); else relArg4Map.set(eid, [rid]);
        }
      }
    }
    const relAggMap = new Map<number, number[]>();
    const relAggIds = api.GetLineIDsWithType(modelID, WebIFC.IFCRELAGGREGATES);
    for (let i = 0; i < relAggIds.size(); i++) {
      const rid = relAggIds.get(i);
      const rel = api.GetLine(modelID, rid);
      for (const ref of rel?.RelatedObjects ?? []) {
        const eid = ref?.value;
        if (!eid) continue;
        const arr = relAggMap.get(eid);
        if (arr) arr.push(rid); else relAggMap.set(eid, [rid]);
      }
    }
    const relVoidsMap = new Map<number, { relId: number; openingId: number }[]>();
    const relVoidsIds = api.GetLineIDsWithType(modelID, WebIFC.IFCRELVOIDSELEMENT);
    for (let i = 0; i < relVoidsIds.size(); i++) {
      const rid = relVoidsIds.get(i);
      const rel = api.GetLine(modelID, rid);
      const hostId = rel?.RelatingBuildingElement?.value as number | undefined;
      const openId = rel?.RelatedOpeningElement?.value as number | undefined;
      if (!hostId || !openId) continue;
      const arr = relVoidsMap.get(hostId);
      if (arr) arr.push({ relId: rid, openingId: openId });
      else relVoidsMap.set(hostId, [{ relId: rid, openingId: openId }]);
    }

    // Khớp trực tiếp theo expressID (#78008) hoặc GlobalId ngay trong web-ifc (không gọi API ODA)
    stage = 'resolveHandles';
    const handleToExpress = new Map<string, number | null>();
    const uniqueHandles = [...new Set(changes.map(c => c.sourceHandle))];
    for (const srcH of uniqueHandles) {
      if (guidToExpress.has(srcH)) {
        handleToExpress.set(srcH, guidToExpress.get(srcH)!);
        continue;
      }
      const numMatch = srcH.match(/^#?(\d+)$/);
      if (numMatch) {
        const eid = Number(numMatch[1]);
        try {
          const line = api.GetLine(modelID, eid);
          if (line && line.GlobalId) {
            handleToExpress.set(srcH, eid);
            continue;
          }
        } catch {
          // không tìm thấy theo expressID
        }
      }
      handleToExpress.set(srcH, null);
    }

    let nextId = api.GetMaxExpressID(modelID) + 1;
    const allocId = () => nextId++;
    let applied = 0;
    let skipped = 0;
    const deletedIds = new Set<number>();

    // Snapshot thông tin gốc trước khi sửa, đồng thời chạy duplicate -> transform -> delete
    // để bản gốc bị Move/Rotate/Scale/Delete không làm sai lệch bản Duplicate.
    const kindOrder: Record<ModifyChange['kind'], number> = { duplicate: 0, transform: 1, delete: 2 };
    const orderedChanges = [...changes].sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]);

    const origSnapshot = new Map<number, {
      oldPlacementId?: number;
      mWorldOld: THREE.Matrix4;
      parentId?: number;
      mParent: THREE.Matrix4;
      repId?: number;
    }>();
    for (const srcH of uniqueHandles) {
      const eid = handleToExpress.get(srcH);
      if (!eid) continue;
      const prod = api.GetLine(modelID, eid);
      if (!prod) continue;
      const oldPlacementId = prod.ObjectPlacement?.value as number | undefined;
      const mWorldOld = getLocalPlacementWorldMatrix(api, modelID, oldPlacementId);
      const oldLp = oldPlacementId ? api.GetLine(modelID, oldPlacementId) : null;
      const parentId = oldLp?.PlacementRelTo?.value as number | undefined;
      const mParent = parentId ? getLocalPlacementWorldMatrix(api, modelID, parentId) : new THREE.Matrix4();
      origSnapshot.set(eid, {
        oldPlacementId,
        mWorldOld,
        parentId,
        mParent,
        repId: prod.Representation?.value as number | undefined,
      });
    }

    for (const ch of orderedChanges) {
      stage = `apply:${ch.kind}:${ch.sourceHandle}`;
      const expressID = handleToExpress.get(ch.sourceHandle) ?? null;
      if (!expressID) { skipped++; continue; }
      const snap = origSnapshot.get(expressID);
      const prod = api.GetLine(modelID, expressID);
      if (!prod || !snap) { skipped++; continue; }

      if (ch.kind === 'transform' && ch.matrix) {
        const mDelta = threeMatrixToIfc(ch.matrix, metersToIfc);
        const { oldPlacementId, mWorldOld, parentId, mParent, repId } = snap;

        let newLpIdToAssign: number | null = null;
        if (!isIdentityMatrix(mDelta)) {
          const mWorldNew = mDelta.clone().multiply(mWorldOld);
          const mRelNew = mParent.clone().invert().multiply(mWorldNew);
          const newP3dId = createAxis2Placement3DFromMatrix(api, modelID, mRelNew, allocId);

          if (oldPlacementId && (placementRefCount.get(oldPlacementId) ?? 0) <= 1) {
            api.WriteRawLineData(modelID, {
              ID: oldPlacementId,
              type: WebIFC.IFCLOCALPLACEMENT,
              arguments: [
                parentId ? { type: 5, value: parentId } : null,
                { type: 5, value: newP3dId },
              ],
            });
          } else {
            const newLpId = allocId();
            api.WriteRawLineData(modelID, {
              ID: newLpId,
              type: WebIFC.IFCLOCALPLACEMENT,
              arguments: [
                parentId ? { type: 5, value: parentId } : null,
                { type: 5, value: newP3dId },
              ],
            });
            newLpIdToAssign = newLpId;
          }
        }

        let newPdsIdToAssign: number | null = null;
        if (ch.scale && ch.initCenter && repId) {
          newPdsIdToAssign = createScaledProductDefinitionShape(
            api,
            modelID,
            repId,
            mWorldOld,
            ch.initCenter,
            ch.scale,
            metersToIfc,
            allocId,
          );
        }

        if (newLpIdToAssign !== null || newPdsIdToAssign !== null) {
          const prodRaw = api.GetRawLineData(modelID, expressID);
          prodRaw.arguments = prodRaw.arguments.map(sanitizeRawArg);
          if (newLpIdToAssign !== null) prodRaw.arguments[5] = { type: 5, value: newLpIdToAssign };
          if (newPdsIdToAssign !== null) prodRaw.arguments[6] = { type: 5, value: newPdsIdToAssign };
          api.WriteRawLineData(modelID, prodRaw);
        }
        // Cập nhật placement cho các lỗ đục (IfcOpeningElement) gắn với đối tượng nếu placement của đối tượng đã đổi ID
        if (newLpIdToAssign !== null) {
          for (const { openingId } of relVoidsMap.get(expressID) ?? []) {
            const openProd = api.GetLine(modelID, openingId);
            const openLpId = openProd?.ObjectPlacement?.value as number | undefined;
            if (!openLpId) continue;
            const openLp = api.GetLine(modelID, openLpId);
            const openRelTo = openLp?.PlacementRelTo?.value as number | undefined;
            if (openRelTo === oldPlacementId) {
              if ((placementRefCount.get(openLpId) ?? 0) <= 1) {
                const openLpRaw = api.GetRawLineData(modelID, openLpId);
                openLpRaw.arguments[0] = { type: 5, value: newLpIdToAssign };
                api.WriteRawLineData(modelID, openLpRaw);
              } else {
                const newOpenLpId = allocId();
                api.WriteRawLineData(modelID, {
                  ID: newOpenLpId,
                  type: WebIFC.IFCLOCALPLACEMENT,
                  arguments: [
                    { type: 5, value: newLpIdToAssign },
                    openLp?.RelativePlacement?.value ? { type: 5, value: openLp.RelativePlacement.value } : null,
                  ],
                });
                const openRaw = api.GetRawLineData(modelID, openingId);
                openRaw.arguments = openRaw.arguments.map(sanitizeRawArg);
                openRaw.arguments[5] = { type: 5, value: newOpenLpId };
                api.WriteRawLineData(modelID, openRaw);
              }
            } else {
              const mOpenWorldOld = getLocalPlacementWorldMatrix(api, modelID, openLpId);
              const mOpenParent = openRelTo ? getLocalPlacementWorldMatrix(api, modelID, openRelTo) : new THREE.Matrix4();
              const mOpenRelNew = mOpenParent.clone().invert().multiply(mDelta.clone().multiply(mOpenWorldOld));
              const newOpenP3dId = createAxis2Placement3DFromMatrix(api, modelID, mOpenRelNew, allocId);
              if ((placementRefCount.get(openLpId) ?? 0) <= 1) {
                api.WriteRawLineData(modelID, {
                  ID: openLpId,
                  type: WebIFC.IFCLOCALPLACEMENT,
                  arguments: [openRelTo ? { type: 5, value: openRelTo } : null, { type: 5, value: newOpenP3dId }],
                });
              } else {
                const newOpenLpId = allocId();
                api.WriteRawLineData(modelID, {
                  ID: newOpenLpId,
                  type: WebIFC.IFCLOCALPLACEMENT,
                  arguments: [openRelTo ? { type: 5, value: openRelTo } : null, { type: 5, value: newOpenP3dId }],
                });
                const openRaw = api.GetRawLineData(modelID, openingId);
                openRaw.arguments = openRaw.arguments.map(sanitizeRawArg);
                openRaw.arguments[5] = { type: 5, value: newOpenLpId };
                api.WriteRawLineData(modelID, openRaw);
              }
            }
          }
        }
        applied++;
      } else if (ch.kind === 'duplicate' && ch.matrix) {
        const mDelta = threeMatrixToIfc(ch.matrix, metersToIfc);
        const { mWorldOld, parentId, mParent, repId } = snap;
        const mWorldNew = mDelta.clone().multiply(mWorldOld);
        const mRelNew = mParent.clone().invert().multiply(mWorldNew);
        const newP3dId = createAxis2Placement3DFromMatrix(api, modelID, mRelNew, allocId);
        const newLpId = allocId();
        api.WriteRawLineData(modelID, {
          ID: newLpId,
          type: WebIFC.IFCLOCALPLACEMENT,
          arguments: [
            parentId ? { type: 5, value: parentId } : null,
            { type: 5, value: newP3dId },
          ],
        });

        let newPdsIdToAssign: number | null = null;
        if (ch.scale && ch.initCenter && repId) {
          newPdsIdToAssign = createScaledProductDefinitionShape(
            api,
            modelID,
            repId,
            mWorldOld,
            ch.initCenter,
            ch.scale,
            metersToIfc,
            allocId,
          );
        }

        const prodRaw = api.GetRawLineData(modelID, expressID);
        const cloneId = allocId();
        const cloneArgs = prodRaw.arguments.map(sanitizeRawArg);
        cloneArgs[0] = new WebIFC.IFC4.IfcGloballyUniqueId(generateIfcGuid());
        cloneArgs[5] = { type: 5, value: newLpId };
        if (newPdsIdToAssign !== null) cloneArgs[6] = { type: 5, value: newPdsIdToAssign };
        api.WriteRawLineData(modelID, { ID: cloneId, type: prodRaw.type, arguments: cloneArgs });

        for (const rid of relArg4Map.get(expressID) ?? []) {
          const relRaw = api.GetRawLineData(modelID, rid);
          if (relRaw && Array.isArray(relRaw.arguments[4])) {
            relRaw.arguments[4].push({ type: 5, value: cloneId });
            api.WriteRawLineData(modelID, relRaw);
          }
        }
        const aggRels = relAggMap.get(expressID) ?? [];
        for (const rid of aggRels) {
          const relRaw = api.GetRawLineData(modelID, rid);
          if (relRaw && Array.isArray(relRaw.arguments[5])) {
            relRaw.arguments[5].push({ type: 5, value: cloneId });
            api.WriteRawLineData(modelID, relRaw);
          }
        }
        for (const { relId, openingId } of relVoidsMap.get(expressID) ?? []) {
          const openRaw = api.GetRawLineData(modelID, openingId);
          if (!openRaw) continue;
          const cloneOpenId = allocId();
          const cloneOpenArgs = openRaw.arguments.map(sanitizeRawArg);
          cloneOpenArgs[0] = new WebIFC.IFC4.IfcGloballyUniqueId(generateIfcGuid());
          const openLpId = openRaw.arguments[5]?.value as number | undefined;
          if (openLpId) {
            const openLp = api.GetLine(modelID, openLpId);
            const openRelTo = openLp?.PlacementRelTo?.value as number | undefined;
            const newOpenLpId = allocId();
            if (openRelTo === snap.oldPlacementId) {
              api.WriteRawLineData(modelID, {
                ID: newOpenLpId,
                type: WebIFC.IFCLOCALPLACEMENT,
                arguments: [
                  { type: 5, value: newLpId },
                  openLp?.RelativePlacement?.value ? { type: 5, value: openLp.RelativePlacement.value } : null,
                ],
              });
            } else {
              const mOpenWorldOld = getLocalPlacementWorldMatrix(api, modelID, openLpId);
              const mOpenParent = openRelTo ? getLocalPlacementWorldMatrix(api, modelID, openRelTo) : new THREE.Matrix4();
              const mOpenRelNew = mOpenParent.clone().invert().multiply(mDelta.clone().multiply(mOpenWorldOld));
              const newOpenP3dId = createAxis2Placement3DFromMatrix(api, modelID, mOpenRelNew, allocId);
              api.WriteRawLineData(modelID, {
                ID: newOpenLpId,
                type: WebIFC.IFCLOCALPLACEMENT,
                arguments: [openRelTo ? { type: 5, value: openRelTo } : null, { type: 5, value: newOpenP3dId }],
              });
            }
            cloneOpenArgs[5] = { type: 5, value: newOpenLpId };
          }
          api.WriteRawLineData(modelID, { ID: cloneOpenId, type: openRaw.type, arguments: cloneOpenArgs });
          const relRaw = api.GetRawLineData(modelID, relId);
          const cloneRelId = allocId();
          const cloneRelArgs = relRaw.arguments.map(sanitizeRawArg);
          cloneRelArgs[0] = new WebIFC.IFC4.IfcGloballyUniqueId(generateIfcGuid());
          cloneRelArgs[4] = { type: 5, value: cloneId };
          cloneRelArgs[5] = { type: 5, value: cloneOpenId };
          api.WriteRawLineData(modelID, { ID: cloneRelId, type: relRaw.type, arguments: cloneRelArgs });
        }
        applied++;
      } else if (ch.kind === 'delete') {
        // Các quan hệ arg[4]/arg[5] sẽ được pruneDeletedAndOrphans dọn đồng loạt sau vòng lặp
        for (const { relId, openingId } of relVoidsMap.get(expressID) ?? []) {
          deletedIds.add(relId);
          deletedIds.add(openingId);
          api.DeleteLine(modelID, relId);
          api.DeleteLine(modelID, openingId);
        }
        deletedIds.add(expressID);
        api.DeleteLine(modelID, expressID);
        applied++;
      }
    }

    if (deletedIds.size > 0) {
      stage = 'pruneOrphans';
      pruneDeletedAndOrphans(api, modelID, deletedIds);
    }

    stage = 'saveModel';
    const data = api.SaveModel(modelID);
    return { data, applied, skipped };
  } catch (err) {
    throw new Error(`[${stage}] ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    api.CloseModel(modelID);
  }
}

export function downloadModifiedIfc(data: Uint8Array, originalName: string) {
  const base = originalName.replace(/\.ifc$/i, '');
  const filename = `${base}_modified.ifc`;
  triggerBlobDownload(new Blob([data as BlobPart], { type: 'application/octet-stream' }), filename);
}
