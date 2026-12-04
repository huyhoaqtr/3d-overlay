# Lịch sử, quyết định và cách làm việc với người dùng

## Người dùng & cách làm việc
- Giao tiếp bằng **tiếng Việt**; trả lời bằng tiếng Việt.
- Phản hồi bằng **ảnh chụp so sánh** (ảnh chuẩn từ viewer gốc vs viewer này) và mô tả ngắn ("cửa kính chưa giống",
  "mp.vsfx có vài chỗ chưa đúng"). Cần tự tìm chỗ sai: đối chiếu bảng extents, rồi so bằng mắt.
- Ràng buộc gốc: hiển thị file 3D bằng Three.js **không dùng GLTFLoader hay loader có sẵn** — tự đọc nhị phân,
  dựng BufferGeometry thủ công. **Không đoán cấu trúc khi chưa có bằng chứng**; nói rõ phần nào là suy luận.
- Người dùng tự chỉnh file khi cần (vd đổi `GLASS.opacity`, đổi tên file mẫu) — coi là chủ ý, không hoàn tác.

## Diễn biến chính
1. Xác định `.vsfx` là ODA Visualize (chuỗi `OdIfc2x3::…`, `ObjectDBX`), container zlib 64 KB.
2. dont.vsfx (IFC2x3): shell → transform (cuối phạm vi entity) → INSERT kiểu AutoCAD → màu OdCmEntityColor →
   header con → node block (bộ bàn ghế). Kiểm chứng bằng bảng extents.
3. Kính trong suốt bằng heuristic (file không lưu opacity).
4. revit.vsfx (OdTv): cây bản ghi + khoảng handle DFS, màu theo face (mặt đất), bỏ màu 000000, shell `cờ2 = 01` (kính).
5. mp.vsfx (IFC4): `IfcShapeRepresentation` của IFC4, INSERT `0D 04`, header `C2 00 00`, nhận đơn vị từ file.
6. Chuyển sang Vite + React → TypeScript strict → nâng vite 6.4.6 (npm audit sạch) → parser vào Web Worker.
7. Kính: từ "gần trong hẳn" (pha 70% trắng, MeshPhysical bóng) sang xanh nhạt bán trong suốt
   (MeshStandard, hằng `GLASS`).

8. school.vsfx / file_1 / file_2 / ikoma: màu theo vật liệu + độ đục, biến thể header shell, ma trận anh em (holder E=∞),
   nhóm đối tượng, handle thật (IFC node / Revit Element ID), thân block IFC theo bảng extents (2026-11-27).
9. Overlay: mở nhiều file chồng lên nhau, bấm tên file tô sáng cả model (2026-11-27).

## Quyết định thiết kế (và lý do)
- Tô mượt + cạnh (2026-11-28): bỏ `flatShading`, dùng `toCreasedNormals` (CREASE 65°) và `EdgesGeometry` ngưỡng 50° (`meshData.ts`).
  Lý do: tay nắm cửa mini_house có khuỷu cong chia lưới thô (108 tam giác, lưới kín hợp lệ — đã kiểm cạnh/đỉnh) bị tô phẳng + kẻ vạch từng
  tam giác nên trông lởm chởm; địa hình/cây revit cũng mượt hơn. Giá phải trả: cạnh vát 45° không còn kẻ vạch; dựng lưới chậm ~20%
  (school 2.0 → 2.5 s). Hình học khuỷu vẫn gai nhẹ ở viền vì file chia lưới thô — không sửa được nếu không dựng lại mặt.
- Overlay: mỗi file một Web Worker riêng (model đầy đủ ở lại worker như trước). Mọi layer quy về MÉT (scale unitMM/1000);
  gốc chung = tâm file đầu tiên, file chồng sau giữ nguyên toạ độ dự án (giả định cùng hệ toạ độ). Tô sáng cả model bằng
  cách chỉnh emissive/màu cạnh của vật liệu riêng model đó (không nhân đôi geometry — file 150k shell vẫn nhẹ).
- (2026-12-01, người dùng quyết) Chuyển sang **@react-three/fiber v8**: `<Canvas>` lo renderer/kích thước/vòng lặp, engine imperative vẫn giữ trong `src/viewer/` (chọn/BVH, 1st Person, minimap, Measure, ViewCube dùng chung một `ViewerContext`). Trước đó dùng three thuần trong `useEffect`. Bài học: bật `flat` (ACES mặc định), `frameloop="always"` + cờ dirty, camera `manual`.
- Model đầy đủ ở lại trong worker; main thread chỉ nhận `ModelSummary` + `MeshData` (Float32Array chuyển giao).
  Đổi tuỳ chọn kính/màu debug chỉ gửi `build`, không parse lại. Tải file mới khi đang parse → terminate worker.
- Gộp shell theo instance + màu + loại (đục/kính/màu theo face) thành một BufferGeometry: 11 000+ mesh riêng làm
  mất WebGL context.
- Màu diffuse vật liệu chỉ làm dự phòng cho shell không có màu (màu 0), hoặc khi bản ghi màu sát shell báo "theo vật liệu"
  (cây/người). Dùng làm màu thay thế mọi nơi (kể cả `7f7f7f` → vật liệu) là SAI — mái school ngả be.
- `legacy/standalone.html` là bản HTML một file trước khi chuyển React — chỉ để tham khảo, không còn tự tải file mẫu.

## Việc còn mở
Xem mục 5 trong `handoff.md` (luôn cập nhật ở đó). Tóm tắt: chỉnh lệch vị trí khi overlay, màu gỉ sét/thành đất revit, vài mảnh
nhỏ chưa đối chiếu được (mp/dont/ikoma), màu nền `CB/07` ở school chưa so ảnh chuẩn.
Quy tắc suy ra từ 7 file (4 mẫu + file_1, file_2, ikoma); file từ phiên bản ODA khác có thể cần chỉnh.
