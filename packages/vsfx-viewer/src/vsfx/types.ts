import type { Matrix4 } from 'three';

export type Vec3 = [number, number, number];

/** Một lưới (shell) đọc từ luồng nhị phân. Toạ độ ở hệ local của entity/instance chứa nó. */
export interface Shell {
  /** offset (trong luồng đã giải nén) của mảng đỉnh */
  off: number;
  /** offset ngay sau face list */
  end: number;
  /** cnt × (x, y, z) */
  verts: Float64Array | Float32Array;
  /** face list chuẩn hoá: (n, i0..in-1)...; n âm = lỗ của face trước */
  faces: Int32Array | Int16Array;
  /** màu TÔ của shell phẳng (phòng Revit, ô Room Legend) ở file bản vẽ: khối đuôi `04 11 … 59 40 00×4 [B G R] C2 FF` sau face list, hoặc đa giác kind 0x13 (scanFills) */
  fill?: number;
  /** màu theo từng face (0xRRGGBB), nếu file có */
  faceColors: Int32Array | null;
  /** màu ghi ngay trong header shell (biến thể header có thuộc tính, vd school.vsfx) */
  color?: number;
  /** handle vật liệu ghi ngay trong header shell (cùng biến thể trên) */
  mat?: number;
  /** thực thể chữ (file bản vẽ): vị trí gốc chữ (verts = [x, y, 0] trong hệ local), chiều cao và nội dung; không có mặt/cạnh */
  text?: { h: number; s: string; /** góc quay trong mặt phẳng chữ (rad) */ rot: number; /** chữ toạ độ MÔ HÌNH tuyệt đối (x = X, y = Z, cao tính theo đơn vị mô hình): nhãn level thứ cấp của view */ abs?: boolean; /** chữ 3D: verts = (x, y, z) toạ độ mô hình, hướng về camera (nhãn giờ đường mặt trời) */ p3?: boolean; /** chữ 3D không có độ sâu (M601): chỉ có nghĩa trong view 3D (cam) */ cam3?: boolean; center?: boolean; maxWidth?: number };
  /** vòng tròn (kiểu 00) đã đổi thành đường gấp khúc kín: tâm local + bán kính */
  circle?: { c: Vec3; r: number };
  /** ma trận RIÊNG của dòng chữ (khi ma trận instance sai, vd số lưới 1 ở view South bị rơi về gốc toạ độ) */
  textM?: Matrix4;
  /** nét gạch của vùng tô (hatch) do addHatches sinh ra: độ cao Z (local) của mặt tô mà nó thuộc về */
  hatchZ?: number;
  /** hình học chỉ nhận ở file có viewport mặt bằng đọc từ bản ghi (cung trơn u32 đầu = 1, bong bóng lưới kiểu attr2); parseTv lọc bỏ ở file khác để không đổi sheet cũ */
  recOnly?: boolean;
  /** true = đường gấp khúc (hình học kiểu 05: ống/đường Revit), không có face; verts là các điểm nối tiếp */
  line?: boolean;
  /** ảnh bitmap nhúng trong file bản vẽ (logo khung tên): verts = 4 góc (dưới-trái, dưới-phải, trên-phải, trên-trái) trong hệ local của instance */
  image?: { w: number; h: number; /** false = file không lưu ma trận đặt ảnh: verts là hình vuông đơn vị tạm, parseTv sẽ đặt theo khung tên */ placed: boolean; /** byte mỗi hàng (căn 4) */ stride: number; /** điểm ảnh BGR, hàng ĐẦU TIÊN là hàng DƯỚI CÙNG */ bgr: Uint8Array };
  /** cache tam giác (chỉ số đỉnh), tạo khi dựng scene */
  tri?: Int32Array | Uint16Array;
  /** chỉ số face của từng tam giác (song song với tri / 3) */
  triFace?: Int32Array | Uint16Array;
  /** cờ hiển thị từng nửa cạnh (3 byte / tam giác: 1 = hiện, 0 = ẩn) từ khối `02 00 01 <3*nTri>` của shell trên sheet 2D */
  edgeVis?: Uint8Array;
}

