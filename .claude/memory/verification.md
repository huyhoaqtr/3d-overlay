# Kiểm chứng parser

Không có spec ⇒ không tin vào "trông có vẻ đúng". Hai thước đo độc lập:

## 1. Bảng extents trong file (đáp án chính)
Metadata của mọi file mẫu chứa các bảng `[u64 handle][u8 flag][6 × f64 bbox]` (bước 57 byte) — bbox world
của từng entity/instance (bbox của định nghĩa block thì ở hệ local). So bbox world mà parser tính ra với bảng,
sai số ≤ 0.01 đơn vị file.

```bash
python3 -I .claude/tools/vsfx_probe.py extents public/mp.vsfx --json /tmp/mp-extents.json
```

Model đầy đủ nằm trong Web Worker, nên để so từng instance hãy import module parser trực tiếp trong console
của dev server (Vite phục vụ được `/src/...`):

```js
const { readStream } = await import('/src/vsfx/container.ts');
const { parseRaw } = await import('/src/vsfx/parse.ts');
const m = parseRaw(await readStream(await fetch('/mp.vsfx').then(r => r.arrayBuffer())));
// mỗi instance: áp m.instances[i].M lên mọi đỉnh của parts[].shells[].verts -> bbox -> so với bảng extents
```
Muốn trình duyệt đọc được JSON extents thì tạm chép vào thư mục được phục vụ, xong thì xoá.

Kết quả đã đạt (mốc để phát hiện hồi quy):
| File | Khớp bảng | Ghi chú phần còn lệch |
|---|---|---|
| dont.vsfx | 157/161 instance | 1 proxy vàng bị bảng gộp vào bộ bàn ghế; 3 khớp nối ống xoay 330°/normal nghiêng lệch 30–80 mm |
| mp.vsfx | 2057/2389 instance | 279 phụ kiện ống: tâm đúng, kích thước nhỏ hơn (thiếu mảnh nhỏ); cửa: 13/13 khớp khi gộp IfcDoor + block thân |
| revit.vsfx | 350/364 phạm vi cấp cao | 14 phạm vi lệch, chưa điều tra. Đo theo instance (bbox instance có trong bảng, dung sai 0.05): 536/876 — lưu ý bảng có cả bbox local của định nghĩa block, đối tượng mất ma trận cũng "khớp" |
| school.vsfx | 5673/7065 instance (cùng cách đo) | ghế quanh bàn 120/120 |
| ikoma.vsfx (Downloads, IFC4 mm) | 11145/11225 nhóm khớp bảng (+72 khớp từng phần) | 8 INSERT nhỏ xoay 205°/100° (lan can?) không có mục trong bảng; IfcSlab 552653 tách rời là đúng theo bảng |
| file_1.vsfx (Downloads, không có trong public) | bảng extents chỉ 4 mục — không dùng được | kiểm bằng mắt: không còn mảnh lơ lửng, cây/chậu cây trên sân thượng đủ, 56.3 × 32.7 × 29.6 m |

## 2. Số liệu chuẩn hiển thị trên bảng điều khiển
| File | Định dạng | shell → mesh | instance | node/bản ghi | transform | INSERT | kích thước | đơn vị |
|---|---|---|---|---|---|---|---|---|
| revit.vsfx | OdTv (Revit) | 11799 → 11799 | 876 | 4753 | 398 | 0 | 53.3 × 75.4 × 23.0 m | feet |
| mp.vsfx | IFC | 3221 → 4360 | 2389 | 1524 | 917 | 170 | 42.8 × 23.6 × 12.2 m | feet |
| dont.vsfx | IFC | 274 → 548 | 161 | 84 | 26 | 12 | 53.2 × 39.1 × 8.2 m | mm |
| school.vsfx | OdTv (Revit) | 49605 → 49605 | 7065 | 39942 | 5495 | 0 | 319.1 × 151.8 × 15.0 m | feet |

`vsfx_probe.py stats` cho ra cùng số shell / node / bản ghi.

## 3. So bằng mắt với ảnh chuẩn
Người dùng gửi ảnh chụp từ viewer gốc (ODA/Autodesk); góc nhìn thường ngược hướng với viewer này, nên so bố cục
và màu, không so pixel. Ảnh chuẩn đã thấy:
- dont.vsfx: 2 toà nhà, toà A 2 tầng trần trắng lõm, toà B mái xanh lá, cửa cam, cửa sổ, cây xám, nhãn "Large building A/B".
- revit.vsfx: nhà mái đỏ, mặt đất xanh rêu, nhà phụ ốp gỉ sét (không tái tạo được), 3 tuabin gió, 12 tấm pin mặt trời,
  kính xanh rất nhạt bán trong suốt.
