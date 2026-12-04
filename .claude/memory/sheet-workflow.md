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
  Nét gạch-chấm của đường lưới chỉ áp cho view hiệu chỉnh (school_sheet_1); view `fromRecords` vẽ liền nét (xem bên dưới).
- Mặt bằng: lấy đường + chữ nguyên; shell cắt mặt phẳng z = y0 → đoạn giao; shell thấp hơn mặt cắt và cao hơn sàn của view (`planFloor` = Z có tổng diện tích shell phẳng lớn nhất ≤ y0) → vẽ cạnh chiếu; instance nhỏ < 0.5 ft toàn bộ mới là chú thích cỡ giấy.
- Cung mở cửa (2026-12-04, ĐO ĐƯỢC): cung 3 điểm kiểu `01 00 00 00 01 00 00 00 00 0C 00 00 00 00 01 | 9 f64` (`scanArcs`, `Shell.recOnly`; u32 đầu = 3 là kiểu có vòng tròn của 111_sheet_01). z cục bộ ≈ 7 ft nên nằm TRÊN mặt cắt → miễn bộ lọc z cho `recOnly`. Chỉ nhận ở file có view `fromRecords` (parseTv strip mọi shell `recOnly` ở file khác, giữ md5 sheet3/school_sheet_1).
  Cung r 9.8/24.3 ft trong bản ghi là chi tiết đồ nội thất 0.3 ft, KHÔNG phải đường cong xanh 延焼.
- BONG BÓNG LƯỚI (2026-12-04, ĐO ĐƯỢC trên 111_sheet_05): vòng tròn r = 0.0131 ft giấy nằm TRONG instance của chữ số/chữ cái đầu lưới (cùng instance với chữ, tâm = gốc local, ma trận instance đặt vị trí). Dạng byte (biến thể `attr2` của `scanCircles`):
  `08 00 14 | 00×7 | 01 00 00 00 00 C2 00 | 0C 00 00 00 00 | tâm(3 f64) | r(f64)` (khác biến thể `attr` của school_sheet_1: `01 08 00 14 | 00×8 | 0C`). 16 bong bóng (8/view). Gắn `recOnly` → chỉ nhận ở file `fromRecords`; không gắn thì school_sheet_1 đổi md5 (có cùng dạng). Lần đầu quét sai vì đếm lệch 1 byte số 0 (7, không phải 8) — luôn in hex quanh bản ghi trước khi viết điều kiện byte.
- MÀU XANH NHỢT trên giấy (2026-12-04, thấy ở viewer thật, KHÔNG thấy ở render offline vì `render.ts` vẽ mọi nét đen): logo/khung tên của 111_sheet_05 là nét vector màu c3dcf0 (sáng, gần xám) → hiện xanh nhợt trên giấy trắng, ảnh gốc đen. `meshData` (nhánh wire, `lightInk`): ở file `fromRecords`, nét NGOÀI viewport có màu mọi kênh ≥ a0 và chênh kênh < 40 (trừ b0b0b0 mặc định) → vẽ 0a0a0a. Đỏ/xanh dương thật (ký hiệu phòng cháy) giữ nguyên. LUÔN xác nhận màu bằng viewer thật, không chỉ ảnh render offline.
- KÝ HIỆU MẶT CẮT X-X / Y-Y dồn ở góc giấy (2026-12-04, thấy ở viewer thật): mỗi ký hiệu = 1 bản ghi MỞ (H 18826 / 18881) chứa 2 ma trận, mỗi ma trận một con (kid 18828 → đầu trái (-8.0, 28.3), kid 18844 → đầu phải (76.59, 28.3); Y-Y: (20.83, 66.45) và (20.83, −7.5)), hai ma trận KHÁC phần xoay (một đầu lật gương).
  Chuỗi cha `parent` của hình học bị đứt (18839 → 18827, không tới 18826) nên quy tắc `arrayRule` theo chuỗi cha không chọn được; sheet tắt arrayRule vì làm lệch 21 sheet mẫu. Cách sửa (parseTv, `sheetArray`): chỉ với sheet `hasPlanRecords` (không phải school_sheet_1), chỉ nhóm KHÁC phần xoay, chọn ma trận theo KHOẢNG handle DFS (con có handle lớn nhất ≤ g, g − kid < khoảng cách lớn nhất giữa các con) rồi GHIM (`pin`) để bộ lọc holder mở không loại.
  Bẫy: nới điều kiện (nhóm cùng xoay / không giới hạn khoảng) → bong bóng lưới, đầu lưới và cả 4FL bị kéo đi chỗ khác. Kiểm bằng diff ma trận từng instance bật/tắt `sheetArray` (script dump `handle|off|M` rồi `diff`) — chỉ được đổi đúng các instance ký hiệu mặt cắt.