/** Một nhóm shell dùng chung một màu (0 = không có màu). */
export interface Part {
  color: number;
  /** độ đục của vật liệu (0..1) nếu file lưu và < 1 (kính); bỏ trống = đặc */
  opacity?: number;
  /** đường ByLayer (file không có màu riêng) lấy tạm màu đối tượng đang dính từ bản ghi trước — trên giấy là màu rò, vẽ đen */
  byLayer?: boolean;
  shells: Shell[];
}

/** Tham số INSERT kiểu AutoCAD: world = OCS(N) · (P + Rz(ang) · S · v). */
export interface InsertParams {
  P: Vec3;
  S: Vec3;
  ang: number;
  N: Vec3;
  /** handle của định nghĩa hình học (dùng chung giữa các INSERT) */
  h: number;
}

export interface Instance {
  parts: Part[];
  /** ma trận local -> world */
  M: Matrix4;
  name: string;
  /** các instance cùng group là một đối tượng khi chọn / ẩn (vd ghế = mặt ghế + chân khác màu); mặc định mỗi instance một nhóm */
  group?: number;
  /** ID hiển thị của đối tượng chứa instance — giá trị lấy từ file:
   *  IFC: handle của node IFC đứng NGAY SAU dữ liệu entity (u32 ở +22 của node; vd cây trong dont.vsfx = 18258), in thập phân;
   *  OdTv: Element ID của Revit (bản ghi phần tử chứa đối tượng; vd mái revit.vsfx = 243274), in thập phân;
   *  không có phần tử thì handle CSDL (hex). */
  handle?: string;
  /** handle bản ghi trong cơ sở dữ liệu .vsfx (IFC: khoá bảng extents; OdTv: bản ghi mang ma trận / cấp cao) — gỡ lỗi */
  dbHandle?: number;
  insert?: InsertParams;
  /** thuộc trang giấy (paper space) của file bản vẽ: toạ độ giấy, không phải mô hình 3D */
  paper?: boolean;
  /** nhãn view trên giấy ("South", "Longitudinal Section", gạch chân, số trong vòng): ảnh gốc vẽ màu xanh lá */
  viewLabel?: boolean;
  /** thành phần chú thích / trắc đạc (lưới trục, cao độ, bong bóng, khung tên...): không chọn được khi click */
  annotation?: boolean;
  /** phần dịch chuyển cỡ giấy (ft giấy) từ holder con bên trong holder mô hình — annMatrix không nhân tỉ lệ viewport */
  paperT?: Vec3;
  /** chú thích riêng của một view (dải nét/chữ của view dùng chung bản sao mô hình): cắt theo `SheetView.annCrop` */
  viewAnn?: boolean;
}

/** Một viewport của file bản vẽ: nội dung = bản sao mô hình của view (instance [from, to]) chiếu trực giao (nhìn theo +Y từ phía nam,
 *  X sang phải, Z lên) lên giấy theo giấy = (a + s·X, b + s·Z), chỉ lấy lát mỏng y ∈ [y0 − ε, y0 + depth], cắt theo khung `crop` (toạ độ giấy).
 *  HỆ SỐ a, b, crop, depth HIỆU CHỈNH THEO ẢNH GỐC của sheet3.vsfx (file chưa có bản ghi viewport) — xem markViews trong parseTv.ts. */
