# Định dạng .vsfx — những gì đã giải mã

ODA Visualize (Open Design Alliance), **không có spec công khai**. Mọi quy tắc dưới đây suy ra bằng
reverse-engineering trên 7 file (revit, school, mp, dont + file_1, file_2, ikoma) và **kiểm chứng bằng bảng extents trong file**
+ ảnh/số từ viewer gốc (xem verification.md).
Code là nguồn sự thật; file này giải thích *vì sao* và ghi lại những ngõ cụt đã đi qua.
Mọi số little-endian. Offset tính trong luồng **đã giải nén**.

## Container (`src/vsfx/container.ts`)
`'VSFX'` + u32 version (=3) + header tới `0x75`, rồi chuỗi block `[u32 len][zlib]`, mỗi block giải nén = 64 KB.
Nối lại thành một luồng. (Bảng u64 trong header không cần dùng.)

## Shell — lưới (`src/vsfx/scan.ts`)
- Header: `08 00 00 00 00 0C 00 [cờ] [cờ2] 00 | u32 cnt | cnt × (x,y,z f64)`.
  - `cờ` ∈ {20, 40, 80} (không dùng). **`cờ2` = 01** khi shell có thêm dữ liệu theo đỉnh (normal/UV) —
    toàn bộ kính trong file Revit ở dạng này; từng bỏ sót 565 shell vì chỉ nhận `cờ2 = 00`.
- **Biến thể header có thuộc tính** (chỉ gặp ở school.vsfx, 3 618 shell — gồm mặt bậc thang, mái, vạch sơn bãi xe):
  `08 00 00 02 10 00 [u32 handle vật liệu] 00×4 01 00 [B G R] C2 00 | 0C 00 [cờ] [cờ2] 00 | u32 cnt …` (từ `0C` giống dạng thường).
  Màu này ưu tiên hơn màu entity; độ đục lấy theo handle vật liệu. Bỏ sót nó = cầu thang chỉ còn ván đứng, mặt bậc trống.
- Face list, 2 dạng:
  - `u32 0xFFFFFFFF, u32 N, N × i32` → `(n, i0..in-1)…`, **n âm = lỗ** của face dương liền trước.
  - `u32 n (vd 4), u32 T` → `T/(n+1)` face, mỗi face n index, **không có count** (hộp 8 đỉnh: sàn/mái IFC).
- Sau face list có thể có: normal theo face (`01 01 00 …`), cạnh, và **màu theo face** (file Revit, mặt đất):
  `01 00 00 03 00 [01|02] 00 01 00 01 [u32 n] + n × (01 B G R C2)` (byte thứ 6 là 01 ở revit, 02 ở school — chưa rõ nghĩa;
  từng chặn mất màu xanh của địa hình school.vsfx).
- **Vòng ghi kín bằng điểm cuối trùng điểm đầu** (2026-12-01, school.vsfx object 111931 "Surface" — mặt địa hình có 3 lỗ): `THREE.ShapeUtils.triangulateShape` tự bỏ điểm cuối trùng và trả chỉ số theo vòng rút gọn, nên
  `triangulateShell` (meshData.ts) phải rút gọn cùng cách trước khi ghép chỉ số, nếu không vòng lỗ thứ 2 trở đi bị lệch chỉ số → tam giác thừa phủ vào lỗ (tam giác nâu + hình chữ nhật). Sau sửa: trong 7 file thử (school, revit, mp,
  dont, file_4, file_13, ikoma) chỉ đúng shell này đổi triangulation, 2 439 shell có lỗ khác giữ nguyên từng chỉ số. (Giả thuyết "vòng âm lồng nhau = đảo" đã thử và SAI: 3 lỗ đều nằm trong vòng ngoài, không lồng nhau.)
- File Revit: hầu hết shell là **một mặt phẳng** (độ dày 0) — heuristic "tấm mỏng" mất tác dụng ở đó.

## Ma trận trực giao (dùng ở cả 2 nhánh)
`3 f64 tịnh tiến + 9 f64 xoay` (lưu theo hàng, trực giao) → `world = Mᵀ·v + t`. Tìm bằng cách quét từng byte
và kiểm tra tính trực giao. Ý nghĩa vị trí của nó khác nhau giữa 2 nhánh (xem dưới).

## Nhánh IFC — `dont.vsfx` (IFC2x3, mm), `mp.vsfx` (IFC4, feet) — `src/vsfx/parseIfc.ts`
- **Node**: marker `40 10 11 00 00 01 01 00 00 00 72`; owner u32 ở `+44`. Owner phổ biến nhất = model space.
  (Byte `+39` là `0C` hoặc `FE` — không phải điều kiện; từng làm mất tường vì kiểm tra nó.)
- **Entity header**: `[B G R] [C0..C8] (FF FF | 00 00) | u16 len | tên UTF-16`
  (vd `OdIfc2x3::IfcWallStandardCase`, `OdIfc4::IfcSlab`). `C2` = màu RGB (OdCmEntityColor, byte BGR),
  `C0` ByLayer, `C7` gặp ở IFC4. Dạng `00 00` (IFC4, vd khối hộp/hình nón) yêu cầu tên ≥ 3 ký tự để tránh nhận nhầm.
- Shell sau header thuộc entity đó. Header con (`''` hoặc `*::IfcShapeRepresentation`) gắn vào entity cấp trên
  trong cùng node (mỗi phần giữ màu riêng: khung, kính…).
- **Ma trận của entity thường nằm ở CUỐI phạm vi entity** (ngay trước marker node kế tiếp), không phải đầu —
  từng gán lệch một node và tường bị đặt sai.
- **INSERT** (`OdIfcRepresentationMap`, cửa/cửa sổ/phụ kiện): ngay trước header là
  `18 00 1D 00 00 00 00 00 01 + 12 byte 0 | P(3) S(3) angle N(3) f64 | u64 handle | 00 0D (06|04)`.
  `0D 06` ở IFC2x3, `0D 04` ở IFC4 (từng bỏ sót 838 INSERT của mp.vsfx vì chỉ nhận 06).
  `world = OCS(N) · (P + Rz(angle) · S · v)` — Arbitrary Axis Algorithm của AutoCAD.
  Hình học của một handle chỉ lưu ở lần INSERT đầu; các INSERT sau dùng lại.
- **Node thuộc block** (owner ≠ model space), entity **không tên**: là thân block của entity model-space liền trước,
  dùng chung ma trận (vd bộ bàn ghế 113 shell trong dont.vsfx, khớp đúng bbox handle `0x149`).
  **Nhưng** nhiều thân block đã ở toạ độ WORLD (ikoma.vsfx: tường/proxy/cột + block bị đẩy đi vài chục m, lơ lửng trên
  mái tới z 48 m). Quyết định từng block bằng bảng extents (`resolveBlockMatrices`): không áp ma trận mà khớp bảng
  (riêng hoặc gộp entity cha), còn áp ma trận cha thì không → giữ nguyên toạ độ. File không có bảng → cách cũ.
  Entity có tên trong node đó (vd `IfcFlowSegment`) xử lý như thường.
  **Bẫy (mini_house.vsfx, 2026-11-28)**: bảng extents còn chứa bbox LOCAL của định nghĩa block (bảng riêng, vd mục 135 = cánh cửa
  0..1835 × 176..320) — "bỏ ma trận mà khớp bảng" có thể chỉ là khớp bbox định nghĩa → cửa đôi bị đặt ở gốc toạ độ, trong khi tay nắm
  (shell của entity) ở đúng chỗ. `resolveBlockMatrices` giờ chỉ bỏ ma trận khi thân block không bị văng xa (> 300 mm) khỏi phần còn lại
  của đối tượng trong khi áp ma trận cha thì chạm đối tượng. Hồi quy: dont/mp/ikoma 0 instance đổi ma trận, mini_house đổi 1 (cửa).
