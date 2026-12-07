# vsfx-viewer

Khung nhìn [three.js](https://threejs.org) cho file **ODA Visualize (`.vsfx`)**: parser tự viết chạy trong Web Worker, không cần loader của ODA.

- Orbit / pan / zoom, ViewCube kèm mũi tên sang mặt kề và nút xoay 90° (vẽ bằng WebGL, cùng lớp với cube), Home / Fit view / Zoom to selection, 1st Person (đi bộ, minimap)
- Hệ trục XYZ và đồng hồ FPS vẽ bằng WebGL (ẩn / hiện được)
- Mặt phẳng cắt X / Y / Z có tay nắm kéo + nắp mặt cắt, bung mô hình (explode)
- Đo khoảng cách có bắt điểm, chọn / ẩn / cô lập / tô màu đối tượng, viewpoint (chụp / áp lại góc nhìn)
- Nhiều file chồng nhau (overlay) trong cùng hệ toạ độ, bản vẽ 2D (sheet / plan)
- Dùng thuần JavaScript (`createViewer`) hoặc qua component React (`vsfx-viewer/react`)

## Cài đặt

Package dùng nội bộ, **không publish lên npm** (`"private": true` chặn `npm publish`). Bản phát hành là file `.tgz`:

```bash
# trong repo này: build + đóng gói -> release/vsfx-viewer-<version>.tgz
npm run pack:package
```

Ở dự án cần dùng, chép file `.tgz` vào (vd. thư mục `vendor/`, commit kèm dự án) hoặc để ở ổ mạng dùng chung, rồi cài:

```bash
npm install ./vendor/vsfx-viewer-0.1.0.tgz three@~0.186.0
npm install -D @types/three@~0.186.0   # dự án TypeScript
# dùng component React thì cần thêm react >= 18
```

`package.json` sẽ ghi `"vsfx-viewer": "file:vendor/vsfx-viewer-0.1.0.tgz"`. Lên bản mới: tăng `version` trong
`packages/vsfx-viewer/package.json`, đóng gói lại, thay file `.tgz` và cài lại.

`three` là peerDependency (package không gộp three để app không có hai bản three).

## Dùng thuần JavaScript

```ts
import { createViewer } from 'vsfx-viewer';
import 'vsfx-viewer/style.css';

// container cần có kích thước và position khác static (khung nhìn phủ kín nó)
const viewer = createViewer(document.getElementById('viewer')!, {
  background: '#ffffff',
  onSelect: info => console.log('chọn', info),
});

input.onchange = async () => {
  const { summary } = await viewer.open(input.files![0], {
    onProgress: stage => console.log(stage),   // 'decompress' | 'parse' | 'mesh'
  });
  console.log(summary);
};

viewer.home();
viewer.setOrientation('top');
viewer.setSectionType('x');        // null = tắt
viewer.setNavCommand('measure');   // 'orbit' | 'pan' | 'zoom' | 'measure' | ...
viewer.setViewCubeTheme('dark');   // màu nút quanh ViewCube theo nền; setViewCubeControls(false) để tắt
viewer.setShowFps(false);          // ẩn đồng hồ FPS;
viewer.setShowAxes(false);         // ẩn hệ trục XYZ (tuỳ chọn showFps / showAxes khi tạo)
viewer.setCubePosition({ corner: 'top-left', x: 20, y: 80 });   // dời ViewCube; xem "Vị trí lớp phủ" bên dưới
const vp = viewer.captureViewpoint();

viewer.dispose();                  // giải phóng WebGL + gỡ DOM
```

### Điều hướng, tốc độ zoom & First Person

- **Chuột phải**: luôn pan ở mọi chế độ (`orbit`, `zoom`, `pan`, bản vẽ 2D/sheet).
- **`zoomSpeed`** (mặc định `1`): hệ số tốc độ zoom cho cả cuộn chuột lẫn công cụ Zoom. Truyền khi tạo `createViewer(el, { zoomSpeed })`, qua prop React `zoomSpeed`, hoặc đổi lúc chạy bằng `viewer.setZoomSpeed(speed)`.
- **`firstPersonInvertLook`** (mặc định `false`): đảo chiều xoay góc nhìn khi kéo chuột ở chế độ First Person (`boolean | { x?: boolean; y?: boolean }`). Truyền qua `ViewerOptions`, prop React `firstPersonInvertLook`, hoặc `viewer.setFirstPersonInvertLook(invert)`.

```ts
viewer.setZoomSpeed(1.5);
viewer.setFirstPersonInvertLook(true);             // đảo cả ngang và dọc
viewer.setFirstPersonInvertLook({ x: true });      // chỉ đảo ngang
```

### Tối ưu hiệu năng cho model lớn (`PerformanceOptions`)

Truyền qua prop React `performance` hoặc đổi lúc chạy bằng `viewer.setPerformanceOptions(opts)` (giá trị mặc định nằm trong `DEFAULT_PERFORMANCE_OPTIONS`):

- `dynamicResolution` / `interactingPixelRatio` (`false` / `1`): hạ tạm DPR khi đang xoay/pan.
- `smallFeatureCulling` / `smallFeatureMinPx` (`false` / `3`): ẩn tạm cụm nhỏ hơn ngưỡng px khi điều hướng.
- `hideEdgesOnInteract` (`false`): ẩn tạm nét cạnh khi xoay/pan để giảm ~50% draw call.
- `progressiveRendering` / `frameBudgetMs` (`true` / `16`): tự điều chỉnh chi tiết theo ngân sách ms/frame và hiện dần lại khi dừng.
- `frontToBackSort` (`false`): sắp xếp vẽ vật liệu đục từ gần tới xa (Early-Z).
- `instancedLod` / `instancedLodPx` (`false` / `24`): thay `InstancedMesh` ở xa bằng hộp bao 12 tam giác.
- `occlusionCulling` (`false`): WebGL2 Hardware Occlusion Culling (ẩn batch bị che khuất hoàn toàn sau vật đục).

### Màu highlight đối tượng đang chọn

Tuỳ chọn khi tạo / prop React `selectionStyle`, đổi lúc chạy bằng `setSelectionStyle(style)`; áp cho mọi file đang mở và file nạp sau:

```ts
interface SelectionStyle {
  fillColor?: THREE.ColorRepresentation;   // màu phủ mặt, mặc định '#ff9800'
  fillOpacity?: number;                    // 0..1, mặc định 0.35; 0 = chỉ còn viền
  edgeColor?: THREE.ColorRepresentation;   // màu viền bao + cạnh, mặc định '#ff9800'
}

viewer.setSelectionStyle({ fillColor: '#00b0f0', fillOpacity: 0.25, edgeColor: '#0062e3' });
viewer.setSelectionStyle(undefined);       // về mặc định
```

Màu nhận mọi dạng của three.js: `'#00b0f0'`, `'skyblue'`, `0x00b0f0`. Màu tô bằng `fillSelected(color)` là việc khác (tô cố định
cho đối tượng), không đổi theo `selectionStyle`.

### Vị trí lớp phủ (ViewCube, FPS, hệ trục XYZ)

Ba lớp phủ vẽ bằng WebGL và bám vào một góc khung nhìn. Vị trí là `OverlayPosition`:

```ts
interface OverlayPosition {
  corner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  x?: number;   // px tới cạnh trái (góc *-left) hoặc cạnh phải (góc *-right)
  y?: number;   // px tới cạnh trên (góc top-*) hoặc cạnh dưới (góc bottom-*)
}
```

Trường nào bỏ trống thì lấy mặc định; truyền `undefined` / `null` để về hẳn mặc định.

| Lớp phủ | Tuỳ chọn khi tạo / prop React | Hàm đổi lúc chạy | Mặc định | Cỡ ô |
| --- | --- | --- | --- | --- |
| ViewCube | `cubePosition` | `setCubePosition` | `{ corner: 'top-right', x: 12, y: 12 }` | 130 px (+6 px nút quanh cube) |
| Đồng hồ FPS | `fpsPosition` | `setFpsPosition` | `{ corner: 'bottom-right', x: 28, y: 60 }` (x = 18 khi khung ≤ 768 px) | 72 × 40 px |
| Hệ trục XYZ | `axesPosition` | `setAxesPosition` | `{ corner: 'bottom-left', x: 16, y: 10 }` | 156 px |

```ts
createViewer(el, { fpsPosition: { corner: 'top-left', x: 12, y: 12 } });
viewer.setAxesPosition({ y: 80 });        // vẫn góc dưới-trái, chỉ nhích lên trên thanh công cụ
viewer.setCubePosition(undefined);        // về mặc định
```

Với `<Viewer>` React, prop được so theo giá trị (`corner`, `x`, `y`) nên viết object trực tiếp trong JSX cũng không gây cập nhật thừa:
`<Viewer cubePosition={{ corner: 'top-left', x: 16, y: 16 }} … />`.

`viewer.open(file, { append: true })` chồng thêm file lên các file đang mở. Muốn tự quản việc tải (nhiều layer, huỷ, dựng lại lưới khi
đổi tuỳ chọn) thì dùng `VsfxWorkerClient` rồi gọi `viewer.setLayers([...])`:

```ts
import { VsfxWorkerClient } from 'vsfx-viewer';

const client = new VsfxWorkerClient();
const summary = await client.load(arrayBufferOrBlob);
const data = await client.build({ glass: true, debugColors: false });
viewer.setLayers([{ key: 1, name: 'model', data, unitMM: summary.unitMM, visible: true }]);
client.terminate();
```

## Dùng với React

Xem hướng dẫn đầy đủ (cài đặt, đọc file bằng `VsfxWorkerClient`, hook quản lý nhiều layer, props, lệnh qua `ref`, 2D sheet, Next.js, xử lý lỗi) tại [docs/react.md](./docs/react.md).

```tsx
import { useRef } from 'react';
import { Viewer, type ViewerHandle, type ViewLayer } from 'vsfx-viewer/react';
import 'vsfx-viewer/style.css';

export function ModelView({ layers }: { layers: ViewLayer[] }) {
  const ref = useRef<ViewerHandle>(null);
  return (
    <div style={{ position: 'relative', height: 600 }}>
      <Viewer
        ref={ref}
        layers={layers}
        highlightKey={null}
        edges
        light
        contrast={1}
        sectionType={null}
        onSelect={info => console.log(info)}
      />
      <button onClick={() => ref.current?.home?.()}>Home</button>
    </div>
  );
}
```

`createViewerCommands(ref)` gom các lệnh của ref thành một đối tượng hàm (`commands.home()`, `commands.rollView('cw')`…).

## Lưu ý khi triển khai

- **File lớn chạy song song nhiều worker** khi trang được *cross-origin isolated* (có `SharedArrayBuffer`). Trang cần gửi header:
  ```
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  ```
  Không có header thì vẫn chạy, chỉ phân tích tuần tự.
- Worker được nhúng sẵn trong bundle (Blob URL), không cần cấu hình worker ở bundler. Nếu trang có CSP thì cần cho phép
  `worker-src blob:`.
- Package là ES module, nhắm trình duyệt hỗ trợ WebGL2 và `DecompressionStream`.

## API

| Export | Mô tả |
| --- | --- |
| `createViewer(container, options?)` | tạo khung nhìn → `VsfxViewer` |
| `VsfxViewer` | lệnh (`home`, `fitToView`, `zoomToSelection`, `setOrientation`, `stepView`, `rollView`, `hideSelected`, `isolateSelected`, `showAll`, `selectEntity`, `applyViewpoint`, `captureViewpoint`, `getCameraSnapshot`, `fillSelected`, `finishMeasure`, `clearAllMeasures`, `resetTools`…), `open`, `setLayers`, các `set…` tuỳ chọn, `setCallbacks`, `dispose` |
| `VsfxWorkerClient` | đọc (`load`) + dựng lưới (`build`) file .vsfx trong worker |
| `createViewerCommands(ref)` | lệnh gắn với ref `{ current: ViewerHandle \| null }` |
| `unitLabel`, `AbortedError` | tiện ích |
| `vsfx-viewer/react` → `Viewer` | component React (props `ViewerProps`, ref `ViewerHandle`) |
| `vsfx-viewer/style.css` | CSS của khung nhìn |

Kiểu dữ liệu (`MeshData`, `ModelSummary`, `SelectionInfo`, `Viewpoint`, `CameraSnapshot`, `MeasureState`…) được export kèm.

## Phát triển

Mã nguồn ở `packages/vsfx-viewer/src` trong repo demo; app demo dùng thẳng mã nguồn (điều kiện export `vsfx-source`).

```bash
npm run build:package     # dist/ (JS + .d.ts + style.css)
npm run pack:package      # build + đóng gói -> release/vsfx-viewer-<version>.tgz
npm run pack:package:dry  # chỉ xem danh sách file sẽ vào gói
```

Giấy phép: UNLICENSED.
