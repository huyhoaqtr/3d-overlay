/* Chọn nhánh parser theo biến thể file:
 *   - IFC (ODA sinh từ IFC2x3/IFC4): có marker node 40 10 11 … 72   -> parseIfc
 *   - OdTv xuất từ Navisworks (.nwd/.nwc): node 40 00 11 … 7C          -> parseNwd
 *   - OdTv (ODA Visualize xuất từ Revit): không có marker trên         -> parseTv */
import { scanArcs, scanCircles, scanFills, scanImages, scanLines, scanShells, scanTexts } from './scan';
import { parseIfc, scanIfcNodes } from './parseIfc';
import { parseTv } from './parseTv';
import { looksLikeNwd, parseNwd } from './parseNwd';
import type { ModelSummary, VsfxModel } from './types';

export function parseRaw(raw: Uint8Array): VsfxModel {
  const shells = scanShells(raw);
  const nodes = scanIfcNodes(raw);
  // Đường gấp khúc (kiểu 05) chỉ nhận cho nhánh OdTv/Revit; nhánh IFC giữ nguyên (không file IFC mẫu nào có).
  if (nodes.length) return parseIfc(raw, shells, nodes);
  if (looksLikeNwd(raw)) return parseNwd(raw, shells);   // xuất từ Navisworks: cây node / ma trận / màu khác hẳn Revit
  const texts = scanTexts(raw);   // file bản vẽ (nhiều chữ): nhận cả đường không có bản ghi màu (đường lưới/kích thước)
  const sheetLike = texts.length >= 50;
  // Ảnh: file bản vẽ nhiều chữ, hoặc file không có mặt 3D nào (sheet chú giải 111_sheet_01: chỉ 2 chữ + lưới, nội dung chính là một ảnh)
  const withImages = sheetLike || !shells.length;
  return parseTv(raw, [...shells, ...scanLines(raw, sheetLike), ...scanCircles(raw), ...scanArcs(raw), ...(sheetLike ? scanFills(raw) : []), ...texts, ...(withImages ? scanImages(raw) : [])].sort((a, b) => a.off - b.off));
}

export function summarize(model: VsfxModel): ModelSummary {
  return {
    format: model.format,
    shellCount: model.shells.filter(s => !s.line && !s.text).length,
    textCount: model.shells.filter(s => s.text).length,
    meshCount: model.instances.reduce((a, i) => a + i.parts.reduce((b, p) => b + p.shells.filter(s => !s.line && !s.text).length, 0), 0),
    lineCount: model.shells.filter(s => s.line).length,
    instanceCount: model.instances.length,
    records: model.records,
    transforms: model.transforms,
    inserts: model.inserts,
    skipped: model.skipped,
    unitMM: model.unitMM,
  };
}