- **Ma trận có scale lồng nhau trong một node IFC** (`MP - Large Mechanical Plant - Bản 6.vsfx`, 2026-12-07, object `1013554` / `dbHandle 0x12ac`, ĐO ĐƯỢC + kiểm bảng extents): một node thuộc block (`owner = 4782`, `ni = 1523`) có thể chứa nhiều sub-entity không tên liên tiếp cùng node — sub-entity đầu không có shell mang ma trận scale `0.1` (`t = (-0.000358, 0.000307, 4.405)`), sub-entity sau có 18 shell mang ma trận scale `6.817681` (`t = (-0.000397, 0.000340, -28.473)`). Vì `parseIfc` gộp các sub-entity cùng node nên phạm vi `[e.p, e.end)` chứa cả hai ma trận; `scanScaledTransform` (`scan.ts`) trước đây chỉ giữ ma trận cuối cùng (`last`) nên làm mất scale `0.1` (chiller phóng to 10×). Sửa thành nhân dồn theo thứ tự xuất hiện (`acc = acc ? acc.multiply(M) : M`), kết hợp `pendingM` cho scale `0.681768` và world bbox `[78.684, -92.193, 4.886]..[84.295, -77.065, 11.559]` khớp chính xác mục `12ac` trong bảng extents. Trong file này chỉ duy nhất `1013554` đổi ma trận (`multiScaled = 1`, `multiXfs = 0`).
- **Header `IfcShapeRepresentation` không có tiền tố `::`** (`files/06zzep4hr04m5l9djboa1jugf.vsfx`, 2026-12-07, ĐO ĐƯỢC): file IFC xuất tên entity không kèm `OdIfc…::` (`IfcWall`, `IfcRepresentationMap`, `IfcShapeRepresentation`). `isSub` trong `parseIfc.ts` trước đây chỉ kiểm `n === '' || n.endsWith('::IfcShapeRepresentation')` nên bỏ sót `n === 'IfcShapeRepresentation'`: toàn bộ 712 `IfcRepresentationMap` bị rỗng (`inserts: 0`), còn các `IfcShapeRepresentation` tách thành instance độc lập không ma trận (`IDENT`) và văng xa 25–61 m khỏi tòa nhà (`[-49089, 16411, -90]`, `[51654, 15435, -90]`). Sửa `isSub` nhận thêm `n === 'IfcShapeRepresentation'` → `inserts: 130`, `meshCount: 4696 → 5972`, `instanceCount: 3218 → 3800`, instance không khớp `dbHandle` giảm `243 → 164`, không còn mảnh văng xa (max dist `61105 → 17602` mm).
- Đơn vị: bản ghi `[u32 số ký tự] tên UTF-16 02 00 00 00 viết-tắt` ("Millimeters"/"mm", "Feet"/"ft").

## file_13.vsfx (IFC2x3, mm, 2026-11-28) — hai biến thể mới của nhánh IFC
- **Marker node có byte cuối `70`** thay vì `72` (`40 10 11 00 00 01 01 00 00 00 70`): trước đây `scanIfcNodes` không thấy node nào → file bị đọc như OdTv (1 instance, 335 shell, mất màu và tên entity, ground xám). `NODE_MARK` giờ nhận 70|72 → 76 instance, màu đúng
  (IfcSite 4d634b xanh lá, tường c5baba…). Các file mẫu không đổi (mp 2389, dont 161, file_4 5311, mini_house 62 instance).
- **Màu C2 = 000000 là ĐEN THẬT** (mái = 2 IfcSlab, ảnh gốc đen): `scanEntities` trả 0x000001 thay vì 0 để khỏi bị `|| 0xb0b0b0`. Tác dụng phụ: mp 223 part (IfcCableCarrierFitting, IfcValve, proxy, shape representation con), mini_house 3 (IfcDoor), file_4 1 chuyển
  từ xám sang đen — CHƯA so ảnh gốc của các file này; nếu sai thì giới hạn lại theo tên entity.