export interface SheetView {
  from: number;
  to: number;
  /** mặt phẳng view: Y = y0 (mặt đứng) hoặc, khi `plan`, độ cao cắt Z = y0 (mặt bằng: chiếu X,Y lên giấy) */
  y0: number;
  plan?: boolean;
  /** mặt bằng trần (D.z < 0, nhìn từ dưới lên trên): độ sâu đảo dấu, giữ phần nằm TRÊN y0 */
  rcp?: boolean;
  /** mặt phẳng (Z, ft) của sàn được rải chấm hatch trong mặt bằng */
  hatchZ?: number;
  /** mặt phẳng (Z, ft) của khoảng thông tầng: tô sọc đen dọc */
  stripeZ?: number;
  a: number;
  b: number;
  /** mặt bằng xoay (ĐO ĐƯỢC: f64 ở o+64 của bản ghi view, rad): giấy = (a,b) + s·R(a)·(x,y); c = cos, s = sin */
  rot?: { a: number; c: number; s: number };
  s: number;
  depth: number;
  /** 'inside' = shell phải nằm HẲN trong lát; 'touch' = chỉ cần có đỉnh trong lát; 'cut' = shell CẮT QUA mặt phẳng view (kính/tường bị mặt cắt đi qua) */
  slab: 'inside' | 'touch' | 'cut' | 'all';
  /** mặt đứng đọc từ bản ghi: +1 nhìn theo +Y (X sang phải, mặc định), −1 nhìn theo −Y (X lật gương) */
  dir?: number;
  /** mặt đứng đọc từ bản ghi: camera nhìn dọc trục nào ('y' mặc định = bắc/nam, 'x' = đông/tây; khi 'x' giấy-x = Y, độ sâu = X) */
  axis?: 'x' | 'y';
  /** view 3D tổng quát (axonometric/isometric) đọc từ bản ghi: hệ trục trực chuẩn (u, v, d) và tâm camera p */
  cam?: { u: Vec3; v: Vec3; d: Vec3; p: Vec3 };
  crop: [number, number, number, number];
  /** mặt đứng nhiều view dùng chung một bản sao mô hình: bỏ hình học nằm SAU mặt phẳng camera (nội thất: tường phòng bên cạnh) */
  /** view mặt cắt không dùng chung bản sao (nhãn view có "Section"/"Detail"/断面/詳細): hình học trước mặt phẳng camera bị cắt bỏ như nearClip+secPlane, nhưng KHÔNG đổi cách xử lý chú thích */
  cutGeo?: boolean;
  nearClip?: boolean;
  /** cắt từng tam giác theo mặt phẳng camera (mặt cắt thật): chỉ giữ phần phía sau mặt phẳng nhìn từ camera */
  secPlane?: boolean;
  /** khung giấy của cả cửa sổ view: chú thích RIÊNG của view (`Instance.viewAnn`) nằm ngoài khung cắt mô hình vẫn hiện */
  /** độ sâu (Y hoặc X theo `axis`) của mặt phẳng chú thích riêng của view */
  annPlane?: number;
  annCrop?: [number, number, number, number];
  /** hộp cắt 3D của view 3D (section box): [x0, y0, z0, x1, y1, z1] toạ độ mô hình; hình học ngoài hộp bị cắt bỏ */
  clipBox?: [number, number, number, number, number, number];
  /** view mặt bằng đọc từ bản ghi viewport của file (sheetViews.ts), không phải hiệu chỉnh theo ảnh */
  fromRecords?: boolean;
}

export type VsfxFormat = 'IFC' | 'OdTv (Revit)' | 'OdTv (Navisworks)';

export interface VsfxModel {
  format: VsfxFormat;
  shells: Shell[];
  instances: Instance[];
  /** số node (IFC) hoặc bản ghi (OdTv) */
  records: number;
  transforms: number;
  /** số định nghĩa block INSERT */
  inserts: number;
  /** số shell không được tham chiếu (bị ẩn) */
  skipped: number;
  /** số mm của 1 đơn vị file */
  unitMM: number;
  /** file bản vẽ (Revit sheet): chỉ vẽ phần trang giấy (instance `paper`), bỏ mô hình 3D */
  sheet?: boolean;
  /** file bản vẽ nhưng KHÔNG tìm được khung giấy (school_sheet_1.vsfx: chỉ có chữ khung tên, không có đường khung): vẫn mở như bản vẽ 2D — nhìn thẳng từ trên xuống, không xoay — và hiện cả mô hình như mặt bằng */
  plan?: boolean;
  /** mặt bằng trần (D.z < 0, nhìn từ dưới lên trên): độ sâu đảo dấu, giữ phần nằm TRÊN y0 */
  rcp?: boolean;
  /** các viewport của file bản vẽ (chỉ khi `sheet`) */
  views?: SheetView[];
  /** handle vật liệu -> màu diffuse (chỉ file OdTv) */
  materials?: Map<number, number>;
}

/** Tóm tắt model gửi từ worker về main thread (model đầy đủ ở lại trong worker). */
export interface ModelSummary {
  format: VsfxFormat;
  shellCount: number;
  /** số shell được vẽ (shell của định nghĩa INSERT được tính theo số lần dùng) */
  meshCount: number;
  /** số dòng chữ đọc được (file bản vẽ) */
  textCount: number;
  /** số đường gấp khúc (kiểu 05) vẽ được; 0 nếu file không có */
  lineCount: number;
  instanceCount: number;
  records: number;
  transforms: number;
  inserts: number;
  skipped: number;
  unitMM: number;
}

