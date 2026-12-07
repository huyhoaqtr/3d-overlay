# Hướng dẫn dùng `vsfx-viewer` với React

Tài liệu dành cho dự án React sử dụng package `vsfx-viewer` để hiển thị file `.vsfx` (3D BIM/CAD và bản vẽ 2D).

---

## 1. Cài đặt

Chép file `.tgz` nhận được vào dự án (ví dụ thư mục `vendor/`), sau đó cài đặt kèm `three`:

```bash
npm install ./vendor/vsfx-viewer-0.1.0.tgz three@~0.186.0
```

Nếu dự án dùng TypeScript, cài thêm type của `three`:

```bash
npm install -D @types/three@~0.186.0
```

> **Yêu cầu:** `react` ≥ 18, `three` bản `0.186.x`, trình duyệt hỗ trợ WebGL2.

---

## 2. Cách hoạt động

Thư viện tách làm 2 phần để giao diện không bị đơ khi đọc file lớn:

1. **`VsfxWorkerClient`** (import từ `vsfx-viewer`): đọc file `.vsfx` và dựng lưới 3D trong Web Worker (chạy ngầm).
2. **`<Viewer />`** (import từ `vsfx-viewer/react`): hiển thị các lớp mô hình (`layers`) đã dựng xong lên màn hình.

Ngoài ra cần import CSS của khung nhìn một lần (thường ở file component hoặc `App.tsx`):

```ts
import 'vsfx-viewer/style.css';
```

---

## 3. Ví dụ cơ bản (chạy được ngay)

```tsx
import { useRef, useState } from 'react';
import { VsfxWorkerClient } from 'vsfx-viewer';
import { Viewer, type ViewerHandle, type ViewLayer } from 'vsfx-viewer/react';
import 'vsfx-viewer/style.css';

export default function VsfxViewerPage() {
  const viewerRef = useRef<ViewerHandle>(null);
  const [layers, setLayers] = useState<ViewLayer[]>([]);
  const [status, setStatus] = useState('');

  async function handleOpenFile(file: File) {
    const client = new VsfxWorkerClient();
    try {
      setStatus('Đang đọc file...');
      const summary = await client.load(file, stage => setStatus(`Đang xử lý (${stage})...`));
      const data = await client.build({ glass: true, debugColors: false });

      setLayers([
        {
          key: Date.now(),
          name: file.name,
          data,
          unitMM: summary.unitMM,
          visible: true,
        },
      ]);
      setStatus('');
    } catch (err) {
      setStatus(`Lỗi: ${(err as Error).message}`);
    } finally {
      client.terminate(); // giải phóng worker sau khi dựng xong
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <div style={{ padding: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="file"
          accept=".vsfx"
          onChange={e => e.target.files?.[0] && handleOpenFile(e.target.files[0])}
        />
        <button onClick={() => viewerRef.current?.home?.()}>Home</button>
        <button onClick={() => viewerRef.current?.fitToView?.()}>Fit</button>
        <span>{status}</span>
      </div>

      {/* Quan trọng: thẻ bọc ngoài <Viewer> phải có kích thước và position: 'relative' */}
      <div style={{ position: 'relative', flex: 1 }}>
        <Viewer
          ref={viewerRef}
          layers={layers}
          highlightKey={null}
          edges
          light
          contrast={1}
          onSelect={info => console.log('Đã chọn:', info)}
        />
      </div>
    </div>
  );
}
```

### Mở file từ URL (API / server)

Chỉ cần tải về dạng `Blob` rồi truyền vào `client.load(blob)`:

```ts
const res = await fetch('/models/sample.vsfx');
const blob = await res.blob();
const summary = await client.load(blob);
```

---

## 4. Các trường hợp hay dùng

### Mở nhiều file chồng lên nhau (Overlay) & bật/tắt từng file

Mảng `layers` nhận nhiều phần tử; các file sẽ tự quy về mét và chồng khớp cùng hệ toạ độ.