- CÁNH CỬA mặt bằng (2026-12-04, view `fromRecords`): instance cửa có cung `recOnly` cũng chứa đường thẳng cánh cửa ở z ≈ 7 ft (trên mặt cắt) → bộ lọc "nét trên mặt cắt" trong meshData từng loại mất, chỉ còn cung. Giờ miễn lọc cho mọi nét của instance có cung recOnly (cánh + cung giống ảnh gốc). Hồi quy sheet3/school_sheet_1 md5 giữ nguyên.
- ĐƯỜNG MẶT CẮT X-X/Y-Y (2026-12-04): nằm trong instance chung handle với đường lưới (59813958, ma trận bậy), toạ độ local tuyệt đối (X-X (-8,28.3)→(76.6,28.3), Y-Y (20.8,66.5)→(20.8,-7.5)), hai đầu TRÙNG ma trận của instance ký hiệu đứng NGAY SAU. Ảnh gốc chỉ có đoạn đứt ~5.5 ft sát ký hiệu bên phải X-X, Y-Y không có đường. meshData (`secDash`): nhận bằng điều kiện trùng đầu, ngang → đoạn đứt 5.5 ft ở đầu x lớn, dọc → bỏ (HIỆU CHỈNH THEO ẢNH, một ví dụ; chưa xem viewer thật). md5 sheet3/school_sheet_1 giữ nguyên.
- CHỮ NGẮT DÒNG (2026-12-04, ĐO ĐƯỢC): Revit lưu "X-X断面" thành 2 bản ghi chữ ("X-X断" y 0.0171 + "面" y 0.0034, cùng x, 2 instance liền nhau cùng handle + cùng ma trận) do khung chữ hẹp; viewer gốc vẽ một dòng. parseTv (nhánh `else` sau strip recOnly, chỉ file `fromRecords`) nối dòng sau nếu ≤ 2 ký tự CJK, cùng x, thấp hơn ≤ 2.5·cao chữ, không xoay/abs. Hồi quy md5 giữ nguyên.
- HIỆU CHỈNH TAY 4FL (2026-12-04, theo ảnh gốc, KHÔNG suy ra từ dữ liệu): file lưu X-X của view 4FL tại x −12.79 / 52.71 (viewer ta vẽ đúng số này, đã dò: không có ma trận nào gần −26.4 / 61.2), ảnh gốc đặt ≈ −26.4 / 61.2. parseTv (trước đoạn nối chữ ngắt dòng) dời ký hiệu handle 59423171 của view thứ hai + hai đầu đường mặt cắt đứng trước nó. Chỉ đúng cho 111_sheet_05; nếu sheet khác lệch tương tự thì chưa biết quy luật. Y-Y của 4FL khớp ảnh, không dời.
- ĐƯỜNG CONG XANH 延焼 — DÒ LẦN 2 (2026-12-04, 111_sheet_05, VẪN CHƯA THẤY): (1) bản ghi màu xanh thuần `FF 00 00 C2` chỉ xuất hiện ở legend (đường mẫu instance 1243, 14959686) + bảng màu 722389 + ~540 bản ghi lặp ở 827k–1.4M (không kèm hình học); (2) biểu đồ loại hình học `[kind] 00 00 00 00 0C 00 …`: 0x08 shell 15486, 0x05 đường 1869 (đường dài chỉ là lưới, đường tim đường đen 59813952–56, đường mặt cắt), 0x01 763 (cung n33 nhỏ của ghế), 0x00 649 (flag 40 = hộp tường, còn lại vòng tròn), 0x20 488 (hộp tường/đồ nội thất), 0x04 150 (đa giác nhỏ z 2.6), 0x0e 60 NURBS (nội thất, dài 0.15–0.5 ft, z 2.56), 0x02 1 rỗng; không loại nào có chuỗi dài hàng chục ft ngoài tòa nhà; (3) không có shell cong lớn nào ngoài tòa nhà ở view 1; (4) f64 bán kính 3 m (9.843 ft) chỉ 1 lần, 5 m 24 lần (vị trí 3.5M, chưa xem). Giả thuyết còn lại: đường cong nằm ở dạng lưu khác (view-specific, hoặc sinh ra khi viewer gốc offset đường tim đường 3 m/5 m), hoặc chỉ có thể dựng lại theo ảnh (hiệu chỉnh tay). KHÔNG lặp lại các bước trên.
- CHẤM ĐỈNH ĐƯỜNG RANH GIỚI (2026-12-04, HIỆU CHỈNH THEO ẢNH): file không có vòng/chấm nào ngoài bong bóng lưới. parseTv (khối `else` sau strip recOnly): instance có ≥ 4 đường 2 điểm nối đuôi nhau, tổng dài > 60 ft (đường mảnh 59421762) → thêm vòng r = 0.25 ft (33 điểm) ở mỗi đỉnh. Đỉnh (−18.0, 53.6) khớp chấm ở ảnh.
- KÝ HIỆU 消 (bình chữa cháy, 2026-12-04): trong view chỉ có chữ 消 (màu đen, instance 59813701), ảnh gốc đỏ trong vòng tròn đỏ. Legend của sheet có chữ đỏ ff0000 + vòng tròn đỏ r 0.0082 ft giấy (instance 59203706/59203936). parseTv: chữ lẻ 1 ký tự trùng chữ đỏ của legend → Part riêng màu ff0000 + vòng r 0.0082 (cờ `recOnly`); meshData giữ đỏ cho chữ recOnly và cho wire đỏ trong view `fromRecords` (BẪY: màu nằm ở `Part.color`, không phải `Shell.color`; `lineInk` ép mọi nét trong view thành đen — phải xem viewer thật). Tâm vòng = giữa ô chữ (hiệu chỉnh).
- BÀN THỪA Ở 4FL: chưa làm.
- View `fromRecords`: đường lưới vẽ liền nét (không gạch-chấm), nhãn view đen (không xanh lá) — khác hiệu chỉnh của sheet3/school_sheet_1.
- CÒN CHƯA LÀM / không chắc: đường cong XANH 延焼のおそれのある部分 + ký hiệu đỏ (chưa tìm thấy trong dữ liệu: không phải polyline/NURBS/cung đã dò; 60 NURBS kind 0x0e là nội thất), bàn thừa ở 4FL (111_sheet_05), cao độ mặt phẳng cắt thật (P.z = 25.25/38.37 vs sàn 21.65/32.48), khung cắt thật (đang dùng khung viewport), mặt đứng chưa đọc từ bản ghi (vẫn `VIEW_PRESETS`).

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