export type ChunkKind = 'opaque' | 'glass' | 'faceCol' | 'wire';

/** Một khối lưới đã gộp, sẵn sàng tạo BufferGeometry (toạ độ world, Z lên). */
export interface MeshChunk {
  kind: ChunkKind;
  /** màu vật liệu 0xRRGGBB (không dùng với faceCol) */
  color: number;
  /** độ đục lấy từ vật liệu trong file (chỉ kính; 0 = trong suốt 100%); −1 = không có, dùng GLASS.opacity */
  opacity: number;
  positions: Float32Array;
  /** pháp tuyến theo đỉnh — CHỈ có cho kính; rỗng với chunk đặc (vật liệu flatShading tính pháp tuyến từ đạo hàm) */
  normals: Float32Array;
  /** màu theo đỉnh (linear; Float32Array, Uint16Array hoặc Uint8Array chuẩn hoá) cho faceCol / wire gộp */
  colors: Float32Array | Uint16Array | Uint8Array | null;
  /** index buffer cho mặt (chế độ indexed trên thiết bị ít RAM để giảm mạnh số đỉnh trùng lặp) */
  indices?: Uint32Array | Uint16Array;
  /** cặp [iStart, iCount] theo từng mục trong `ranges` khi có `indices` */
  triRanges?: Uint32Array;
  /** đoạn thẳng cạnh (EdgesGeometry, ngưỡng 25°) */
  edges: Float32Array;
  /** ô không gian (spatial grid cell) để Three.js Frustum Culling hoạt động hiệu quả khi zoom/pan */
  cell?: string;
  /** chunk "chi tiết" (vật nhỏ / mảnh: ống, phụ kiện, sprinkler…) của model rất lớn: tạm ẩn khi đang xoay/pan/zoom (xem BuildOptions.detailSize) */
  detail?: boolean;
  /** Nén (chỉ khi BuildOptions.quantEdges, không áp cho 'wire'): toạ độ lưu Int16 chuẩn hoá [-1,1] quanh tâm/nửa-kích-thước `box` = [cx,cy,cz,hx,hy,hz] của bbox đỉnh chunk
   *  (cạnh và mặt dùng CHUNG lưới lượng tử nên khớp nhau). `edgesQ` thay `edges` (rỗng); `positionsQ` thay `positions` (rỗng) — trừ kính (pháp tuyến + trong suốt: giữ Float32). Nửa RAM (CPU + GPU) */
  box?: number[];
  edgesQ?: Int16Array;
  positionsQ?: Int16Array;
  /** các đoạn thuộc từng entity, bước 5: [entityId, vStart, vCount, eStart, eCount] (tính theo đỉnh;
   *  vStart/vCount cho tam giác, eStart/eCount cho cạnh). Sắp tăng dần theo vStart. */
  ranges: Uint32Array;
}

export const RANGE_STRIDE = 5;

/** Một dòng chữ đã quy về toạ độ world của file (chưa nhân tỉ lệ đơn vị): gốc, hai trục đơn vị của mặt chữ, chiều cao. */
export interface TextItem {
  entity: number;
  color: number;
  text: string;
  origin: Vec3;
  /** hướng chữ chạy (đơn vị) */
  ax: Vec3;
  /** hướng "lên" của chữ (đơn vị) */
  ay: Vec3;
  /** chiều cao chữ theo đơn vị file */
  height: number;
  /** bề rộng tối đa (đơn vị file): đoạn chữ kế tiếp cùng dòng bắt đầu ở đây — chữ vẽ ra rộng hơn thì ép ngang cho vừa */
  maxWidth?: number;
  /** canh giữa theo X tại origin */
  center?: boolean;
}

/** Ảnh bitmap của file bản vẽ đã quy về toạ độ world của file: gốc (góc dưới-trái) + hai vector bao trọn chiều rộng / chiều cao ảnh. */
export interface ImageItem {
  entity: number;
  w: number;
  h: number;
  stride: number;
  /** BGR, hàng đầu tiên = hàng dưới cùng */
  bgr: Uint8Array;
  origin: Vec3;
  /** vector chiều rộng ảnh (không chuẩn hoá) */
  ax: Vec3;
  /** vector chiều cao ảnh (không chuẩn hoá) */
  ay: Vec3;
}

