# Memo bàn giao — đọc đầu tiên khi mở session mới (cập nhật 2026-11-28)

Tóm tắt trạng thái dự án, cách làm việc đã chốt và những bẫy đã dính. Chi tiết định dạng: `vsfx-format.md`;
số liệu kiểm chứng: `verification.md`; lịch sử/quyết định: `history.md`.

## 1. Đã làm xong (chạy được, `npm run typecheck` + `npm run build` qua)
- **Viewer** Three.js (không dùng loader sẵn), parser tự viết trong Web Worker, hai nhánh: **IFC** (`parseIfc.ts`) và
  **OdTv/Revit** (`parseTv.ts`). 4 file mẫu trong `public/`: revit, mp, dont, school.
- **Render**: gộp shell theo vật liệu (số draw call = số vật liệu), render-on-demand, kính trong suốt (độ đục đọc từ vật
  liệu Revit; heuristic cho IFC), cạnh đã lọc cạnh thừa do T-junction (`edges.ts`).
- **Chọn đối tượng**: click (BVH), highlight cam, Ẩn (H) / Cô lập (I) / Hiện tất cả (Shift+H) / Bỏ chọn (Esc).
  **ID hiển thị = handle trong file**: IFC = handle node IFC (vd cây dont = 18258), Revit = Element ID (mái revit = 243274).
  Các phần cùng handle gộp thành một đối tượng. Tên Revit lấy từ cây CDA.
- **Overlay** (2026-11-27): mở nhiều file chồng nhau, mỗi file một Worker; quy về mét, gốc chung = tâm file đầu tiên;
  bấm tên file = tô cam cả model; checkbox hiện/ẩn; ✕ gỡ; kéo thả giữ Shift = chồng. Chọn/ẩn/cô lập xuyên mọi layer.
- Đã chạy tốt cả các file ngoài repo (người dùng gửi, KHÔNG có trong `public/`): `file_1.vsfx` (Revit, 156k shell),
  `file_2.vsfx` (Revit, 116k shell), `ikoma.vsfx` (IFC4 mm, 19k shell) — ở `/Users/huyhoang/Downloads/`.

## 2. Cách làm việc với người dùng (quan trọng)
- Nói **tiếng Việt**, ngắn gọn, nêu rõ cái gì đo được / cái gì là suy luận. **Không đoán** khi chưa có bằng chứng.
- Người dùng phản hồi bằng ảnh + số thật từ viewer gốc (vd "handle đúng là 243274", "tường 238 124 34 sai màu"). Số đó là
  **sự thật chuẩn**: tìm nó trong luồng dữ liệu (`u32` little-endian, UTF-16) rồi suy ra quy luật, kiểm trên nhiều object.
- Khi người dùng nói sai chỗ nào → sửa theo cách tổng quát (đừng vá riêng một object), rồi kiểm hồi quy mọi file.
- Người dùng tự chỉnh file (vd `GLASS.opacity`) → coi là chủ ý, không hoàn tác.
- Hay gửi file mới để thử độ tổng quát: cái gì cũng phải suy ra từ **cấu trúc dữ liệu**, không chỉnh riêng cho 1 file.

## 3. Quy trình kiểm chứng đã dùng
1. Chép file cần thử vào `public/_ten.vsfx` (tạm) → trong trình duyệt (dev server, `window.__viewer`, dynamic import
   `/src/vsfx/parse.ts?<Date.now()>`) parse bằng `parseRaw`. **Xong thì xoá** file tạm (và `_*-ext.json`).
2. Bảng extents: `python3 -I .claude/tools/vsfx_probe.py extents <file> --json /tmp/x.json`, chép vào `public/_x-ext.json`
   (tạm), so bbox world từng instance/nhóm. **Bẫy**: bảng có cả bbox local của block → đối tượng mất ma trận vẫn "khớp".
   Số khớp tăng đột biến sau khi đổi luật ma trận = nghi ngờ, **phải xem bằng mắt** (đã sai một lần).