- mp.vsfx: 2 mái dốc xanh lá, mái giữa xám, cửa gỗ, khối hộp + hình nón lơ lửng ở z ≈ 32 ft bên cạnh.

## 4. Hiệu năng (Web Worker)
Đo độ trễ event loop bằng `setInterval` 16 ms (rAF không chạy khi khung preview bị ẩn). Mốc:
mp.vsfx chạy trên main thread chặn 2 564 ms (parse 897 + dựng lưới 1 667); qua worker trễ tối đa ~86 ms.

## 5. Hiệu năng dựng lưới — file_13.vsfx (2026-11-28)
file_13 (OdTv, public/): 1 instance, 1 part, 335 shell, 167 000 đỉnh (≈ 330 000 tam giác; shell lớn nhất 26 000 đỉnh). `pruneCoplanarEdges` chạy trên CẢ bucket gộp nên phi tuyến → treo > 60 s ở "dựng lưới", không in log nào
(log chỉ in sau khi lọc xong bucket). Sửa: (1) lưới không gian của `edges.ts` thích nghi theo số tam giác (24…160 ô, ~ √nT/3) thay vì cố định 24; (2) bucket > 30 000 tam giác thì lọc cạnh TỪNG SHELL riêng
(`spans` trong meshData.ts); (3) shell > 20 000 tam giác bỏ lọc T-junction (mặt cong hữu cơ). Kết quả: dựng lưới 2.8 s trên main thread (trước: không xong). mp ≈ 4–5 s, school ≈ 2 s, dont 0.4 s, revit 0.8 s (cùng cách đo, JIT lạnh).
Mẹo gỡ lỗi: thêm `console.log('__dbgstart', …)` ở đầu mỗi part để biết part nào treo; script `javascript_tool` quá 45 s vẫn chạy ngầm và chặn trang — nạp lại trang (`navigate force`) trước khi thử tiếp.

## 6. Tối ưu thời gian mở file (2026-11-28) — file_14.vsfx (IFC2x3, 79 408 instance, 7.7 triệu tam giác, giải nén 263 MB)
Đo toàn trình trong app (thả file → có `layer.model`), máy 8 lõi, dev server:
| File | Trước | Sau |
|---|---|---|
| file_14 | ≈ 125 s (decompress 1.4 + parse ~34 + build 66 + SceneModel 0.5) | **≈ 15 s** (decompress 1.3 + parse 5.4 + build 7.3 + SceneModel 0.5) |
| file_1 (OdTv, 158k shell) | 23.9 s | 10.3 s |
| school | 6.9 s | 3.8 s |
| mp | 5.7 s | 1.7 s |
| file_13 | 5.1 s | 2.2 s |
Nguồn thời gian và cách xử lý (đo bằng log `performance.now()` tạm trong worker/meshData, đã gỡ):
1. `scanTransforms` (quét từng byte tìm ma trận trực giao): 8–22 s trên 263 MB -> ~1.1 s. Lọc nhanh theo byte cao của 3 f64 đầu, rồi vector đơn vị hàng 1 trước khi đọc tiếp, không cấp phát mảng. Kết quả giống từng offset (8 file kiểm).
2. `detectUnitMM`: 2–5 s -> 0.5 s (`Uint8Array.indexOf` tìm ký tự đầu). `scanExtents`: loại nhanh theo 4 byte u32(o+4) = 0.
3. Cạnh: `THREE.EdgesGeometry` dùng khoá chuỗi -> `edgesFromTriangles` (edges.ts; bảng băm số nguyên, cùng thuật toán và thứ tự, ĐÃ KIỂM giống từng số trên ~6 000 shell); `pruneCoplanarEdges` -> `pruneCoplanarEdgesFast` (không cấp phát trong vòng lặp, giống từng số). Hai bước này chiếm ~57 s/66 s dựng lưới file_14.
   Đã thử bỏ lọc cho cạnh có anh em — KHÔNG được: lọc đổi cạnh gấp ở ~10 % shell kín (tấm hai mặt trùng nhau), nên phải lọc đủ.
