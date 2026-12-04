import type { LoadStage } from 'vsfx-viewer';
import type { LayerView } from '../panels/OverlayPanel';
import { Cube3DIcon, SheetIcon } from '../ui/Icons';

const ALL_STAGES: { id: LoadStage; label: string; hint: string }[] = [
  { id: 'download', label: 'Đang tải file từ server', hint: 'Tải dữ liệu mô hình về máy' },
  { id: 'decompress', label: 'Đang giải nén dữ liệu', hint: 'Giải nén file .vsfx' },
  { id: 'parse', label: 'Đang đọc cấu trúc mô hình', hint: 'Đọc đối tượng, vật liệu và hình học' },
  { id: 'mesh', label: 'Đang dựng hình 3D', hint: 'Tạo lưới hiển thị' },
];

const FACES = ['front', 'back', 'right', 'left', 'top', 'bottom'];

/** View / sheet đang mở của file (file nhiều view, vd Revit): hiện tên và đổi hình theo loại */
export interface LoadingView {
  label: string;
  sheet: boolean;
}

export function LoadingOverlay({ layers, view }: { layers: LayerView[]; view?: LoadingView }) {
  const loading = layers.filter(l => l.status.state === 'loading');
  if (!loading.length) return null;
  const first = loading[0];
  const stage = first.status.state === 'loading' ? first.status.stage : 'decompress';
  // file mở từ máy không có bước tải từ server -> chỉ đếm 3 bước
  const remote = first.status.state === 'loading' ? first.status.remote !== false : true;
  const STAGES = (remote ? ALL_STAGES : ALL_STAGES.filter(s => s.id !== 'download'))
    .map(s => (!view?.sheet ? s
      : s.id === 'parse' ? { ...s, label: 'Đang đọc cấu trúc bản vẽ' }
      : s.id === 'mesh' ? { ...s, label: 'Đang dựng bản vẽ 2D', hint: 'Tạo nét vẽ của sheet' }
      : s));
  const progress = first.status.state === 'loading' ? first.status.progress : undefined;
  const cur = Math.max(0, STAGES.findIndex(s => s.id === stage));
  // tiến độ tổng: các bước trước đã xong; bước tải thì theo % thực, bước khác coi như đang chạy dở
  const frac = stage === 'download' ? (progress ?? 0.05) : 0.5;
  const percent = Math.min(100, ((cur + frac) / STAGES.length) * 100);
  // luôn hiển thị "bước n/4" của quy trình đầy đủ (file mở từ máy không có bước tải nhưng vẫn đếm đủ)
  const extra = loading.length - 1;

  return (
    <div className="load-overlay" role="status" aria-live="polite">
      {view?.sheet ? (
        <div className="load-sheet" aria-hidden="true">
          <span className="load-sheet-line l1" />
          <span className="load-sheet-line l2" />
          <span className="load-sheet-line l3" />
          <span className="load-sheet-line l4" />
          <span className="load-sheet-title" />
        </div>
      ) : (
        <div className="load-cube-wrap">
          <div className="load-cube">
            {FACES.map(f => <span key={f} className={`load-face ${f}`} />)}
            <span className="load-core" />
          </div>
        </div>
      )}
      <div className="load-name" title={first.name}>{first.name}{extra > 0 ? ` +${extra}` : ''}</div>
      {view && (
        <div className="load-view" title={view.label}>
          {view.sheet ? <SheetIcon size={13} /> : <Cube3DIcon size={13} />}
          <span>{view.sheet ? 'Sheet' : 'View'}: {view.label}</span>
        </div>
      )}
      <div className="load-stage">
        {STAGES[cur].label}
        {stage === 'download' && progress !== undefined ? ` ${Math.round(progress * 100)}%` : ''}
        <span className="load-dots" />
        <span className="load-step">{cur + 1}/{STAGES.length}</span>
      </div>
      <div className="load-bar"><div className="load-bar-fill" style={{ width: `${percent}%` }} /></div>
    </div>
  );
}
