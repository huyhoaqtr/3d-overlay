# VSFX viewer (3d-overlay)

> **Session mới: đọc `memory/handoff.md` trước** (trạng thái, cách làm việc với người dùng, quy trình kiểm chứng, việc còn mở).

Viewer Three.js cho file **.vsfx (ODA Visualize)** với **parser tự viết** — không dùng GLTFLoader hay loader có sẵn.
Định dạng không có spec công khai; mọi quy tắc parse được suy ra bằng reverse-engineering và kiểm chứng bằng
bảng extents có sẵn trong file. Trả lời người dùng bằng **tiếng Việt**.

## NGUYÊN TẮC BẤT DI BẤT DỊCH: chỉ vẽ lại từ dữ liệu trong file (người dùng chốt 2026-12-05)
**Không thêm, không bớt dữ liệu.** Viewer chỉ dựng lại đúng những gì CÓ trong file .vsfx: không vẽ tay theo ảnh gốc (nền trời, bảng/ô/chữ không được lưu, số trong thẻ, khung, vòng, chấm…), không lọc/ẩn bớt hình học vì "ảnh gốc không có", không đổi màu theo ảnh.
Chỉ được sửa cách ĐỌC/CHIẾU dữ liệu (giải mã đúng bản ghi, ma trận, thứ tự, đơn vị…). Nếu ảnh gốc có thứ file không có → báo người dùng "không có trong file", KHÔNG tự thêm. Nếu file có thứ ảnh gốc không hiện → tìm quy luật trong dữ liệu quyết định việc ẩn (cờ, lớp, độ sâu thật…), không tự cắt theo ngưỡng chỉnh theo ảnh.
Mọi mục ghi "HIỆU CHỈNH THEO ẢNH" / "SUY LUẬN … vẽ thêm" trong `memory/sheet-workflow.md` và `memory/vsfx-format.md` là NỢ cần xem xét lại theo nguyên tắc này, không phải khuôn mẫu để làm tiếp.

## Lệnh
```bash
npm run dev        # Vite dev server (cổng 5173; preview của Claude dùng .claude/launch.json)
npm run typecheck  # tsc --noEmit (strict)
npm run build      # typecheck + vite build (worker build ra bundle riêng, format 'es')
python3 -I .claude/tools/vsfx_probe.py stats|extents|strings|decompress <file.vsfx>
.claude/tools/sheet/run.sh sig|msig|render|vp2|… <file>   # công cụ offline cho file bản vẽ (xem memory/sheet-workflow.md)
```

## Cấu trúc
- `src/vsfx/` — parser (TS thuần, không phụ thuộc React):
  `container.ts` (giải nén) · `scan.ts` (shell, ma trận) · `parseIfc.ts` (IFC2x3/IFC4) · `parseTv.ts` (Revit/OdTv) ·
  `units.ts` · `parse.ts` (chọn nhánh + summary) · `meshData.ts` (triangulate, kính, gộp lưới — chạy trong worker) ·
  `worker.ts` + `client.ts` + `messages.ts` (Web Worker, Promise, huỷ/tiến trình) ·
  `buildScene.ts` (main thread: MeshData → `SceneModel`, gộp theo vật liệu + bảng range entity, BVH, ẩn/hiện bằng ghi index buffer; hằng `GLASS`) · `selection.ts` (click chọn, highlight, ẩn/cô lập) · `types.ts`.
- `src/viewer/` — khung nhìn trên **React Three Fiber** (R3F v8): `<Canvas flat frameloop="always">` lo renderer/kích thước/vòng lặp; engine imperative (không phụ thuộc React) chạy BÊN TRONG Canvas.
  Mọi module nhận chung một `ViewerContext` `c` (xem `types.ts`): `r3f/ViewerScene.tsx` (nền, đèn bán cầu JSX, tạo/huỷ engine trong effect, `useFrame` ưu tiên 1 = tự dựng cảnh khi `state.dirty`, resize theo `useThree().size`) ·
  `engine.ts` (ráp các module, trả `{ctx, tick, resize, dispose}`) · `createRig.ts` (2 camera `manual` ortho mặc định + persp, OrbitControls, đèn gắn camera, IBL, nhóm `world`, ViewCube) ·
  `cameraUtils.ts` (đổi camera + `onCameraChange` → `set({camera})` của R3F, near/far, pan speed) · `viewAnimations.ts` · `section/` (`sectionTool.ts` mặt phẳng cắt có tay nắm kiểu Autodesk cho X/Y/Z theo trục FILE: khung + mũi tên tịnh tiến + 2 cung xoay, vẽ ở lượt riêng, chọn tay nắm theo khoảng cách pixel; `sectionCaps.ts` nắp mặt cắt) · `explode.ts` (slider Explode: `SceneModel.setExplode(f)` dịch từng đối tượng ra xa tâm mô hình theo số gia, refit BVH lười trong `ensureBvh`, `SelectionController.refreshGeometry`; không hỗ trợ geometry nén Int16) · `interaction.ts` (chuột: orbit, chọn, khoanh vùng, ViewCube, Measure) · `wheelZoom.ts` · `keyboard.ts` ·
  `frameTick.ts` (FPS, hoạt ảnh, dựng cảnh + viền + đo + minimap + ViewCube) · `selectionApi.ts` · `layerSync.ts` · `navMode.ts` · `viewpoint.ts` · `handle.ts` (ViewerHandle cho App) ·
  `firstPerson/` (`controller.ts` đi bộ + bám sàn + E/Q + tốc độ ±, `minimap.ts` mặt bằng 2D chụp một lần rồi vẽ canvas 2D, `speedToast.ts`, `constants.ts`).
  Lưu ý R3F: phải dùng `flat` (R3F mặc định tone mapping ACES làm đổi màu), `frameloop="always"` + cờ `dirty` (không dùng `demand` vì FP/animation/damping cần khung liên tục), camera đặt `manual = true` để R3F không tự đổi frustum.
  Context React KHÔNG xuyên qua Canvas: dữ liệu vào ViewerScene bằng props; engine báo ngược ra `Viewer.tsx` qua `onEngine(ctx)` (state `engine` là điều kiện chạy các effect nối props).