4. Dựng lưới song song (worker.ts `buildParallel` + buildWorker.ts): model thường (không phải bản vẽ) ≥ 1 000 instance và ≥ 400 000 đỉnh thì chia ≈ (lõi − 2 + 1) × 4 lát liên tiếp, worker phụ lấy lát kế khi rảnh, `mergeMeshData` ghép theo thứ tự — kết quả giống từng số dựng tuần tự (kiểm worker vs tuần tự trên mp, file_4; lát + ghép trên dont, mini_house, revit, file_13).
   Chia đều theo số đỉnh bị lệch (lát chậm 5.5 s vs 2 s) nên dùng lát nhỏ + lấy việc động. Lỗi bất kỳ -> dựng tuần tự như cũ.
5. Vòng đỉnh dùng nhân ma trận trực tiếp thay `Vector3.applyMatrix4` (w = 1 nên giống từng số).
Kiểm hồi quy cuối: bản mới vs HEAD (git worktree) — buildMeshData GIỐNG TỪNG SỐ cho dont, mini_house, revit, file_13, sheet3, school_sheet_1, file_5, mp, school, file_4 và lát 2 482 instance của file_14.
Còn chậm nhất: parse 5.4 s của file_14 (scanShells 0.4, scanIfcNodes 0.7, transforms 1.1, entities 1.0, srcRecs 0.7, extents 1.2, unit 0.5 — mỗi bước một lượt 263 MB) và dựng lưới 7.3 s (lệch tải giữa lát, sao chép model sang worker phụ). Ý tưởng chưa làm: dựng cạnh sau khi hiển thị mặt (hai pha), quét song song nhiều đoạn byte.

### 6b. Vòng tối ưu thứ hai (cùng ngày)
file_14 15 s -> **≈ 9.4 s** (decompress 1.0 + parse 2.8 + build 5.0 + SceneModel 0.5); file_1 10.3 -> 9.6 s; school 3.6; mp 1.3; file_13 2.2 s.
- Giải nén: các block zlib giải nén song song theo cửa sổ 64 (container.ts) — chỉ 1.15 -> 0.85 s vì băng thông DecompressionStream (~370 MB/s) là giới hạn; kết quả từng byte giống bản cũ.
- Phân tích IFC song song (worker.ts `parseParallel`, scanWorker.ts): 3 worker phụ quét cùng lúc (A node + ma trận, B entity + đơn vị, C handle nguồn + extents), worker chính quét shell; `parseIfc(…, pre)` nhận kết quả tính sẵn.
  Điều kiện: raw ≥ 64 MB, là IFC (dò marker trong 48 MB đầu), và (luồng trong SharedArrayBuffer HOẶC ≤ 320 MB để sao chép 3 bản). 5.4 -> 2.8 s (bản sao chép). Giống từng số tóm tắt + lưới trên dont, mini_house, mp, file_13, file_4, revit (kiểm với ngưỡng tạm = 0).
  SharedArrayBuffer cần `crossOriginIsolated`: vite.config.ts đã đặt COOP/COEP cho dev và preview (curl thấy header) NHƯNG khung Browser của app Claude KHÔNG cô lập (crossOriginIsolated = false) nên ở đó luôn chạy bản sao chép; chưa kiểm đường SharedArrayBuffer trên trình duyệt thật.
  Hosting thật phải tự đặt hai header này mới có luồng chia sẻ; không có thì vẫn chạy (sao chép / tuần tự).
- Dựng lưới: worker chính chỉ điều phối (trước đây vừa dựng lát vừa điều phối nên worker phụ rảnh chờ), 8 worker phụ, ×6 lát, hàng đợi sâu 2: 7.3 -> 5.0 s. Kiểm worker vs tuần tự: mp, file_4, school, revit GIỐNG từng số.
Ý tưởng còn lại: phân tích OdTv song song (file_1 vẫn ~9.6 s), dựng cạnh sau khi hiện mặt (hai pha).