3. Xem bằng mắt: đặt camera bằng `window.__viewer` (`root`/`world.localToWorld`), chụp màn hình. Kéo thả file vào trang bằng
   `new DragEvent('drop', {dataTransfer})` trong `javascript_tool`.
4. Hồi quy bắt buộc sau mỗi thay đổi parser: **cả 4 file mẫu** + số chuẩn ở `verification.md` + (nếu có) file_1/file_2/ikoma.
5. Xoá debug (`globalThis.__dbg…`) trước khi xong; `grep -c __dbg src/vsfx/*.ts` phải = 0.

## 4. Quy luật quan trọng nhất (chi tiết ở `vsfx-format.md`)
- **Ma trận OdTv** (`parseTv.ts`): holder = bản ghi mang ma trận; phạm vi áp dụng theo handle DFS `[H, E)`. Holder có `E = ∞`
  là nhánh ANH EM → chỉ giữ cái gần nhất; và chỉ giữ khi nằm trên chuỗi cha của hình học (hoặc bản ghi ngay sau nó, `H+1`).
  Quên `H+1` → cây/người mất ma trận về gốc toạ độ (đã từng xảy ra).
- **Màu OdTv**: bản ghi màu ngay trước shell (`0D 04|06 …`): `f2=02`+màu 0 → theo vật liệu (cây/người xám); `CB/07` + màu =
  màu nền đối tượng; `81/00` = màu riêng của mặt. Độ đục vật liệu ở `+478`, `0` = trong suốt 100% (khối 延焼ライン).
  Biến thể header shell có màu/vật liệu riêng (school) và màu theo face (byte +5 = 01|02).
- **IFC**: INSERT (`OdIfcRepresentationMap`) có handle riêng ngay sau tên; entity thường lấy handle node đứng sau.
  Thân block (owner ≠ model space) mặc định dùng ma trận entity cha, **nhưng** nếu đã ở toạ độ world (ikoma) thì bỏ ma trận —
  quyết bằng bảng extents (`resolveBlockMatrices`).
- Danh sách thứ **đã thử và SAI** (đừng thử lại) nằm ở `vsfx-format.md` mục "Đã thử và SAI".

## 5. Việc còn mở / ý tưởng
- Overlay: chưa có chỉnh lệch vị trí thủ công khi 2 file không cùng gốc toạ độ; chưa có chế độ "làm mờ các file khác".
  Các file mẫu thuộc dự án khác nhau nên chồng lên chỉ để thử cơ chế.
- ikoma: 8 INSERT nhỏ xoay 205°/100° không có mục trong bảng extents (chưa đối chiếu được); revit còn 4 mảnh không có phần tử.
- Màu gỉ sét / thành đất nâu ở revit.vsfx (có thể từ texture), 279 phụ kiện ống thiếu mảnh (mp), 3 khớp nối xoay (dont).
- school: ~1 400 shell đổi sang màu nền `CB/07` (nhiều nhất `7f7f7f → c18145`, bên trong toà nhà) chưa so với ảnh chuẩn.
- Tính năng chưa làm: đo khoảng cách, mặt cắt, cây phân cấp phần tử Revit/IFC (đã có tên + handle).

## 6. Lưu ý môi trường
- Preview của Claude chạy cổng **5175** (5173 thường bận); khi HMR tải lại trang, script `javascript_tool` đang chạy bị cắt →
  chạy lại. Trang lớn (file_1, school) cần ~20–30 s để dựng lưới.
- macOS: `sed -i ''` (có dấu nháy rỗng). Dùng Edit/Python thay vì `sed` cho sửa nhiều dòng.
- `.claude/` được commit; chỉ `.claude/tmp/` (rác/cache agent), `settings.local.json`, `__pycache__` bị gitignore. File tạm của agent đặt ở `.claude/tmp/`.
- Kiểm `git status` trước khi nói "chưa commit" — lần gần nhất working tree đã sạch.