- **INSERT biến thể `0C 01`** (thay `0D 04|06` tại q+110 của bản ghi INSERT): file_13 có 85 INSERT (bàn, ghế, tủ bếp, cửa, cửa sổ lặp lại) bị bỏ sót → bên trong nhà trống. Nhận thêm `0C 01` → instance 76 → 138 (inserts 19), nội thất/cửa/cửa sổ đủ; mp 2389, dont 161, file_4 5311, mini_house 62 không đổi.
- **Z-fighting mặt đất / sàn** (file_13): IfcSite (ground z = 0) đồng phẳng với mặt trên sàn nhà (IfcSlab z −300…0) → xoay/zoom thì sàn lẫn màu xanh của đất. Hạ mọi shell `*::IfcSite` xuống 20 mm (`20 / unitMM` trong meshData.ts, chỉ ở nhánh dựng thường) — dưới ngưỡng nhìn thấy; đã kiểm bằng mắt khi zoom/orbit. Áp cho mọi file IFC có IfcSite.
- **INSERT khối bị đặt ở gốc toạ độ** ("object 82" của file_13: hộp vàng lơ lửng giữa nhà): 4/85 bản ghi INSERT có byte đầu của khối `18 00 1d` là `00 00 1d` → `scanEntities` không nhận tham số P/S/góc → thân khối vẽ ở gốc (0,0). Nhận `raw[q] ∈ {0x18, 0x00}` → instance 138 → 140, inserts 21, 0 RepMap thiếu INSERT; các file IFC khác không đổi.
- **Kính của file_13 = cờ `41` + màu kính** (sửa lần 2: ghế #46 màu 616676 vải xám-xanh cũng mang cờ 41 nhưng ĐẶC → chỉ nhận kính khi màu xanh rõ B > R+40 hoặc rất nhạt ngả cyan R ≥ d0; 303030, 9d9d9d, 616676 giữ đặc). Mô tả gốc: header con (tên rỗng) `0C 01 00 00 [41|01] 00 00 [B G R] C2 FF FF 00 00`; `41` = trong suốt (màu 98b4e0, dae3e0, fbffff, 616676, 303030, 9d9d9d — kính cửa sổ/cửa đi, tấm 4 mm), `01` = đục. Heuristic cũ (xanh B > R+40 và dày ≤ 30 mm) bỏ sót vì kính dae3e0 gần trắng và có tấm 80 mm. `scanEntities` đặt `Entity.glass`, parseIfc gắn `Part.opacity = 0.35` (mức kính Revit; độ đục thật chưa đọc được — `AcCmTransparency` ở 332715 là bản ghi lớp từ điển, chưa gắn với header). Chỉ file_13 có cờ `41` (dont/mp/file_4/mini_house/ikoma: 0) nên các file kia giữ heuristic màu.
- **Kính nhạt ngả cyan** (mặt bàn kính #110 của file_13: IfcFurnishingElement màu fbffff, tấm 19 mm 1830 × 915, header có tên thường `d9 0c` — KHÔNG có cờ 41): `isGlass` (meshData.ts) nhận thêm màu rất sáng (R ≥ d0) với B > R và G > R (fbffff, dae3e0, ebffff, f0ffff). Kiểm số shell đổi: mp +4 (ebffff), file_4 +9 (f0faff, f0ffff…), revit +12 (dde1e5); dont, mini_house, school không đổi. Điều kiện R ≥ d0 loại các tấm xám-xanh thường (96aaaf, 6f7e8e) khỏi bị coi là kính.
- ByLayer (`C0`) trong file_13: chân ghế/tay nắm có header `… 00 00 00 c0 ff ff 00 00` — không có màu → vẽ xám b0b0b0, nhưng ảnh gốc đen (màu lớp?). Chưa sửa (các file IFC khác ByLayer xám đã khớp ảnh gốc).
- Handle của file_13 chưa tìm được (bản ghi nguồn `01 01 00 00 00 73|72` không có; nguyên nhân: dạng bản ghi khác) → hiển thị `#n`.

## Nhánh OdTv — `revit.vsfx` (xuất từ Revit, feet) — `src/vsfx/parseTv.ts`
Object model khác hẳn (`OdTvEntityImpl`, `OdTvInsertImpl`…); tên entity kiểu Revit
(`Basic Wall : SIP 202mm … [198694]`) nằm trong cây CDA, không gắn với hình học.
- **Bản ghi** bắt đầu `50 00 11`. Handle riêng:
  A `50 00 11 00 00 …(10×00) 0C 02 00 00 00 [u32 h]`; C `50 00 11 01 01 … 0C 02 00 00 00 [h]`;
  B (chứa hình học, `0C 02 6D 00 83…`): sau 4 điểm (`0B` + 3 f64) và 3 byte 0 là `[u64 h]`.
  **Bản ghi có bảng dữ liệu ~1 KB trước handle** (`Technicalschoolcurrentm - {3D}.vsfx`, 203/204 bản ghi `h === null`): `50 00 11 01 01` chứa bảng `0D 00 00 00…` nên `0C 02 00 00 00 [h]` bị đẩy xuống offset `+1042..+1091` (vượt ngưỡng quét cũ `< 800`); thiếu → mất `h` (mái `140056` thành `#76 tv`, `0x699` bị tách khỏi cha `0x680`). `scanRecords` quét tiếp `800..4000` khi 2 bước trước vẫn `null`.
- **Danh sách con**: `[C0..C3] FF FF 00 00 [u32 n]` rồi n × `12 00 00 00 00 08 00 00 00 00 [u64 h]`,
  sau đó `00 00` hoặc `01 01 + ma trận` của bản ghi.
- **Handle cấp tuần tự theo DFS** ⇒ cây con của H chiếm khoảng `[H, anh-em-kế-tiếp)`.
  Hình học g nhận tích các ma trận của mọi H (cùng phạm vi cấp cao) có `H ≤ g < end(H)`.
  Bản ghi có handle = model space (`0x78`, phổ biến nhất) đánh dấu về cấp cao nhất (kết thúc phạm vi).
  **Holder có E = ∞** (không dò được anh em kế tiếp — gặp nhiều ở school.vsfx, vd bản ghi bao lặp lại cùng handle) là các nhánh
  anh em, KHÔNG lồng nhau: chỉ giữ holder có H lớn nhất trong số đó (ma trận của chúng là tuyệt đối). Cộng dồn hết từng đẩy
  ghế quanh bàn lệch hàng trăm ft ra ngoài địa hình. Sau sửa: ghế khớp bảng 120/120 (trước 30/120), instance khớp bảng
  5380 → 5473, 30 → 0 instance nằm ngoài địa hình; revit.vsfx giữ nguyên 496/775.
  **Holder mở (E = ∞) còn lại**: (1) có holder đóng phía sau thì holder mở chỉ giữ khi là TỔ TIÊN của nó (map cha–con);
  (2) biết cha của bản ghi hình học g thì holder mở chỉ giữ khi nó HOẶC bản ghi ngay sau nó (H+1) nằm trên chuỗi cha
  của g — bản ghi mang ma trận thường đứng ngay trước "thân" đối tượng (cây revit.vsfx: ma trận 7530, cha 7531).
  Thiếu (1)(2): file_1.vsfx ~990 instance (lan can, con tiện, tay vịn) nhận ma trận anh em → lơ lửng. Bỏ quên "H+1":
  mọi cây/người/chậu cây mất ma trận, nằm ở gốc toạ độ (đã từng xảy ra).
  **Cảnh báo thước đo**: bảng extents có cả bbox định nghĩa block ở hệ LOCAL → đối tượng mất ma trận vẫn "khớp bảng".
  Số khớp tăng đột biến khi đổi luật ma trận là dấu hiệu nghi ngờ, phải xem bằng mắt (lần sai từng báo 535→692).
  Riêng "ma trận áp cho mọi thứ phía sau" là SAI (lan can: thanh đứng có ma trận riêng, tay vịn thì không).
- **Màu** (thứ tự luồng, màu gần nhất trước shell trong cùng phạm vi):
  `0D 04 00 00 [f1 f2] 00 [B G R] C2` (f1 & 0x40 = kế thừa) và `FF FF FF FF [B G R] C2 FF`.
  **`000000` = "không đặt màu"** → bỏ qua (từng làm 1257 shell thành xám).
  Ưu tiên: màu theo face > màu entity > màu thuộc tính. Màu entity ≠ màu diffuse vật liệu (778/933 khác nhau);
  màu entity mới là màu Revit dùng cho chế độ Shaded.
- **Vật liệu**: từ điển `GeneratedMaterial__N` + u64 handle; bản ghi vật liệu: tên, `00 00`,
  `01 f64 [BGR] C2` (ambient), `01 f64 [BGR] C2` (diffuse). Handle vật liệu của header nằm 8 byte trước `18 00 1D`.
  **Dùng làm màu dự phòng chỉ cho shell không có màu entity (màu 0)**: lấy vật liệu của header `18 00 1D` gần nhất phía trước
  shell trong cùng phạm vi (mọi shell không màu của revit/school đều tra ra được). Không dùng cho shell đã có màu entity
  (từng làm cây bị tô be). Chưa có ảnh chuẩn để xác nhận hẳn trên revit.vsfx.
- **Nhóm khi chọn**: `Instance.group` = (scope, chuỗi handle mang ma trận). Chỉ dùng scope là SAI: 14 scope chứa nhiều ma trận
  (sàn + ghế ở các vị trí khác nhau) nên chọn sàn bị lan sang ghế. Cùng scope + cùng chuỗi ma trận → ghế (mặt ghế + chân khác màu)
  vẫn là một. 754 instance → 475 nhóm, không nhóm nào lẫn ma trận. IFC không đặt group (mỗi instance một nhóm).
- **Bản ghi màu sát shell** `0D [04|06] 00 00 [f1 f2] 00 [B G R] Cx` (revit dùng 04, school dùng 06; nằm ~24 byte trước
  `0C` của header shell). Code: `geometryColor()` trong parseTv.ts. Suy luận, kiểm bằng ảnh chuẩn:
  - `f2 = 02` + màu 000000 = lấy theo VẬT LIỆU, bỏ màu đối tượng (chỉ entourage: cây/bụi/người; từng ra cây be/vàng).
  - `CB/07` + màu = **màu nền đối tượng**: áp cho shell đó VÀ các shell sau cùng phạm vi ghi `00/00 000000` hoặc không có
    bản ghi (mặt ngoài tường nhà phụ revit.vsfx = nâu gạch 804020). Bit 0x40 của f1 KHÔNG phải "kế thừa" khi có màu.
    **Reset khi sang màu entity mới (`FF FF FF FF [BGR] C2 FF`)**: `baseColor` và `ownColor` phải reset về `0`, nếu không `CB/07` từ đối tượng trước tràn sang các shell `unset` của đối tượng sau cùng scope (đo trên `Technicalschoolcurrentm - {3D}.vsfx`: `CB/07 c0c0c0` của `rec[681]` tràn sang 39/40 shell mặt trên mái `rec[682]`/`rec[683]` khiến tam giác đầu `81/00 7f7f7f` bị lệch màu; và `CB/07 c18145` của 5 cầu thang gỗ tràn sang 1 804 shell bê tông `bfb2ad` đứng sau).
  - `81/00` + màu = màu riêng của mặt (mặt trong trắng f9f9f9, mặt cắt lõi xám 808080) — không phải màu nền.
  - `8B/03` + màu (C2): màu của PHẦN hình học mang bản ghi, DÍNH sang các shell kế sau không có bản ghi (cùng phạm vi) cho tới
    bản ghi kế tiếp (`ownColor` trong parseTv.ts, loại trừ với màu nền CB/07). Bằng chứng (ảnh chuẩn người dùng): cửa school (cánh be
    e6c19e, khung nâu 994c2b); sofa 235336 (be e9b374) và ghế 235334 (nâu 614e35) — lưng ghế từng bị đen vì shell không bản ghi rơi
    về màu đối tượng 111111, đế ghế đen là đúng. KÍNH (vật liệu độ đục < 1) xử lý riêng: màu 0080C0 của bản ghi chỉ áp khi shell chưa
    có màu nào khác (trước đó rơi về màu vật liệu xám 828d89 nên kính school trắng suốt) và dính sang các shell kính sau → xanh nhạt
    như revit. Kiểm: school đổi ~11 400 shell (6 744 kính), revit 197 (ghế lounge 735739 + vài mảnh 0.2 m), file_1 79 (thiết bị nhỏ,
    vd màu cyan lỗi 3fffff → 888888), file_2 không có bản ghi này. Từng thử "chỉ áp cho đúng shell mang bản ghi" → lưng ghế vẫn đen.
  - Thử "CB/07 dính như mọi màu + bỏ 81/00" → đổi 1 141 shell kể cả mái đỏ → sai, đừng lặp lại.
- **Bản ghi gộp C + B**: mở đầu `50 00 11 01 01 … FF FF FF FF [màu] C2 FF`, phần B (`0C 02 6D 00 83` + 4 điểm + handle) nằm
  sau ~95 byte. Trước đây chỉ tìm B ở offset +15 → handle null → hình học mất ma trận (thành bồn tắm revit.vsfx nằm ở
  gốc toạ độ). Sửa xong: revit.vsfx khớp bảng extents 496 → 535 instance.
- Đơn vị: không có bản ghi đơn vị → mặc định feet (mái ~40 đơn vị ≈ 12 m).

## Handle đối tượng (ID hiển thị khi chọn) — `Instance.handle` (string), `entityIds()` trong meshData.ts
- **Bản ghi handle nguồn** (chung cho 2 nhánh): `01 01 00 00 00 [72|73] | 00×7 | 08 00 00 00 | u32 id` (`scanSourceRecords`).
- **IFC**: handle = bản ghi trên **đầu tiên sau header entity**, in thập phân. Entity thường → node đứng sau dữ liệu
  (cây dont.vsfx = 18258, xác nhận bằng viewer gốc). INSERT (cửa sổ/cửa đi, `OdIfcRepresentationMap`) có bản ghi riêng
  NGAY SAU TÊN (77022, 77033… tăng dần) — lấy node phía sau là SAI (14 cửa sổ + 1 cửa bị gộp vào sàn 77238).
  Thân block (owner ≠ model space) dùng handle entity cha.
- **Chọn / ẩn / cô lập theo phần tử**: instance cùng handle = một đối tượng (`entityIds`). dont 160, mp 2351 (cửa + thân
  cửa), revit 430 (vd ghế lounge 735739 = 14 phần), school 5409 (mỗi cầu thang 102 phần).
- `dbHandle` (chỉ IFC, in trong console): handle bản ghi của CSDL .vsfx = khoá bảng extents (cây trên = 0x8d). KHÔNG phải
  thứ người dùng gọi là handle. Lấy bằng khớp bbox với bảng (`assignDbHandles`, `scanExtents`).
- **OdTv (Revit)**: **Element ID của Revit**, in thập phân. Bản ghi phần tử chứa `01 01 00 00 00 73 | 00×7 | 08 00 00 00 |
  u32 Element ID`, rồi (≤ 40 byte) `0C 02 00 00 00 [handle CSDL]` — cùng cấu trúc node IFC. Có cho system family (bản ghi
  mở đầu `50 00 11 00 00 01 01 … 73`) lẫn family instance (nằm trong bản ghi C). Phần tử của đối tượng = bản ghi phần tử
  có handle CSDL lớn nhất ≤ handle **bản ghi hình học g** (KHÔNG dùng handle holder/cấp cao: nhỏ hơn bản ghi phần tử nên
  mặt đất 0x196 = 411452 từng bị gán vào mái 0x18c, cột school bị gán vào mái). Xác nhận bằng viewer gốc: mái revit.vsfx
  = 243274 (CSDL 0x18c); mặt đất = 411452 ("Surface"); bồn tắm = 420270. revit 449 phần tử, 471/472 đối tượng; school 5460 phần tử, 5814/5817.
  Tên hiển thị lấy từ cây CDA: `03 04 [u64 Element ID] [u16 len] tên UTF-16` kết thúc bằng `[id]`
  (`scanElements` / `scanElementNames` trong parseTv.ts). Trước đây tên luôn là "tv".
- Không tìm được → `#<chỉ số>`.
- **Đường viền đầu file ở cấp Model Space (`0x78`)** (`Technicalschoolcurrentm - {3D}.vsfx`, 6 đường polyline trước `rec[0]`): nằm gọn trong bbox của phần tử đầu tiên ngay sau (`105545 Surface`) → `attachLeadingLines` (parseTv.ts) gắn chung `handle`/`name` để gộp cùng phần tử đó (hết `#0 tv`, `5420 → 5419` đối tượng).

## File BẢN VẼ (sheet3.vsfx, Revit sheet "A103 Elevations/Sections") — mới hiểu một phần (2026-11-28)
- Bản ghi mở đầu bằng `40 00 11` (8 546 cái), KHÔNG phải `50 00 11` (chỉ 32 byte lẫn trong dữ liệu). Nhận nhầm → 0 bản ghi → mất cây,
  mọi ma trận/handle → cả mô hình (nhà + địa hình + 600-shell lặp…) dồn về gốc toạ độ. `scanRecords` chuyển sang `40` khi nó áp đảo
  (> 4 × số `50`); file_1/file_5 chỉ có lẻ tẻ 1/357 bản ghi `40` mà nhận vào sẽ đổi ma trận 4/204 shell → để nguyên. Sau sửa: 965 instance,
  964 có handle; các file khác 0 shell đổi.
- Chuỗi trong file: `*Paper_Space`, `Layout1`, `Model`, view `South_Front`, `Longitudinal_Section_Front`, `Elevations_Sections_Front`, vật liệu
  `GeneratedMaterial__N`, và ~70 chuỗi UTF-16 của khung tên/nhãn ("Sample House", "A103", "Level 1", "6000"…) nằm xen giữa các shell.
- Bản ghi chữ (`scanTexts`, đối chiếu bằng mắt với ảnh gốc A103): `0C 00 [2 byte] 00 0D | x y x y (cặp sau lặp lại) | 01 | rộng (1.0) | cao chữ f64 |
  u16 số ký tự | UTF-16`. Chữ XOAY (ngày giờ mép phải) có byte cờ `05` thay `0D` và thêm góc quay f64 sau `01`. Canh trái + đường cơ sở; cao Revit = cao chữ
  hoa (Arial 0.716 em). Toạ độ giấy: feet, gốc góc dưới trái, A1 ≈ 2.76 × 1.95 ft. Màu chữ: bản ghi `0D 04|06 … C2` ngay trước; KHÔNG có → đen
  (màu đối tượng ở đó là trắng của khung giấy, từng làm "A103" trắng trên giấy trắng). Chữ vẽ bằng texture canvas (`addTexts` trong buildScene.ts), không chọn được.
- TRANG GIẤY (`markPaperSpace`, parseTv.ts): KHUNG = instance chỉ có ≥ 8 đường phẳng, bbox local bắt đầu ở gốc, dài/cao 1.2–1.6, nhiều đường nhất
  (33 đường 2.76 × 1.95; khung cắt view cũng dạng này nhưng ít đường hơn — từng chọn nhầm cái 12 đường 3.71 × 2.95). Trang giấy = mọi instance CÙNG
  handle với khung (chữ khung tên bị gán ma trận đặt tờ vào không gian 3D (85.7, −7.2, 19.7) nên ép ma trận đơn vị) + instance có đường/chữ mà bbox world
  (XY) nằm trong khung (nhãn "South", "1 : 100"). Chỉ coi là file bản vẽ khi trang giấy có ≥ 5 chữ (revit.vsfx có vài khung 2D tương tự → phải huỷ).
  Ở chế độ `sheet`, meshData CHỈ dựng instance `paper` (bỏ mô hình 3D), camera nhìn thẳng từ trên xuống.
- VIEWPORT — điều đã đo được (2026-11-28, chưa đủ để dựng):
  * Mô hình xuất HAI BẢN SAO của cả mô hình, mỗi bản cho một view: instance ~0–617 = view South (chú thích nằm trên mặt phẳng y = −62.49),
    ~617–990 = view Longitudinal Section (y = −7.16). Mỗi bản có 25 instance chú thích (lưới 1–7, level, chữ) trên mặt phẳng view; còn lại là nhà + địa hình.
  * Tỉ lệ 1:100 (chữ " 1 : 100"). Từ ảnh gốc: giấy = a + 0.01·X, b + 0.01·Z (nhìn từ phía nam, X sang phải, Z lên): South a = 0.854, b = 1.44 (Level 1 ở y giấy 1.44;
    lưới 1…7 cách 9.84 ft → 0.0984 ft giấy); Section a = 0.854, b = 0.671. a, b là vị trí khung viewport trên tờ — CHƯA tìm thấy trong file.
  * Bản ghi view (~1.37 MB, gần tên `South_Front` / `Longitudinal_Section_Front` / `Elevations_Sections_Front`): sau tên có 2 f64 (106.81, 189.89 | 101.03, 179.60 | 0.99, 1.76 — tỉ lệ
    9:16 → có vẻ là trường nhìn), điểm 3D (5.33, −61.49, 16.57 | 0.29, −6.16, 18.38), −1.0, 50.0. Điểm 3D nằm sát mặt phẳng view nhưng KHÔNG phải tâm khung viewport
    (suy từ ảnh: tâm x ≈ 0.98 ft giấy, còn điểm này cho 0.90). Chưa có bản ghi nào chứa vị trí/kích thước khung viewport.
  * Nhà KHÔNG hiện trong view South ở ảnh gốc dù bản sao có đủ nhà → viewport còn cắt theo độ sâu (lát mỏng quanh mặt phẳng view); độ sâu chưa biết.
- VIEWPORT ĐÃ DỰNG THEO ẢNH (2026-11-28, hiệu chỉnh — KHÔNG đọc từ file): `markViews` + `VIEW_PRESETS` (parseTv.ts), `viewMatrix`/`annMatrix`/`clipPoly`/`clipSeg` (meshData.ts).
  * view = khoảng instance [from, to] (bản sao đầu 0…chú thích cuối ở mặt phẳng −62.49; bản sau tới trước instance giấy đầu tiên), tra preset theo y0.
  * chiếu: giấy = (a + 0.01·X, b + 0.01·Z), độ sâu z' = −0.0002·(Y − y0) (nén mạnh vì camera bản vẽ là phối cảnh; để z' = −s·Y thì tấm địa hình dài lệch ra ngoài khung).
    Cắt tam giác/đường/chữ theo khung `crop`; lát độ sâu: South 'inside' (mọi đỉnh trong [y0−0.05, y0+1]), Section 'touch' (có đỉnh trong [y0−0.05, y0+18]).
  * CHÚ THÍCH có kích thước tính theo tỉ lệ in (đầu level, vòng lưới, chữ; local < 0.5 ft): chỉ dời vị trí theo tỉ lệ, giữ nguyên kích thước (`annMatrix`) — nhân s thì nhỏ đi 100 lần.
  * ĐƯỜNG LEVEL (instance chung với đầu level) có toạ độ local = toạ độ mô hình TUYỆT ĐỐI (x, y0, 0) nhưng bị áp ma trận đầu level → rơi z ≈ y0; nếu áp ma trận làm z ∉ [−30, 60]
    mà ma trận đơn vị thì vào dải → dùng ma trận đơn vị (heuristic).
  * mô hình xuất kiểu hidden-line: mặt/chữ/đường TRẮNG, nét đen do cạnh → chữ và đường viewport vẽ đen, mặt giữ màu file; vật liệu bản vẽ là MeshBasicMaterial (không chiếu sáng).
  * (cập nhật sau lần so ảnh thứ 2) Section dùng lát 'cut' = shell CẮT QUA mặt phẳng view (hi ≥ y0−0.05 và lo ≤ y0+0.3), kính trong viewport tô xanh nhạt d2e9f6 (file lưu trắng) bằng
    MeshBasicMaterial trong suốt 0.6; thêm instance trang giấy có CÙNG ma trận đặt tờ (85.7, −7.16, 19.7) với chữ khung tên nhưng khác handle (đầu bảng "Description"/"Date") — chỉ nhận khi
    mọi toạ độ local nằm trong khổ giấy (cùng ma trận mà có đường toạ độ mô hình tuyệt đối thì KHÔNG phải giấy; nhận hết thì bbox phình ra ±20 m, màn hình trống).
  * MÀU XANH LÁ của nhãn view ("South", "Longitudinal Section", gạch chân): KHÔNG có trong bản ghi màu (nhãn South ghi `000000 C2`, nhãn Section `C0` ByLayer), không có `FF FF FF FF … C2 FF`
    gần đó, vật liệu gần nhất là 7f7f7f (đã thử lấy màu vật liệu → xám sai) → HIỆU CHỈNH THEO ẢNH: instance trang giấy nhận bằng luật 2 của markPaperSpace
    (`Instance.viewLabel`) vẽ chữ dài (không phải "1 : 100", không phải số) và đường bằng 0x008000 (meshData.labelInk). Vòng tròn quanh số vẫn đen (cạnh vẽ chung màu cạnh).
    Có thể màu nằm ở bảng layer/linetype chưa dò ra.
  * VÒNG TRÒN (kiểu hình học 00, `scanCircles`): `01 00 00 00 | 00 | 00 00 00 00 | 0C 00 00 00 00 | tâm (3 × f64) | bán kính (f64)`, mặt phẳng XY local, đổi thành đường gấp khúc kín 33 điểm
    (dùng chung chunk `wire`). sheet3 có 26 cái (bán kính 0.0213 = bong bóng lưới, 0.0131 = đầu level, + vòng số nhãn view); file_1 có 1 cái (r = 1/48 ft); các file khác 0.
    Hình học kiểu 06 đã nêu bên dưới KHÔNG phải vòng tròn (là khung bao chữ).
  * SỐ LƯỚI "1" của view South bị rơi về gốc toạ độ (M instance là đơn vị trong khi vòng tròn cùng đầu có ma trận đúng): `fixHeadTexts` ghép chữ nhỏ ở gốc với vòng tròn cùng bán kính với các vòng ĐÃ có
    chữ ở giữa nhưng chưa có chữ → đặt `Shell.textM` = ma trận vòng tròn (meshData dùng textM cho cả lát độ sâu lẫn vị trí chữ). Ghép nhầm vòng đầu level (bán kính khác) từng làm số 1 nằm cạnh "Level 1".
  * NÉT ĐỨT: file KHÔNG lưu kiểu nét trong bản ghi đường (đã so cờ màu cb/04, 80/02, 8a/00… — không thấy khác biệt tương ứng) → hiệu chỉnh theo ảnh: đường nằm đúng trên mặt phẳng view
    (Y = y0 ± 0.01) và dài > 5 ft vẽ đứt (nét 0.03 ft, hở 0.012 ft giấy) — `dashSeg` trong meshData.ts. Đường lưới và đường level ra đứt; vài đường khác trùng điều kiện cũng đứt.
  * LEVEL PHỤ (Level 2 / Level 1 Living Rm. / Foundation + giá trị 3000 / −550 / −800), 4 nguyên nhân gộp lại (2026-11-28):
    1. CHỮ BIẾN THỂ TUYỆT ĐỐI: `0C 00 46 20 00 0C [f64 |y0|] x y x y | 00 | góc≈0 | −1.0 | 0.0 | 1.0 | cao | u16 | UTF-16`; toạ độ là toạ độ MÔ HÌNH (x = X, y = Z, cao chữ 0.984 ft = 3 mm × 100), nên chiếu CÓ nhân tỉ lệ s
       (khác chữ kiểu in). `scanTexts` nhận biến thể này, `Shell.text.abs`; meshData bỏ qua ma trận instance, dùng (a + s·x, b + s·y).
    2. RANH GIỚI VIEW: bản sao South kéo dài tới instance 648 chứ không dừng ở chú thích có chữ cuối (639) — các đường level phụ (toạ độ tuyệt đối, y = −62.5) đứng SAU, không kèm chữ nên bị tính vào Section.
       `markViews` giờ lấy cả đường phẳng (không chỉ chữ) và CHỈ xét mặt phẳng có trong bảng `VIEW_PRESETS` (mặt phẳng khác như y = −11.27 làm `from` nhảy lung tung).
    3. CHỈ SỐ INSTANCE: các bước đánh dấu giấy/view phải chạy trên danh sách ĐÃ BỎ instance rỗng (`live` trong parseTv) — đúng danh sách meshData dùng, nếu không from/to lệch.
    4. ĐẦU "Roof Line" của view Section MẤT ma trận (M đơn vị, lọt vào khổ giấy → bị coi là giấy): `inheritLostMatrices` cho instance nhỏ kiểu in M đơn vị nhận ma trận của instance cùng handle GẦN NHẤT có ma trận. Ma trận đó (85.7, −7.16, 19.69)
       TRÙNG ma trận đặt tờ giấy nên lượt "cùng ma trận đặt tờ" của `markPaperSpace` phải loại instance nhỏ gần gốc (không có toạ độ local > 0.5).
  * HATCH GẠCH địa hình (hiệu chỉnh theo ảnh): file KHÔNG có hình hatch — chỉ có vật liệu tham chiếu texture `strokes_ogs.tif` (115 mục ở ~1.32–1.40 MB, đường dẫn UTF-16; ảnh không nằm trong file),
    nên viewer gốc tô bằng texture ngoài. `terrainCut`/`hatchSegments` (meshData.ts): tấm địa hình = shell lớn nhất (≥ 300 đỉnh, rộng > 100 ft) trong khoảng instance của view; đáy = shell phẳng rộng > 100 ft thấp nhất
    (z = −10 South, −15 Section); mặt cắt = giao tam giác của tấm với mặt phẳng y = y0 (sắp theo X); vùng giữa mặt cắt và đáy kẻ gạch xây so le (hàng cao 0.0074 ft, viên rộng 0.0316 ft giấy) + đường mặt cắt + đường đáy.
    Hình dạng đúng ảnh gốc (dải phẳng bên trái, nêm dốc lên bên phải); hoạ tiết gốc là đan rổ, ở đây chỉ xấp xỉ bằng gạch.
  * Kiểu hình học 06 (80 cái, `0C 00 05 00 00 | cnt = 4` rồi 4 bộ ba) KHÔNG phải vòng tròn: giá trị đầu là vị trí chữ (−0.068 = x "Level 1") — có vẻ là khung bao chữ. Vòng tròn số lưới
    và nét đứt của ảnh gốc chưa tìm thấy trong dữ liệu (không có shell/đường nào cho vòng lưới).
  * CÒN THIẾU so với ảnh gốc: vòng tròn quanh số lưới, đường nét đứt, level 2 / foundation / living, hatch địa hình (gạch), mặt cắt qua nhà (kính xanh, dấu +), cắt chuẩn bằng mặt phẳng
    thay vì lấy cả shell chạm lát; view Section còn thừa vài cung/cây.
- **ẢNH BITMAP / LOGO khung tên** (2026-12-01, sheet3.vsfx — ô logo "Autodesk" trong khung tên; trước đó ghi "chưa làm logo Autodesk"): ảnh nằm NHÚNG, KHÔNG NÉN: `u32 rộng | u32 cao | u32 4 | u64 N | N byte`,
  BGR 24-bit, hàng căn 4 byte (stride = (rộng·3 + 3) & ~3, N = stride·cao), hàng đầu = hàng DƯỚI CÙNG (như BMP); sheet3: 1063 × 206, N = 657 552 (dò bằng cách thấy các đoạn 0xFF cách đều 3 192 byte, không có chữ ký PNG/JPEG/zlib).
  Thực thể ảnh trong cây phần tử: `gốc (3×f64) | u (3×f64) | v (3×f64) | rộng px (f64) | cao px (f64)`, u, v = vector đơn vị bao trọn ảnh (cặp rộng/cao f64 còn xuất hiện lần nữa ngay trước khối dữ liệu — bỏ lần đó).
  VỊ TRÍ + CỠ nằm ở ma trận RIÊNG (có tỉ lệ nên `scanTransforms` bỏ qua) trong danh sách con của phần tử cha: `12 00 00 00 00 08 00 00 00 00 [u64 handle phần tử chứa ảnh] 00 00 | 01 01 | tịnh tiến 3×f64 | 3×3 f64`; sheet3: tịnh tiến (2.385, 1.739),
  chéo (0.2909, 0.0563, 0.0162) → ảnh 0.2909 × 0.0563 ft nằm trong ô logo (x 2.381–2.685, y 1.670–1.858; đo từ ảnh khoanh đỏ của người dùng). `scanImages` (scan.ts) + `ImageItem` (types.ts) + `addImages` (buildScene.ts, DataTexture); chỉ chạy với file bản vẽ (≥ 50 chữ).
  school_sheet_1 có cùng ảnh 1063 × 206 nhưng mục phần tử KHÔNG có ma trận (flag 00 rồi sang bản ghi kế) → chưa biết vị trí, bỏ qua (không vẽ ở gốc toạ độ).
- school_sheet_1.vsfx (2026-11-28): bản vẽ mặt bằng (view `01_-_Entry_Level`, `Floor_Plan`), cũng bản ghi `40 00 11`, 233 chữ nhưng KHÔNG có khung giấy/khung tên (chỉ 100 đường toàn file, không có đường nào ≥ 8 điểm
  phủ khổ giấy; khung tên chỉ còn chữ: 57 chữ trong một instance, local x 3.4–3.9 ft → giấy rộng ≥ 3.9 ft ~ A0). `markPaperSpace` không có khung nên trả false → trước đây mở như mô hình 3D phối cảnh. Giờ `hasTitleBlock`
  (instance ≥ 15 chữ có ≥ 3 từ khung tên Revit) → `VsfxModel.plan`: vẫn mở như bản vẽ 2D (nhìn thẳng từ trên xuống, tắt xoay, vật liệu không chiếu sáng) và hiện cả mô hình như mặt bằng; CHƯA có khung giấy/viewport
  cho file này (hai bản sao mô hình của hai view nằm cạnh nhau).
- school_sheet_1 (cập nhật): khung giấy + khung tên nằm CHUNG instance với 57 chữ khung tên (instance có ma trận đặt tờ M=(53.6, 94.9, 0), bbox 0..3.90 × 0..2.76), và 36 đường khung/khung tên ở dạng
  đường có khối thuộc tính (`05 00 00 04 10 00 …20 00 00 00 01 00 [B G R] C2 00 | 0C …`, `scanLines`). `markPaperSpace` giờ không tính chữ vào `other` → nhận file này là sheet (khung, khung tên, bảng sửa đổi hiện đúng).
  VIEWPORT MẶT BẰNG (2026-11-28, `SheetView.plan`, `PLAN_VIEW` trong parseTv.ts — HIỆU CHỈNH, chưa đọc từ file): khi markViews không ra view mặt đứng nào, tạo một view chứa mọi instance không phải giấy;
  giấy = (a + 0.01·X, b + 0.01·Y), a = 1.016, b = 1.32 (đo từ ảnh gốc: lưới 1 và 10 ở x giấy 0.714/2.863, lưới A và J ở y 2.304/0.576; ảnh 1800 px = 3.90 ft), khung cắt [0.38, 0.1, 3.02, 2.6]; cao độ cắt z0 = 3.9 ft (4.0 làm mặt trên đúng 4.0 ft trùng mặt phẳng cắt → vệt rác). Phần thân: GIAO từng tam giác với mặt phẳng
  Z = z0 → đoạn thẳng đen (tường/cột/cửa cắt); KHÔNG chiếu mặt (mặt đứng chiếu xuống thành vệt dài). Chú thích (chữ, đường, shell < 0.5 ft trong instance có chữ/đường) giữ nguyên kích thước giấy (`annMatrix`
  có nhánh plan); shell nhỏ của instance thuần lưới (vật 0.49 ft thật) KHÔNG được coi là chú thích (từng bị phóng 100× thành vệt). Đường lưới (handle 303451) có toạ độ local = toạ độ mô hình tuyệt đối nhưng mang
  ma trận bậy (180.6, −52.2, 7.1, lật): nếu áp ma trận làm đường rơi khỏi bbox mô hình ± 40 ft mà ma trận đơn vị thì nằm trong → dùng đơn vị. Kết quả: lưới A–J / 1–10, tag phòng, tường, cầu thang hiện đúng bố cục.
  HATCH CHẤM SÀN (hiệu chỉnh theo ảnh, file không lưu hatch): `SheetView.hatchZ` = 0 (mặt trên sàn, tổng diện tích tam giác nằm ngang ở z = 0.0 ≈ 19 500 ft², = diện tích nhà); `stipple()` (meshData.ts) rải ~1 chấm/0.011² ft giấy (đoạn 0.0015 ft) ngẫu nhiên hạt giống cố định trong tam giác sàn. Shell sàn phải qua được `yIn` (nhánh chạm hatchZ). SỌC ĐEN khoảng thông tầng: tấm ở z = −0.5 ft (instance 205, 6 tam giác, bbox 24..53 × −40..64 ft) = đúng vùng sọc của ảnh gốc; `SheetView.stripeZ` + `stripes()` kẻ đường dọc (theo Y) cách 0.0103 ft giấy. Zoom nhỏ thì sọc ra xám (vẽ 1 px) chứ không đen đặc như ảnh gốc.
  CUNG MỞ CỬA (mặt bằng, SUY LUẬN theo ảnh — file KHÔNG lưu cung): instance cửa chỉ có 2 đường/cánh (cách 0.2 ft, dài ~3 ft, z ≈ 7 ft, không shell), gốc instance = tâm cửa trên mặt phẳng tường.
  `addDoorSwings` (parseTv.ts): bản lề = đầu cánh gần mặt phẳng tường, cung 1/4 đường tròn tâm bản lề bán kính = dài cánh, từ mũi cánh tới vị trí đóng về phía tâm cửa; cánh song song tường bỏ qua.
  Kèm theo: `scanLines(raw, lenient)` — file bản vẽ (≥ 50 chữ) nhận cả đường KHÔNG có bản ghi màu nếu dài > 5 ft (đường lưới 7–10, dây kích thước phía trên, ~120 đường bị bỏ sót trước đó; đường ngắn không màu
  rơi vào khổ giấy và bị coi là giấy); sheet3 +4 đường, school/revit +8/+2 chưa đổi vì texts < 50.
  NÉT GẠCH–CHẤM đường lưới (hiệu chỉnh theo ảnh, file không lưu kiểu nét): `dashDotSeg` — gạch 0.06 / hở 0.012 / chấm 0.008 / hở 0.012 ft giấy; áp cho đường lưới nhận ra bằng ma trận bậy (không phải ma trận đơn vị) + dùng ma trận đơn vị; dây kích thước (ma trận đơn vị) vẫn liền nét.
  DÂY KÍCH THƯỚC + GHI CHÚ (mặt bằng): số đo ("7315", "2642", "35154"…) và ghi chú ("Exterior overhead canopy…") là CHỮ TÍNH THEO ĐƠN VỊ MÔ HÌNH (cao 0.82 ft = 2.5 mm × 100, ma trận đơn vị, toạ độ local = toạ độ mô hình) — khác chữ chú thích kiểu in (cao ≤ 0.015 ft).
  Trước đây chỉ nhận cao ≤ 0.015 nên chúng bị đặt ngoài khung rồi bị cắt. Giờ `modelText` (meshData.ts): cao > 0.05 ft trong view mặt bằng → chiếu có nhân tỉ lệ s (như chữ `abs` của mặt đứng), chữ không qua kiểm lát Z. Khung cắt mở rộng x0 = 0.2 để thấy ghi chú bên trái.
  TAY DẪN GHI CHÚ ("Exterior overhead canopy…", ảnh gốc: đường ngang + 2 đường chéo có mũi tên mở trỏ tới lưới C và một điểm phía dưới): 2 đường 3 điểm (-64.0,59.9 → -60.3,59.9 → -46.4,56.2 / -48.7,63.0) toạ độ tuyệt đối trong instance mang ma trận bậy (cùng handle 303451 với đường lưới).
  Nhận ra bằng: tâm toạ độ local > 20 ft cách gốc + ma trận có dời > 20 ft (cánh cửa local ±3 ft thì ma trận là thật) → dùng ma trận đơn vị; nét LIỀN (nét gạch–chấm chỉ cho đường dài > 20 ft). Mũi tên KHÔNG có trong file — vẽ thêm đầu mở dài 1.8 ft, ±10° (hiệu chỉnh theo ảnh).
  CẦU THANG (mặt bằng): một đối tượng cầu thang = 2 instance cùng handle (vd 172987 → instance 219 z 0–12.5 và 220 z 12.5–24.9, mỗi cái 180 shell nhỏ, cùng bề ngang 5.6 ft × dài 29 ft) + lan can (40 shell mỏng).
  Mặt cắt Z = 3.9 ft chỉ cắt vài bậc nên ảnh gốc (vẽ mọi bậc) không khớp: `stairs` (meshData.ts) nhận ra instance ≥ 100 shell, rộng < 12 ft, dài < 70 ft, cao ≥ 5 ft, bắt đầu thấp hơn mặt cắt (instance 219/253, 4 cầu thang
  góc cũng vậy) và vẽ các cạnh THEO TRỤC của mọi mặt bậc nằm ngang (bất kể cao độ); instance bậc trên (220/254, bắt đầu 12.5 ft) bỏ. Nhận ra bằng hình dạng, chưa có tên Revit.
  (Sửa ghi chú trên: instance 220/254 là run DƯỚI z 0–12.5, 219/253 là run trên — đã dùng đúng nhờ điều kiện z thấp nhất.) Bậc = hộp mỏng (riser dày 0.02 ft, cao ~0.48, cách nhau 0.98 ft; 25 bậc/chạy, chiếu nghỉ giữa 5.3 ft) nên vạch bậc cách ~1 ft là ĐÚNG.
  CHIẾU NGHỈ + THANH CẠNH (ảnh gốc, đã cắt/phóng to để so): mỗi thang = 2 chạy bậc, chiếu nghỉ GIỮA là khoảng TRỐNG (không vạch, không hộp) giữa hai chạy, hai bên là thanh cạnh/lan can nét dày liền suốt chiều dài (có đoạn trắng nhỏ ở chiếu nghỉ),
  + 1 đường dọc giữa liền nét. Dữ liệu: chiếu nghỉ KHÔNG có tấm (chỉ có thanh cạnh mỏng 0.16 ft, mặt nghiêng). Code: với thang, `stairs` vẽ cạnh theo trục của MỌI tam giác có hình chiếu mỏng (< 0.5 ft) — gồm mặt bậc (riser dày 0.02) và mặt nghiêng của thanh cạnh (cho đường dọc liền hai bên);
  bỏ tam giác có hình chiếu lớn (mặt đế/chiếu nghỉ) để không ra hộp thừa.
  KHUNG CHẠY THANG: 4 đường mô hình liền (instance 206–212, 217: 4.0..13.2 × −40.3..−14.3 và −4.3..21.7) lớn hơn thang ~2 ft mỗi bên; ảnh gốc vẽ nét đứt mảnh → đường 2 điểm trục thẳng nằm trong bbox thang ± 2.6 ft vẽ `dashSeg(0.012, 0.009)`.
  KÝ HIỆU CỘT CHỮ I (chữ I trong vòng tròn, cạnh lưới C/E): là cột thép I thật (instance 1251/1253/1255…: 12 đỉnh mặt trên z = 2.0, tiết diện 0.67 × 0.67 ft, cao tới 13.45 ft) — mặt cắt Z = 3.9 ra đúng chữ I; VÒNG TRÒN KHÔNG có trong file → `columns` (meshData.ts) vẽ vòng bán kính 0.75 ft mô hình
  quanh mọi cột (≤ 20 shell, tiết diện < 1 ft, cao ≥ 8 ft) bị mặt cắt đi qua (hiệu chỉnh theo ảnh: đường kính vòng ≈ 2× cạnh chữ I).
  CÒN LẠI so với ảnh gốc: vài đoạn đường lưới thừa ở mép phải, z0 chưa đối chiếu, dây kích thước chưa so từng nét; mặt bằng chỉ có các shell bị cắt (sàn/vật thấp hơn mặt cắt "nhìn xuống" chưa vẽ).
- Bản vẽ: đã tắt xoay (`setSheetControls` trong Viewer.tsx): chuột trái = pan, lăn = zoom.
- CHƯA làm: viewport (camera/tỉ lệ 1:100/khung cắt → nội dung South/Longitudinal Section: lưới, level, hatch, kính xanh), các dòng bảng sửa đổi, logo Autodesk.
  28/81 chữ (Level 1, 6000, số trục 1–7…) là chú thích của mô hình trong toạ độ 3D — thuộc viewport, chưa vẽ.

## Đường gấp khúc (hình học kiểu 05) — OdTv/Revit
Header giống shell nhưng byte kiểu = 05: `05 00 00 00 00 0C 00 [cờ] [cờ2] 00 | u32 cnt | cnt × (x,y,z f64)`, KHÔNG có face list (hết là sang
bản ghi kế). Gặp: file_5.vsfx (1 759 đường 2 điểm: ống/ống luồn dây Revit — xanh 003fff, cam ff7f00, olive a5a552, nâu 7f5f00, đen),
file_1 2 030, file_2 858, revit 113, school 109; file IFC không có. Màu = bản ghi `0D 04|06 00 00 [f1 f2] 00 [B G R] C2` ngay trước;
`000000` là đen THẬT (khác shell, nơi 000000 = chưa đặt màu); `C0` (ByLayer, f1/f2 = 0A/02) = không có màu riêng → dùng màu đối tượng.
`scanLines()` (scan.ts) chỉ nhận khi có bản ghi màu phía trước; chỉ nối cho nhánh OdTv (`parseRaw`). Vẽ: chunk kind `wire` (không mặt,
chỉ đoạn thẳng, vật liệu LineBasicMaterial theo màu). Chọn được bằng click: `hitTest` dò LineSegments với ngưỡng thô 0.5 m rồi lọc dung sai 6 pixel
(Three chỉ nhận ngưỡng theo toạ độ local nên chia cho tỉ lệ world); highlight cam dày 3 px. Không bị tắt bởi "Hiện cạnh". Đã thấy thêm kiểu 20 (school,
454 cái) và 00 (12) — chưa đọc. Số "shell → mesh" trong bảng KHÔNG đếm đường (có dòng "N đường" riêng) nên số chuẩn ở verification.md giữ nguyên.

## Chữ Revit ("Model Text : …")
Mỗi đối tượng chữ xuất kèm một "tấm nền" hộp = 8 shell 4 đỉnh LIỀN NHAU Ở ĐUÔI danh sách shell của đối tượng (sau chữ cái cuối), thứ tự:
mặt đầu trái, ngang, đầu phải, ngang, ngang, mặt giữa, 2 mặt rộng. Vẽ ra nền trắng đục sau chữ. file_1.vsfx: 7/7 đối tượng chữ đều
đúng 8 shell này (vd 2184042 "Snowdon Towers"). `removeTextPlates()` trong parseTv.ts: bắt 5 shell dài (≥ 90% trục dài nhất, ≤ 8 đỉnh,
đối tượng ≥ 20 shell) rồi mở rộng ra 8 shell cuối nếu đều nhỏ và chứa đủ 5 cái kia. Lần đầu chỉ bắt 5 cái dài → còn sót 3 vạch cam
(mặt đứng ngắn). Thử bắt mặt đứng theo tỉ lệ chiều cao → sai: mặt bên thân chữ cuối cũng cao ~80%, và chữ xoay/ngả có hộp thấp hơn chữ.
Chỉ file_1 có chữ (revit/school/file_2 không); suy luận từ 7 đối tượng, chưa có spec.

## Kính
**CẬP NHẬT (OdTv)**: bản ghi vật liệu CÓ lưu độ đục — f64 ở `+478` tính từ ngay sau tên `GeneratedMaterial__N`, 1 = đặc,
kính Revit (diffuse 828d89) = 0.35, các vật liệu mờ khác 0.1–0.9 (cả revit.vsfx lẫn school.vsfx). Chỉ đọc khi f64 ở `+172` ≥ 1
(biến thể bản ghi kia có 0.1/0.5 ở đó và +478 = 0). Parser gắn `Part.opacity`; `GLASS.opacity` (người dùng chỉnh) ứng với 0.35,
vật liệu khác co giãn theo tỉ lệ. Nhánh IFC vẫn dùng heuristic bên dưới.
**Độ đục 0 = trong suốt 100%** (Revit transparency 100%, vd khối `延焼ライン2階以上` 59825593 ở file_2.vsfx, vật liệu
`ff8040`): từng bị bỏ vì chỉ nhận (0,1) → vẽ khối đặc màu cam. Giờ vẽ vô hình (chỉ còn viền mờ) và không nhận click. Ghi chú cũ "không lưu opacity" chỉ đúng cho IFC.

(Cũ) File **không lưu độ trong suốt** (đã so header kính vs tường, layer `A-GLAZ` vs layer khác, và đuôi bản ghi vật
liệu — giá trị f64 ở đó là độ bóng, không phải opacity). Nhận diện bằng heuristic trong `src/vsfx/meshData.ts`:
màu xanh (`B > R + 40`) **và** tấm mỏng (chiều nhỏ nhất ≤ 30 mm, chiều thứ hai ≥ 200 mm). Màu kính trong cả 3 file
là `0080C0`. Cách vẽ chỉnh theo hằng `GLASS` trong `src/vsfx/buildScene.ts` (người dùng tự chỉnh opacity).

- **Kính trắng trong khung** (factory.vsfx / file_4, 2026-12-01): cửa sổ dạng INSERT `OdIfcRepresentationMap` có mọi shell cùng màu ffffff nên heuristic màu bỏ sót → ô cửa đặc. INSERT không mang loại IFC (chỉ 2 `IfcWindow`, 19 `IfcDoor` có tên thật).
  `framedPanes` (meshData.ts): shell là HỘP ≤ 8 đỉnh, dày ≤ 5.5 mm, hai chiều kia 300–2 500 mm, màu trung tính sáng (chênh kênh ≤ 24, min ≥ c0) VÀ nằm trọn trong hộp bao của một shell dày hơn rộng hơn ≥ 10 mm (khung). Vd cửa factory: khung 1945×30×1350, lá kính 1865×5×1250 ×2.
  Mỗi điều kiện có lý do (đã thử trên 13 file IFC mẫu): nới dày 8 mm hoặc bỏ điều kiện màu → lá cửa gỗ file_16 (825×8×1797, d3c7ab, 234 shell) thành kính; bỏ giới hạn 2 500 mm → tấm 1268×6×2591 của mp (lá cửa) thành kính; bỏ giới hạn ≤ 8 đỉnh →
  mặt bích/đĩa đệm ống 1.6 mm của mp (342×342, c0c0c0, hơn 1 000 đỉnh) thành kính. Kết quả cuối: chỉ factory (7 shell) và file_4 (7) đổi.

## Đã thử và SAI (đừng thử lại)
- "Màu entity 7f7f7f = mặc định, thay bằng màu vật liệu" (school.vsfx): mái thành be/hồng (vật liệu bfb3ad) trong khi ảnh chuẩn
  mái xám; revit.vsfx tường cũng ngả be. Tường trắng / cửa kem của school.vsfx chưa tìm ra nguồn màu.

## Đã tìm nhưng KHÔNG có trong file (đừng dò lại)
- Màu gỉ sét tường nhà phụ (revit.vsfx): không có trong màu entity, 93 vật liệu, màu theo face —
  `BD6236`/`662C10` là của đồ nội thất. Nhiều khả năng ảnh chuẩn lấy từ texture vật liệu.
- Màu nâu thành đất (revit.vsfx): không có màu nâu quanh địa hình; viewer gốc có lẽ tự tô mặt cắt.
- file_4.vsfx (IFC2x3 mm, Downloads): 8/42 bàn cùng định nghĩa khối (map 1576) + vài proxy (167834, 167888, 1076078…) lơ lửng ở z 0.6–3.1 m.
  Đã soi byte: bản ghi INSERT giống hệt bàn ở sàn (chỉ khác P), không có ma trận/giá trị đối trọng, bảng extents của ODA cũng ghi đúng
  độ cao đó, không mục dư nào ở chỗ khác. Kết luận (2026-11-28, người dùng chốt): dữ liệu file gốc là vậy, KHÔNG sửa parser.
- Opacity của kính: xem mục Kính.
- Đường chéo trong viền chọn của đường (school.vsfx): cạnh ở mặt đáy khối đường (z −8.41, dưới địa hình), 2 tam giác chồng nhau
  pháp tuyến ngược. Viền chọn giờ bật depthTest nên không vẽ xuyên; dữ liệu không sai.