export interface MeshData {
  /** mỗi chunk = một vật liệu (loại + màu), gộp mọi entity */
  chunks: MeshChunk[];
  /** tên đối tượng theo id (id = nhóm instance; xem Instance.group) */
  entities: string[];
  /** ID hiển thị của từng đối tượng (xem Instance.handle); '#n' nếu không có */
  handles: string[];
  /** chữ (file bản vẽ); rỗng nếu file không có */
  texts: TextItem[];
  /** ảnh bitmap (logo trong khung tên của bản vẽ); rỗng nếu không có */
  images: ImageItem[];
  /** true = file bản vẽ: chỉ có phần trang giấy (nhìn thẳng từ trên xuống) */
  sheet: boolean;
  /** sheet 2D phẳng không có viewport mặt bằng/mặt đứng/3D (vd S600, M100, A025) */
  flat2d?: boolean;
  /** bản vẽ 2D không khung (xem VsfxModel.plan) */
  plan: boolean;
  /** toạ độ gốc RTC (Relative to Center) nếu model có toạ độ lớn (> 1 000 000 mm) */
  origin?: Vec3;
  /** danh sách id các entity chú thích / không chọn được khi click */
  unselectable?: number[];
  /** hình học LẶP LẠI (instancing): mỗi mẫu dựng một lần trong hệ local, vẽ bằng InstancedMesh theo ma trận từng instance */
  protos?: ProtoChunk[];
}

/** Một nhóm instance của mẫu lặp (cùng ô không gian 32 m + cờ chi tiết) = một InstancedMesh mỗi part. */
export interface ProtoGroup {
  cell: string;
  detail?: boolean;
  /** 16 số (Matrix4.elements, cột trước) mỗi instance: local mẫu -> toạ độ chunk (đã trừ origin RTC) */
  matrices: Float32Array;
  /** id đối tượng của từng instance */
  entityIds: Uint32Array;
}

/** Mẫu hình học lặp lại (≥ INSTANCE_MIN instance giống hệt nhau trong hệ local). `parts`: các chunk hệ local của mẫu (không nén, ranges = một đoạn entity 0). */
export interface ProtoChunk {
  parts: MeshChunk[];
  groups: ProtoGroup[];
}

/** noEdges: không dựng cạnh của mặt (chỉ worker đặt, khi thiết bị ít RAM mở model quá lớn — cạnh chiếm ~90 MB × 2 (CPU + GPU) với file_14) */
export type BuildOptions = Pick<ViewOptions, 'glass' | 'debugColors'> & {
  noEdges?: boolean;
  quantEdges?: boolean;
  /** dùng index buffer cho mặt đặc (giảm ~4–6× số đỉnh CPU/GPU trên model lớn) */
  indexed?: boolean;
  /** toạ độ gốc dời RTC (Relative to Center) dùng chung cho mọi lát khi dựng song song */
  origin?: Vec3;
  /** model rất lớn: chỉ dựng cạnh cho shell có ≤ số tam giác này (lưới cong chia dày — ống, cột có góc lượn — không vẽ cạnh: vừa là nét nhiễu vừa tốn
   *  hàng phút CPU); cạnh tính riêng từng shell */
  edgeMaxTris?: number;
  /** model rất lớn: instance có cạnh lớn nhất của bbox ≤ detailSize, hoặc tiết diện (cạnh lớn thứ hai) ≤ detailSize / 8 (đơn vị file) vào chunk `detail` */
  detailSize?: number;
  /** ngưỡng lọc cạnh siêu nhỏ (bình phương, đơn vị file) tính trên CẢ model — các lát / mẫu lặp dùng chung để giống dựng tuần tự */
  minEdgeLenSq?: number;
  /** không chia ô không gian (dựng mẫu lặp trong hệ local) */
  noCells?: boolean;
  /** không tách hình học lặp lại thành mẫu instancing */
  noInstancing?: boolean;
};

/** `download` do UI phát ra (tải file từ server); 3 stage còn lại do worker phát ra */
export type LoadStage = 'download' | 'decompress' | 'parse' | 'mesh';

export interface ViewOptions {
  edges: boolean;
  light: boolean;
  glass: boolean;
  debugColors: boolean;
  /** độ tương phản hình (1 = mặc định) */
  contrast: number;
}

export interface SceneInfo {
  /** kích thước bbox (dài, rộng, cao) theo đơn vị file */
  size: Vec3;
}