- `src/components/Viewer.tsx` — lớp React: `<Canvas>` + `ViewerScene`, các effect nhỏ nối props vào `ViewerContext` (layer, tô sáng, cạnh, nav mode, 1st Person, đo, mặt cắt);
  **nhiều layer** = overlay: mỗi file một SceneModel, quy về mét trong gốc chung đặt theo file đầu tiên; chọn xuyên layer; tô sáng cả model theo `highlightKey`.
  `ControlPanel.tsx`/`OverlayPanel.tsx` (danh sách file: hiện/ẩn, bấm tên = tô sáng, ✕ gỡ, chồng thêm); `src/App.tsx` (danh sách layer, **mỗi file
  một Web Worker**, mở = thay toàn bộ, chồng thêm = overlay, kéo thả giữ Shift = chồng).
- `public/*.vsfx` — 4 file mẫu: `revit.vsfx`, `school.vsfx` (OdTv, feet), `mp.vsfx` (IFC4, feet), `dont.vsfx` (IFC2x3, mm).
  Các file người dùng gửi thêm (file_1, file_2, ikoma…) nằm ở `~/Downloads`, không có trong repo.
- `legacy/standalone.html` — bản HTML một file cũ, chỉ để tham khảo.

## Quy tắc khi sửa parser
- Không đoán cấu trúc khi chưa có bằng chứng; nói rõ đâu là suy luận.
- Sau mỗi thay đổi parser: chạy lại kiểm chứng extents và so số liệu chuẩn của **cả 4 file mẫu** (tránh hồi quy chéo
  giữa nhánh IFC và OdTv), xem `memory/verification.md` — và **xem bằng mắt** (số khớp bảng extents có thể đánh lừa).
- ID hiển thị khi chọn = handle trong file (xem memory/vsfx-format.md mục Handle).
- Debug ở dev: `window.__vsfx()` trả `{ summary, mesh }`; `window.__viewer` = `ViewerContext` (camera, controls, world, layers, state, measure, firstPerson, invalidate…) — đặt camera theo toạ độ file bằng `root.localToWorld(...)`; model đầy đủ nằm trong worker — muốn soi model thì
  `await import('/src/vsfx/parse.ts')` trong console.

## Rác / cache của agent
Mọi file tạm do agent tạo (script thử, ảnh render, raw.bin giải nén, log, output esbuild, bản nháp) đặt trong **`.claude/tmp/`** (đã `.gitignore`; tạo thư mục nếu chưa có, ví dụ `.claude/tmp/sheet/`). Không để rác ở gốc repo, `public/`, `src/` hay `.claude/tools/`.
`.claude/tools/` chỉ chứa công cụ dùng lại lâu dài (không phải script chạy một lần); `.claude/memory/` chỉ chứa ghi chú đã chốt. Xong việc thì dọn `.claude/tmp/` và file tạm trong `public/` (`_*.vsfx`).

## Ghi chú lại sau mỗi lần làm (BẮT BUỘC)
Mỗi khi có thao tác / cách làm mới, fix bug mới hoặc xử lý một file mới, phải ghi lại trước khi kết thúc — để lần sau (agent khác, session khác) không dò lại từ đầu:
- **Định dạng / quy luật mới giải mã được** → `.claude/memory/vsfx-format.md` (nói rõ ĐO ĐƯỢC / SUY LUẬN / HIỆU CHỈNH THEO ẢNH, file nào, bằng chứng, hồi quy đã kiểm).
- **Quy trình, công cụ, bẫy, việc còn mở của file bản vẽ (sheet)** → `.claude/memory/sheet-workflow.md` (kể cả mốc md5 mới nếu đổi cố ý, và cập nhật mục "CÒN CHƯA LÀM").
- **Số liệu chuẩn / hiệu năng / kết quả hồi quy** → `.claude/memory/verification.md`.
- **Quyết định thiết kế, hướng đã thử và SAI** → `.claude/memory/history.md` hoặc mục "Đã thử và SAI" trong `vsfx-format.md`.
- **Trạng thái dự án, cách làm với người dùng, việc còn mở chung** → `.claude/memory/handoff.md`.
- Công cụ dùng lại lâu dài → `.claude/tools/` (kèm dòng hướng dẫn trong memo); script chạy một lần → `.claude/tmp/` rồi xoá.
Ghi ngắn, cụ thể (offset/byte/f64 nếu có, tên hàm, tên file mẫu, kết quả trước/sau). Sửa cả ghi chú cũ nếu nó thành sai (đừng để hai chỗ mâu thuẫn). Báo người dùng đã ghi vào file nào.

## Ghi chú chi tiết (từ session trước)
@memory/handoff.md
@memory/sheet-workflow.md
@memory/vsfx-format.md
@memory/verification.md
@memory/history.md