### 6c. Tiết kiệm RAM cho điện thoại (iPhone 14 Pro mở file_14 bị tab tự reload — iOS Safari giết tab ~1–1.5 GB)
Nguyên nhân đã suy ra (CHƯA đo trên iPhone thật): RAM đỉnh quá lớn — luồng 263 MB (+ mảng rời lúc nối = 2×), 3 bản sao luồng cho worker quét, 8 worker dựng + bản sao, MeshData 643 MB (positions 277 + normals 277 + edges 89), index 92 + 48 MB, ghép chunk 2×, BVH dựng sẵn, model 170 MB giữ trong worker, cộng bản sao trên GPU.
Đã sửa (desktop vẫn 9.6 s file_14, hiển thị không đổi):
- Pháp tuyến chỉ dựng cho KÍNH: mọi vật liệu đặc là `flatShading: true` (hoặc MeshBasic) nên attribute `normal` bị bỏ qua. MeshData file_14 643 -> 368 MB, bỏ 1.3 s computeVertexNormals.
- Index buffer mặt/cạnh tạo LAZY (`ensureIndex` khi ẩn/hiện hoặc dựng BVH; hình học không index vẽ y hệt): -140 MB lúc mở. Kiểm: pick + ẩn vẫn đúng.
- Giải nén thẳng vào mảng cấp phát sẵn (không giữ ~4 000 mảng rời) — bỏ đỉnh 2 × 263 MB.
- Ghép chunk giải phóng nguồn dần (đỉnh ≈ tổng + một khoá thay vì 2 × tổng).
- Chế độ ít RAM (`device.ts`: iPhone/Android/iPad/deviceMemory ≤ 4): không sao chép luồng cho worker quét (chỉ song song khi SharedArrayBuffer), 2 worker dựng, hàng đợi sâu 1, không dựng sẵn BVH, và bỏ model sau khi dựng lưới (giữ file nén 27 MB; đổi tuỳ chọn kính/màu thì phân tích lại ~vài giây).
Kiểm bằng giả lập Android (Browser pane, UA di động cả ở worker): file_14 mở 15.9 s, index lazy, dựng lại sau khi bỏ model OK (mp: 1.1 s -> 1.8 s). Ước lượng RAM file_14 trên điện thoại ≈ 0.9 GB (CPU: MeshData 368 + model/worker ~170 trong lúc dựng; GPU ≈ 368) — vẫn sát ngưỡng iOS, cần thử máy thật.

### 6d. Phân tích file Revit/OdTv song song (cùng cơ chế IFC)
Đo file_1 (201 MB giải nén): parseRaw 7.6 s, gần như TOÀN BỘ là ~13 lượt quét byte độc lập (shells .59, nodes .50, texts .59, lines .63, circles .75, records .71, elements .55, elementNames .38, transforms(0) .98, materials .39, colors .29, materialUse .26, unit .65 s).
`parseParallel` (worker.ts) giờ có nhánh OdTv: 4 nhóm ở worker phụ — tvText (chữ → đường lenient nếu ≥ 50 chữ → vòng tròn), tvXfm (ma trận từ 0 + tên phần tử + đơn vị), tvRecs (bản ghi + phần tử + màu), tvMats (vật liệu + độ đục + vật liệu dùng + dò marker IFC để xác nhận nhánh) — worker chính quét shell; `parseTv(raw, shells, pre)` dùng kết quả tính sẵn. Nếu marker IFC xuất hiện ngoài 48 MB đầu thì bỏ kết quả, parseRaw tuần tự quyết định.
Ngưỡng song song hạ 64 -> 32 MB (school 64 MB: 3.6 -> 2.3 s).
Kết quả (toàn trình): file_1 9.7 -> 5.2–5.6 s; file_2 4.0 s; school 3.6 -> 2.3 s; file_14 9.7 s (không đổi). Giống từng số (tóm tắt + lưới) với bản tuần tự: revit, sheet3, school_sheet_1 (plan), file_5, school, file_2, file_1.
Giới hạn như IFC: luồng không chia sẻ thì sao chép 4 bản (chỉ ≤ 320 MB, không ở chế độ ít RAM).