```tsx
// Thêm 1 file vào danh sách hiện có
setLayers(prev => [...prev, newLayer]);

// Ẩn hoặc hiện 1 file theo key
setLayers(prev => prev.map(l => (l.key === key ? { ...l, visible: !l.visible } : l)));
```

### Đổi chế độ hiển thị kính (`glass`) không cần đọc lại file

Nếu muốn người dùng bật/tắt kính trong suốt mà không phải tải lại file, giữ lại `client` thay vì `terminate()` ngay, rồi gọi lại `client.build({ glass: false, debugColors: false })` và cập nhật `data` cho layer đó (giữ nguyên `key`).

### Huỷ khi người dùng mở file mới liên tục

Nếu dùng chung một `client` và gọi `client.load(...)` lần nữa khi lần trước chưa xong, lần cũ sẽ tự bị huỷ và ném ra `AbortedError`. Bạn chỉ cần bỏ qua lỗi này:

```ts
import { AbortedError } from 'vsfx-viewer';

try {
  // ...
} catch (err) {
  if (err instanceof AbortedError) return; // bình thường, không cần báo lỗi
  console.error(err);
}
```

---

## 5. Props của `<Viewer>`

### Props bắt buộc

| Prop | Kiểu | Mô tả |
| --- | --- | --- |
| `layers` | `ViewLayer[]` | Danh sách mô hình cần hiển thị |
| `highlightKey` | `number \| null` | `key` của layer muốn tô sáng toàn bộ; `null` nếu không |
| `edges` | `boolean` | Hiện đường cạnh của mô hình |
| `light` | `boolean` | `true`: nền sáng trắng, `false`: nền tối |
| `contrast` | `number` | Độ tương phản hình ảnh (`1` là mặc định) |

### Props công cụ & giao diện (tuỳ chọn)

| Prop | Mặc định | Mô tả |
| --- | --- | --- |
| `navCommand` | `'orbit'` | Thao tác chuột trái: `'orbit'` \| `'pan'` \| `'zoom'` \| `'measure'` \| `'section'` \| `'explode'` \| `'view'` \| `'markup'` \| `'modify'` (chuột phải luôn pan) |
| `zoomSpeed` | `1` | Hệ số tốc độ zoom (áp dụng cho cả cuộn chuột và công cụ Zoom) |
| `firstPerson` | `false` | Bật chế độ đi bộ (góc nhìn thứ nhất, có minimap) |
| `firstPersonInvertLook` | `false` | Đảo chiều xoay góc nhìn khi kéo chuột ở chế độ First Person (`boolean \| { x?: boolean; y?: boolean }`) |
| `performance` | `DEFAULT_PERFORMANCE_OPTIONS` | Tuỳ chọn tối ưu hiệu năng cho model lớn (`PerformanceOptions`) |
| `sectionType` | `null` | Bật mặt phẳng cắt theo trục: `'x'` \| `'y'` \| `'z'` \| `null` |
| `explode` | `0` | Độ bung mô hình, từ `0` đến `1` |
| `hideCube` | `false` | Ẩn khối ViewCube ở góc (nên bật khi xem bản vẽ 2D) |
| `showFps` | `true` | Hiện đồng hồ FPS |
| `showAxes` | `true` | Hiện hệ trục toạ độ XYZ |
| `measureUnit` | `'m'` | Đơn vị khi đo: `'m'` \| `'cm'` \| `'mm'` \| `'ft'` \| `'in'` |
| `measurePrecision` | `'Auto'` | Số chữ số thập phân khi đo: `'Auto'` \| `0` \| `1` \| `2` \| `3` \| `4` |
| `selectionStyle` | cam `#ff9800` | Đổi màu highlight khi chọn: `{ fillColor?, fillOpacity?, edgeColor? }` |
| `cubePosition` / `fpsPosition` / `axesPosition` | — | Dời vị trí lớp phủ: `{ corner?: 'top-left' \| 'top-right' \| 'bottom-left' \| 'bottom-right', x?: number, y?: number }` |

