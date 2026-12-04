# Quy trình làm việc với file BẢN VẼ (sheet) — viết 2026-12-04

Dùng khi người dùng gửi file sheet (`*_sheet_*.vsfx`, `sheet3`, `111_sheet_05`…) và nói "hiển thị sai". Chi tiết định dạng đã giải mã: `vsfx-format.md` mục "File BẢN VẼ"
và mục viewport bên dưới. Mọi thứ đều suy luận từ dữ liệu + ảnh chuẩn của người dùng; nói rõ cái gì ĐO ĐƯỢC / SUY LUẬN / HIỆU CHỈNH THEO ẢNH.

## 1. Đường đi của dữ liệu (code nào làm gì)
`container.ts` giải nén → `scan.ts` quét byte (shell, đường `scanLines`, vòng tròn `scanCircles`, chữ `scanTexts`, ảnh `scanImages`) → `parseTv.ts` (nhánh OdTv/Revit):
ma trận/handle/màu, đánh dấu trang giấy (`markPaperSpace`), view (`markViews`+`VIEW_PRESETS` mặt đứng, `PLAN_VIEW` hiệu chỉnh cho school_sheet_1, **`sheetViews.ts` = view mặt bằng đọc từ bản ghi**),
`addHatches`, `addDoorSwings`… → `VsfxModel` (`types.ts`: `Instance.paper/annotation/viewLabel`, `Shell.text/line/circle/hatchZ`, `SheetView`) →
`meshData.ts` `buildMeshData` chiếu từng instance sang tờ giấy (`viewMatrix`, `annMatrix`, `clipSeg/clipPoly`, `dashSeg/dashDotSeg`, `stipple`, `stairs`, `columns`…) → `buildScene.ts` vẽ (chữ = texture canvas, `addTexts`).
`parse.ts` quyết định sheet/plan; `parseParallel` (worker.ts) chạy các lượt quét song song cho file lớn (nếu thêm hàm quét mới ở scan.ts, kiểm xem nhánh song song có cần gọi nó không).

## 2. Cấu trúc một file sheet (đã đo)
- Bản ghi mở đầu `40 00 11` (không phải `50 00 11`); `scanRecords` tự chuyển.
- Mỗi VIEWPORT = một BẢN SAO cả mô hình (instance liên tiếp; bản sao mới bắt đầu ở instance có cùng handle với instance mô hình đầu tiên) + instance trang giấy (`paper`) + view chú giải (legend, drafting) ở cuối danh sách.
- **Bản ghi view** (`scanViewRecords`, sheetViews.ts; f64 little-endian, o = vị trí `cx`): `o−16 h | o−8 w | o cx | o+8 cy | o+16 P(3) | o+40 D(3) | o+64 0 | o+72 50`.
  h×w = cửa sổ nhìn (ft mô hình), (cx,cy) = tâm cửa sổ tính từ camera P, D = hướng camera đơn vị ((0,0,±1) = mặt bằng; legend: P.z = −1, tỉ lệ 1:1). Khung viewport trên giấy [x0,y0,x1,y1] (4 f64 liền nhau)
  nằm 400–700 byte SAU bản ghi (tìm sau trước, rồi trước); tỉ lệ s = 1/n với n nguyên từ rộng khung / w (100 ở 111_sheet_05, 96 ở file_1_sheet_10). Bộ lọc nhận diện: byte cao f64 = 3f|40, |D| = 1, `f64(o+72) === 50`
  (thiếu điều kiện này → bản ghi giả ở sheet3), sai lệch tỉ lệ ≤ 3 %.
  Chiếu: `giấy = tâm khung + s·(toạ độ mô hình − (P.xy + c))`, tức a = rcx − s·(Px+cx), b = rcy − s·(Py+cy). Kiểm: school_sheet_1 khớp hiệu chỉnh tay sai 0.003 ft.
- Legend: `placeLegends` đi ngược từ cuối, gom khối instance phẳng nằm trong cửa sổ legend, tách nhóm theo instance có hộp bao bằng instance đầu (khung bảng); đặt `M = scale(s) + dời tâm`, `paper = annotation = true`.
- Chữ: `scanTexts` có 3 biến thể — kiểu in (cao ≤ 0.015 ft, giữ cỡ giấy), `absVar` (mặt đứng, toạ độ mô hình, nhân s), `lvlVar`; **biến thể mặt bằng mới** (số đo "16,200"): `0C 00 46 20 00 (0C|04) [z] x y x y 01 [góc nếu 04] [rộng] [cao] u16 UTF-16`, 04 = chữ xoay.
- Đường: toạ độ local thường = toạ độ mô hình tuyệt đối nhưng instance mang ma trận BẬY (lưới, tay dẫn, dây kích thước). Luật: nếu áp ma trận làm đường rơi khỏi bbox mô hình ±40 ft mà ma trận đơn vị thì nằm trong → dùng ma trận đơn vị.
  Nét gạch-chấm chỉ cho đường lưới = nhiều instance CÙNG handle (≥ 4) trong view (view `fromRecords`); dây kích thước mỗi cái một handle → liền nét.