### 6e. iPhone 14 vẫn reload khi mở file_14 (sau 6c) — vòng giảm RAM thứ hai
Suy luận đỉnh RAM (CHƯA đo trên iPhone): worker đỉnh ≈ model 220 MB (verts 96 + faces 123) + kết quả các lát 368 MB + BẢN GHÉP 368 MB (mergeMeshData cấp thêm toàn bộ lưới; GC không trả ngay) ≈ 1 GB; main 277 + 89 positions/edges + GPU bản sao.
Đã làm CHỈ cho thiết bị ít RAM (`isLowMemoryDevice`) và model rất lớn (≥ 1.5 triệu đỉnh shell):
- Không nối chunk (`concatMeshData` thay `mergeMeshData`): xếp chunk các lát cạnh nhau — file_14: 9 -> 53 chunk (53 draw call), bỏ bản sao 368 MB. Mỗi chunk có bảng range riêng; entity trải nhiều chunk vốn đã được hỗ trợ.
- `BuildOptions.noEdges`: không dựng cạnh của mặt (file_14: 89 MB CPU + 89 MB GPU, và là phần tốn thời gian nhất của dựng lưới). Đường dữ liệu kiểu 05 (wire) vẫn có. Hình học cạnh rỗng không tính bounding sphere.
Giả lập Android (Browser pane, UA di động cả ở worker): file_14 mở 5.7 s (load 3.6 + build 1.6), MeshData = positions 277 MB, edges 0, 53 chunk; hiển thị OK (không viền), chọn + ẩn OK. Desktop không đổi (9.4 s, đủ cạnh).
Cảnh báo: lần chọn (tap) đầu dựng BVH + index lazy ≈ +170 MB và 1.9 s trên file_14 — có thể là điểm sập thứ hai trên điện thoại.
Nếu vẫn sập: (1) positions Int16 chuẩn hoá theo bbox chunk (277 -> 138 MB; cần sửa picking/highlight/kích thước), (2) giới hạn số entity theo ngân sách (bỏ vật nhỏ), (3) tải theo tầng/vùng.

### 6f. Cạnh nén Int16 cho điện thoại (2026-11-28) — thay `noEdges` ở model rất lớn
iPhone mở được file_14 nhưng mất viền (do noEdges). Giờ `worker.ts` đặt `quantEdges` (không còn `noEdges`) khi thiết bị ít RAM + ≥ 1.5 triệu đỉnh: `quantizeEdges` (meshData.ts) lưu cạnh mỗi chunk (trừ 'wire') thành Int16 chuẩn hoá quanh bbox chunk (`MeshChunk.edgesQ` + `edgeBox`), buildScene gắn BufferAttribute normalized + ma trận riêng của LineSegments; `edgeRange()` giải nén cho highlight.
file_14 giả lập Android: cạnh 44.6 MB (trước 89 MB), 53 chunk, viền hiện đúng chỗ, chọn + highlight OK. Desktop không đổi (không bật quantEdges). Chưa đo RAM trên iPhone thật; chưa nén positions (hướng kế tiếp: cần xử lý BVH/raycast với Int16).

### 6g. Nén cả vị trí đỉnh Int16 (2026-11-28, cùng điều kiện 6f)
`quantizeChunk` (thay quantizeEdges): box = bbox đỉnh chunk, mặt (trừ kính) và cạnh dùng chung lưới Int16 -> khớp nhau; `MeshChunk.box/positionsQ/edgesQ`. buildScene: BufferAttribute normalized + `mesh.matrix`/`lines.matrix` = scale/translate (KÍNH giữ Float32 -> mesh KHÔNG có ma trận; từng quên -> camera văng 13 triệu đơn vị, màn trống). BVH three-mesh-bvh 0.9.18 đọc được attribute normalized; chọn đúng (IfcColumn 0.80 × 0.80 × 12.05 m). `posRange`/`edgeRange` giải nén cho highlight + kích thước.
file_14 giả lập Android: positions 138.8 MB (trước 277), cạnh 44.6 MB, hình giống hệt bản Float32. Tổng so với trước 6f: 277 -> 183 MB dù đã có cạnh. Desktop không đổi. Chưa đo RAM iPhone thật; lần chọn đầu vẫn dựng BVH + index (~+170 MB).

### 6h. Giảm RAM lần chạm chọn đầu (2026-11-28)
BVH không còn tạo index buffer (trước: iota 92 MB mặt + 48 MB cạnh chỉ để dựng BVH); `ensureIndex` chỉ chạy khi ẩn/hiện. BVH dùng `targetLeafSize: 30`. File_14 (giả lập Android, mọi chế độ): BVH 55.9 MB, 0 index sau lần chọn đầu (trước ≈ +170 MB). Kiểm: chọn đúng; ẩn cột rồi chọn lại cùng chỗ -> ra vật phía sau (BVH dựng trước khi có index vẫn đúng sau khi tạo index đồng nhất).