### Sự kiện (Callbacks)

| Prop | Khi nào chạy |
| --- | --- |
| `onSelect(info)` | Người dùng click chọn hoặc bỏ chọn đối tượng (`info` là `SelectionInfo \| null`) |
| `onHiddenChange(hasHidden)` | Trạng thái có đối tượng đang bị ẩn thay đổi (dùng để bật/tắt nút "Hiện tất cả") |
| `onMeasureStateChange(state)` | Số đo thay đổi (thêm điểm, hoàn thành đo, xoá đo) |
| `onLayerSize(key, [x, y, z])` | Trả về kích thước (mét) của layer vừa nạp |

---

## 6. Điều khiển qua `ref`

Gắn `const viewerRef = useRef<ViewerHandle>(null)` vào `<Viewer ref={viewerRef} ... />` để gọi các lệnh từ nút bấm bên ngoài:

```ts
// Góc nhìn & Camera
viewerRef.current?.home?.();
viewerRef.current?.fitToView?.();
viewerRef.current?.zoomToSelection?.();
viewerRef.current?.setOrientation?.('top'); // 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso'
viewerRef.current?.setZoomSpeed?.(1.5);
viewerRef.current?.setFirstPersonInvertLook?.({ x: true, y: false });
viewerRef.current?.setPerformanceOptions?.({ dynamicResolution: true, hideEdgesOnInteract: true });

// Chọn, ẩn, cô lập, tô màu đối tượng
viewerRef.current?.hideSelected();
viewerRef.current?.isolateSelected();
viewerRef.current?.showAll();
viewerRef.current?.clearSelection();
viewerRef.current?.fillSelected?.(0x00b0f0);
viewerRef.current?.clearAllColors?.();

// Đo đạc
viewerRef.current?.finishMeasure?.();
viewerRef.current?.clearAllMeasures?.();

// Lưu & khôi phục góc nhìn (Viewpoint)
const vp = viewerRef.current?.captureViewpoint?.('Góc nhìn 1');
if (vp) viewerRef.current?.applyViewpoint?.(vp);

// Xoá nhanh mọi công cụ đang bật (số đo, mặt cắt, lựa chọn) khi đổi model
viewerRef.current?.resetTools?.();
```

---

## 7. Lưu ý khi tích hợp

### Bản vẽ 2D (Sheet / Plan)

File `.vsfx` có thể là bản vẽ 2D. Bạn có thể nhận biết qua `data.sheet || data.plan` để tự động ẩn ViewCube và chuyển chuột về kéo thả (`pan`):

```tsx
const is2D = layers.length > 0 && layers.every(l => l.data.sheet || l.data.plan);

<Viewer
  ...
  hideCube={is2D}
  navCommand={is2D ? 'pan' : navCommand}
  sectionType={is2D ? null : sectionType}
  firstPerson={is2D ? false : firstPerson}
/>
```

### Next.js / SSR

`<Viewer>` dùng WebGL và Web Worker nên chỉ chạy ở phía trình duyệt. Với Next.js, hãy nạp dynamic với `ssr: false`:

```tsx
'use client';
import dynamic from 'next/dynamic';

const VsfxViewerPage = dynamic(() => import('./VsfxViewerPage'), { ssr: false });
```

### Hiệu năng & Bảo mật (COOP/COEP, CSP)

- **File dung lượng lớn:** Thư viện sẽ chạy nhanh hơn (phân tích song song nhiều worker) nếu server trả về 2 header sau:
  ```
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  ```
  *(Không có 2 header này thư viện vẫn chạy bình thường, chỉ chậm hơn với file rất nặng.)*
- **CSP (Content Security Policy):** Nếu dự án có bật CSP, cần cho phép `worker-src blob:` để Web Worker hoạt động.

