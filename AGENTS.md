# AGENTS.md — VSFX viewer (3d-overlay)

Hướng dẫn cho mọi agent (Codex, Cursor, Copilot, Gemini CLI, Claude Code…). **Trả lời người dùng bằng tiếng Việt, ngắn gọn.**

## Dự án là gì
Viewer Three.js cho file **.vsfx (ODA Visualize)** với **parser tự viết** — KHÔNG dùng GLTFLoader hay loader có sẵn. Định dạng không có spec công khai: mọi quy tắc parse suy ra bằng
reverse-engineering và kiểm chứng bằng bảng extents trong file + ảnh/số chuẩn từ viewer gốc do người dùng gửi.

## Cấu trúc
- `packages/vsfx-viewer/` — thư viện (workspace `vsfx-viewer`):
  - `src/vsfx/` parser TS thuần: `container.ts` (giải nén) · `scan.ts` (quét byte: shell, đường, chữ, vòng tròn, ảnh) · `parseIfc.ts` (IFC) · `parseTv.ts` (Revit/OdTv) ·
    `sheetViews.ts` (viewport mặt bằng của file bản vẽ) · `meshData.ts` (triangulate, chiếu sheet, gộp lưới — chạy trong Web Worker) · `buildScene.ts` · `worker.ts`/`client.ts`.
  - `src/viewer/` khung nhìn trên React Three Fiber (engine imperative dùng chung `ViewerContext`).
- `src/` (gốc) — app demo React; `public/*.vsfx` — 4 file mẫu (revit, school, mp, dont).
- `files/` và `~/Downloads` — file người dùng gửi, không nằm trong git.

## Lệnh
```bash
npm run dev         # Vite dev server
npm run typecheck   # tsc strict, cả app lẫn packages/vsfx-viewer
npm run build
python3 -I .claude/tools/vsfx_probe.py stats|extents|strings|decompress <file.vsfx>
.claude/tools/sheet/run.sh sig|msig|render|vp2 <file>   # công cụ offline cho file bản vẽ
```

## Luật làm việc (quan trọng)
1. **Không đoán** cấu trúc khi chưa có bằng chứng; nói rõ cái gì ĐO ĐƯỢC / SUY LUẬN / HIỆU CHỈNH THEO ẢNH.
2. Số/ảnh người dùng đưa từ viewer gốc là **sự thật chuẩn**: tìm nó trong luồng giải nén (u32/f64 little-endian, chuỗi UTF-16) rồi suy ra quy luật, kiểm trên nhiều đối tượng.
3. Sửa **tổng quát** theo cấu trúc dữ liệu, không vá riêng một handle/file. Nhánh mới chỉ được đổi kết quả của file đang sửa (gate bằng cờ) — xem hồi quy bên dưới.
4. Sau mỗi thay đổi parser: `npm run typecheck`, so lại số liệu chuẩn của **cả 4 file mẫu** + md5 mesh các sheet đối chứng, và **xem bằng mắt** (số khớp có thể đánh lừa).
5. Xoá file tạm (`public/_*.vsfx`, `_*-ext.json`) và mọi debug (`grep -c __dbg packages/vsfx-viewer/src/vsfx/*.ts` phải = 0) trước khi xong.
6. Người dùng tự chỉnh hằng (vd `GLASS.opacity`) là chủ ý — không hoàn tác. macOS: dùng Edit/Python thay `sed -i`.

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

## Tài liệu chi tiết (đọc khi làm đúng mảng đó)
Nằm trong `.claude/memory/` (`.claude` được commit, trừ `.claude/tmp/` là rác của agent):
- `handoff.md` — trạng thái dự án, cách làm với người dùng, quy trình kiểm chứng, việc còn mở. **Đọc đầu tiên.**
- `vsfx-format.md` — định dạng đã giải mã (IFC, OdTv, sheet/viewport…), kể cả mục "Đã thử và SAI".
- `verification.md` — số liệu chuẩn, bảng extents, hiệu năng.
- `sheet-workflow.md` — **quy trình làm việc với file bản vẽ (sheet)**: bản ghi view, công cụ offline, mốc md5, bẫy.
- `history.md` — lịch sử và quyết định thiết kế.
- `.claude/CLAUDE.md` — bản đầy đủ của hướng dẫn này cho Claude Code.