- Mặt bằng: lấy đường + chữ nguyên; shell cắt mặt phẳng z = y0 → đoạn giao; shell thấp hơn mặt cắt và cao hơn sàn của view (`planFloor` = Z có tổng diện tích shell phẳng lớn nhất ≤ y0) → vẽ cạnh chiếu; instance nhỏ < 0.5 ft toàn bộ mới là chú thích cỡ giấy.
- CÒN CHƯA LÀM / không chắc: bong bóng lưới (vòng tròn đánh số), cung mở cửa ở view đọc từ bản ghi, bàn thừa ở 4FL (111_sheet_05), cao độ mặt phẳng cắt thật (P.z = 25.25/38.37 vs sàn 21.65/32.48), khung cắt thật (đang dùng khung viewport), mặt đứng chưa đọc từ bản ghi (vẫn `VIEW_PRESETS`).

## 3. Quy trình khi có file sheet mới
1. Chép file vào `files/` (đã ignore) hoặc để ở Downloads. Dò: `python3 -I .claude/tools/vsfx_probe.py stats <file>`; `strings` để xem tên view/layout.
2. Chạy offline (không cần trình duyệt) bằng `.claude/tools/sheet/run.sh` (bundle esbuild + node):
   - `run.sh sig <file…>` → sheet/plan/số instance/views/md5 phần parse.
   - `run.sh msig <file…>` → md5 mesh + số chunk/chữ (dùng làm chuẩn hồi quy).
   - `run.sh render <file> out.png x0 y0 x1 y1 widthPx` → ảnh PNG (toạ độ giấy ft; A1 ≈ 2.8 × 1.95). Ô xanh = chữ giữ chỗ. Xem bằng Read.
   - `run.sh vp2 <raw.bin>` / `leg` / `ll` / `one` / `tc` = công cụ dò bản ghi view, legend, đường, từng instance, đếm chữ (xem đầu mỗi file; vài cái cần `raw.bin` = luồng đã giải nén, tạo bằng `vsfx_probe.py decompress`).
3. So với ảnh chuẩn của người dùng; liệt kê KHÁC BIỆT thành từng mục (thiếu gì / thừa gì / sai nét gì), xử lý từng mục theo cách TỔNG QUÁT (không vá riêng handle/file).
   Tìm số chuẩn người dùng nêu (vd chữ "5,800") trong luồng giải nén dạng UTF-16 (`'5,800'.encode('utf-16-le')`), decode byte quanh đó để ra layout bản ghi.
4. Sau mỗi thay đổi: `npm run typecheck`; chạy lại `sig`/`msig` trên sheet3 + school_sheet_1 (+ file_1_sheet_10/11, file_15_sheet_1/2 nếu có) và 4 file mẫu nếu đổi scan.ts.
   Mốc md5 mesh (msig, glass bật): sheet3 `672aa93702304d3401bf9b3996acc1a4`, school_sheet_1 `fb715eac2f58b7eded16f1641f9c9ab8` (2026-12-04). Đổi cố ý thì cập nhật mốc + ghi lý do. Mọi nhánh mới của view mặt bằng phải gate bằng `view.fromRecords` để không đổi file cũ.
5. Xem trong viewer thật: dev server (preview port 3003/5175), kéo thả file bằng `DragEvent('drop')` trong `javascript_tool` (file tạm đặt ở `public/_x.vsfx`, XOÁ sau). Chụp màn hình.
6. Dọn: xoá file tạm (`public/_*.vsfx`, `_*-ext.json`), `grep -c __dbg packages/vsfx-viewer/src/vsfx/*.ts` = 0, reset `resize_window` desktop.

## 4. Bẫy đã dính (đừng lặp lại)
- Nhận view bằng cặp (h, w) trùng hợp → bản ghi giả. Phải có f64 = 50 ở o+72 và khung giấy khớp tỉ lệ.
- Tìm khung giấy chỉ phía TRƯỚC bản ghi → hụt; khung nằm phía SAU.
- Dung sai tỉ lệ 1 % quá chặt (thực tế 1.4 %) → 3 %.
- Chiếu mọi shell nhỏ ×s như chú thích → vệt chéo rác (ghế nhỏ bị phóng 100×). Chú thích cỡ giấy chỉ khi cả instance < 0.5 ft.
- Debug theo instance: `buildMeshData` bỏ qua `slice` — phải truyền `{...m, instances:[inst]}` với `idOf:[0], indices:[k]`.
- Script offline cần bundle `three` (esbuild + banner `createRequire`); `sed -i` kiểu GNU hỏng trên macOS — dùng Python/Edit.
- Số khớp tăng đột biến ≠ đúng; luôn xem ảnh.
