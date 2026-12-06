import * as THREE from 'three';
import * as WebIFC from 'web-ifc';
import type { ModifyChange } from 'vsfx-viewer';
import { getOdaProperties, toOdaHandle, triggerBlobDownload } from './odaApi';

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

// Hệ toạ độ BIM/IFC (Z-up) -> Three.js (Y-up): X_three = X_ifc, Y_three = Z_ifc, Z_three = -Y_ifc
const B_IFC_TO_THREE = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
);
const B_THREE_TO_IFC = B_IFC_TO_THREE.clone().invert();

function threeMatrixToIfc(mThreeArr: number[], metersToIfc: number): THREE.Matrix4 {
  const mThree = new THREE.Matrix4().fromArray(mThreeArr);
  const mIfc = B_THREE_TO_IFC.clone().multiply(mThree).multiply(B_IFC_TO_THREE);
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

function getMetersToIfcFactor(api: WebIFC.IfcAPI, modelID: number): number {
  try {
    const unitAssignIds = api.GetLineIDsWithType(modelID, WebIFC.IFCUNITASSIGNMENT);
    for (let i = 0; i < unitAssignIds.size(); i++) {
      const ua = api.GetLine(modelID, unitAssignIds.get(i));
      const units: any[] = ua?.Units ?? [];
      for (const uRef of units) {
        const uid = uRef?.value;
        if (!uid) continue;
        const u = api.GetLine(modelID, uid);
        if (u?.UnitType?.value === 'LENGTHUNIT' && u?.Name?.value === 'METRE') {
          const p = u?.Prefix?.value;
          if (p === 'MILLI') return 1000;
          if (p === 'CENTI') return 100;
          if (p === 'DECI') return 10;
          if (p === 'KILO') return 0.001;
          return 1;
        }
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

function createAxis2Placement3DFromMatrix(api: WebIFC.IfcAPI, modelID: number, m: THREE.Matrix4): number {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  m.decompose(pos, quat, scale);
  const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(quat).normalize();
  const zAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();

  const pt = api.CreateIfcEntity(modelID, WebIFC.IFCCARTESIANPOINT, [
    { type: 4, value: pos.x, name: 'IFCLENGTHMEASURE' },
    { type: 4, value: pos.y, name: 'IFCLENGTHMEASURE' },
    { type: 4, value: pos.z, name: 'IFCLENGTHMEASURE' },
  ]);
  api.WriteLine(modelID, pt);

  const dirZ = api.CreateIfcEntity(modelID, WebIFC.IFCDIRECTION, [
    { type: 4, value: zAxis.x, name: 'IFCREAL' },
    { type: 4, value: zAxis.y, name: 'IFCREAL' },
    { type: 4, value: zAxis.z, name: 'IFCREAL' },
  ]);
  api.WriteLine(modelID, dirZ);

  const dirX = api.CreateIfcEntity(modelID, WebIFC.IFCDIRECTION, [
    { type: 4, value: xAxis.x, name: 'IFCREAL' },
    { type: 4, value: xAxis.y, name: 'IFCREAL' },
    { type: 4, value: xAxis.z, name: 'IFCREAL' },
  ]);
  api.WriteLine(modelID, dirX);

  const p3d = api.CreateIfcEntity(
    modelID,
    WebIFC.IFCAXIS2PLACEMENT3D,
    new WebIFC.Handle(pt.expressID),
    new WebIFC.Handle(dirZ.expressID),
    new WebIFC.Handle(dirX.expressID),
  );
  api.WriteLine(modelID, p3d);
  return p3d.expressID;
}

function extractGlobalIdFromProps(props: Record<string, any> | null): string | null {
  if (!props) return null;
  for (const group of Object.values(props)) {
    if (!group || typeof group !== 'object') continue;
    for (const [k, v] of Object.entries(group)) {
      if (/global\s*id|guid/i.test(k) && typeof v === 'string' && v.trim().length >= 20) {
        return v.trim();
      }
    }
  }
  return null;
}

export interface SaveIfcResult {
  data: Uint8Array;
  applied: number;
  skipped: number;
}

export async function applyModifyChangesToIfc(
  ifcBuffer: ArrayBuffer,
  fileId: string,
  changes: ModifyChange[],
): Promise<SaveIfcResult> {
  const api = await getIfcApi();
  const modelID = api.OpenModel(new Uint8Array(ifcBuffer));
  try {
    const metersToIfc = getMetersToIfcFactor(api, modelID);

    // Lập bảng GlobalId -> expressID cho mọi IfcProduct
    const guidToExpress = new Map<string, number>();
    const prodIds = api.GetLineIDsWithType(modelID, WebIFC.IFCPRODUCT, true);
    for (let i = 0; i < prodIds.size(); i++) {
      const id = prodIds.get(i);
      const line = api.GetLine(modelID, id);
      const g = line?.GlobalId?.value;
      if (typeof g === 'string' && g) guidToExpress.set(g, id);
    }

    // Lập bảng expressID -> các quan hệ chứa nó (để duplicate/delete)
    const relSpatialMap = new Map<number, number[]>();
    const relSpatialIds = api.GetLineIDsWithType(modelID, WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE);
    for (let i = 0; i < relSpatialIds.size(); i++) {
      const rid = relSpatialIds.get(i);
      const rel = api.GetLine(modelID, rid);
      for (const ref of rel?.RelatedElements ?? []) {
        const eid = ref?.value;
        if (!eid) continue;
        const arr = relSpatialMap.get(eid);
        if (arr) arr.push(rid); else relSpatialMap.set(eid, [rid]);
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

    // Tra GlobalId từ ODA properties cho các handle nguồn (chỉ gọi 1 lần mỗi sourceHandle)
    const handleToExpress = new Map<string, number | null>();
    const uniqueHandles = [...new Set(changes.map(c => c.sourceHandle))];
    await Promise.all(uniqueHandles.map(async srcH => {
      if (guidToExpress.has(srcH)) {
        handleToExpress.set(srcH, guidToExpress.get(srcH)!);
        return;
      }
      const odaH = toOdaHandle(srcH);
      if (odaH) {
        try {
          const props = await getOdaProperties(fileId, odaH);
          const guid = extractGlobalIdFromProps(props);
          if (guid && guidToExpress.has(guid)) {
            handleToExpress.set(srcH, guidToExpress.get(guid)!);
            return;
          }
        } catch {
          // bỏ qua nếu không lấy được properties
        }
      }
      const numMatch = srcH.match(/^#?(\d+)$/);
      if (numMatch) {
        const eid = Number(numMatch[1]);
        const line = api.GetLine(modelID, eid);
        if (line && line.GlobalId) {
          handleToExpress.set(srcH, eid);
          return;
        }
      }
      handleToExpress.set(srcH, null);
    }));

    let applied = 0;
    let skipped = 0;

    for (const ch of changes) {
      const expressID = handleToExpress.get(ch.sourceHandle) ?? null;
      if (!expressID) { skipped++; continue; }
      const prod = api.GetLine(modelID, expressID);
      if (!prod) { skipped++; continue; }

      if (ch.kind === 'transform' && ch.matrix) {
        const mDelta = threeMatrixToIfc(ch.matrix, metersToIfc);
        const oldPlacementId = prod.ObjectPlacement?.value as number | undefined;
        const mWorldOld = getLocalPlacementWorldMatrix(api, modelID, oldPlacementId);
        const mWorldNew = mDelta.clone().multiply(mWorldOld);
        const oldLp = oldPlacementId ? api.GetLine(modelID, oldPlacementId) : null;
        const parentId = oldLp?.PlacementRelTo?.value as number | undefined;
        const mParent = parentId ? getLocalPlacementWorldMatrix(api, modelID, parentId) : new THREE.Matrix4();
        const mRelNew = mParent.clone().invert().multiply(mWorldNew);
        const newP3dId = createAxis2Placement3DFromMatrix(api, modelID, mRelNew);
        const newLp = api.CreateIfcEntity(
          modelID,
          WebIFC.IFCLOCALPLACEMENT,
          parentId ? new WebIFC.Handle(parentId) : null,
          new WebIFC.Handle(newP3dId),
        );
        api.WriteLine(modelID, newLp);
        prod.ObjectPlacement = new WebIFC.Handle(newLp.expressID);
        api.WriteLine(modelID, prod);
        applied++;
      } else if (ch.kind === 'duplicate' && ch.matrix) {
        const mDelta = threeMatrixToIfc(ch.matrix, metersToIfc);
        const oldPlacementId = prod.ObjectPlacement?.value as number | undefined;
        const mWorldOld = getLocalPlacementWorldMatrix(api, modelID, oldPlacementId);
        const mWorldNew = mDelta.clone().multiply(mWorldOld);
        const newP3dId = createAxis2Placement3DFromMatrix(api, modelID, mWorldNew);
        const newLp = api.CreateIfcEntity(
          modelID,
          WebIFC.IFCLOCALPLACEMENT,
          null,
          new WebIFC.Handle(newP3dId),
        );
        api.WriteLine(modelID, newLp);

        const cloneLine = { ...prod };
        cloneLine.expressID = api.GetMaxExpressID(modelID) + 1;
        cloneLine.GlobalId = { ...prod.GlobalId, value: generateIfcGuid() };
        cloneLine.ObjectPlacement = new WebIFC.Handle(newLp.expressID);
        api.WriteLine(modelID, cloneLine);

        const spatialRels = relSpatialMap.get(expressID) ?? [];
        for (const rid of spatialRels) {
          const rel = api.GetLine(modelID, rid);
          if (rel && Array.isArray(rel.RelatedElements)) {
            rel.RelatedElements.push(new WebIFC.Handle(cloneLine.expressID));
            api.WriteLine(modelID, rel);
          }
        }
        const aggRels = relAggMap.get(expressID) ?? [];
        for (const rid of aggRels) {
          const rel = api.GetLine(modelID, rid);
          if (rel && Array.isArray(rel.RelatedObjects)) {
            rel.RelatedObjects.push(new WebIFC.Handle(cloneLine.expressID));
            api.WriteLine(modelID, rel);
          }
        }
        applied++;
      } else if (ch.kind === 'delete') {
        const spatialRels = relSpatialMap.get(expressID) ?? [];
        for (const rid of spatialRels) {
          const rel = api.GetLine(modelID, rid);
          if (rel && Array.isArray(rel.RelatedElements)) {
            rel.RelatedElements = rel.RelatedElements.filter((r: any) => r?.value !== expressID);
            api.WriteLine(modelID, rel);
          }
        }
        const aggRels = relAggMap.get(expressID) ?? [];
        for (const rid of aggRels) {
          const rel = api.GetLine(modelID, rid);
          if (rel && Array.isArray(rel.RelatedObjects)) {
            rel.RelatedObjects = rel.RelatedObjects.filter((r: any) => r?.value !== expressID);
            api.WriteLine(modelID, rel);
          }
        }
        api.DeleteLine(modelID, expressID);
        applied++;
      }
    }

    const data = api.SaveModel(modelID);
    return { data, applied, skipped };
  } finally {
    api.CloseModel(modelID);
  }
}

export function downloadModifiedIfc(data: Uint8Array, originalName: string) {
  const base = originalName.replace(/\.ifc$/i, '');
  const filename = `${base}_modified.ifc`;
  triggerBlobDownload(new Blob([data as BlobPart], { type: 'application/octet-stream' }), filename);
}
