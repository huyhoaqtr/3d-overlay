import type { LoadStage } from '../../vsfx/types';
import type { LayerView } from '../panels/OverlayPanel';

const ALL_STAGES: { id: LoadStage; label: string; hint: string }[] = [
  { id: 'download', label: 'Đang tải file từ server', hint: 'Tải dữ liệu mô hình về máy' },
  { id: 'decompress', label: 'Đang giải nén dữ liệu', hint: 'Giải nén file .vsfx' },
  { id: 'parse', label: 'Đang đọc cấu trúc mô hình', hint: 'Đọc đối tượng, vật liệu và hình học' },
  { id: 'mesh', label: 'Đang dựng hình 3D', hint: 'Tạo lưới hiển thị' },
];

const FACES = ['front', 'back', 'right', 'left', 'top', 'bottom'];

export function LoadingOverlay({ layers }: { layers: LayerView[] }) {
  const loading = layers.filter(l => l.status.state === 'loading');
  if (!loading.length) return null;
  const first = loading[0];
  const stage = first.status.state === 'loading' ? first.status.stage : 'decompress';
  // file mở từ máy không có bước tải từ server -> chỉ đếm 3 bước
  const remote = first.status.state === 'loading' ? first.status.remote !== false : true;
  const STAGES = remote ? ALL_STAGES : ALL_STAGES.filter(s => s.id !== 'download');
  const progress = first.status.state === 'loading' ? first.status.progress : undefined;
  const cur = Math.max(0, STAGES.findIndex(s => s.id === stage));
  // tiến độ tổng: các bước trước đã xong; bước tải thì theo % thực, bước khác coi như đang chạy dở
  const frac = stage === 'download' ? (progress ?? 0.05) : 0.5;
  const percent = Math.min(100, ((cur + frac) / STAGES.length) * 100);
  // luôn hiển thị "bước n/4" của quy trình đầy đủ (file mở từ máy không có bước tải nhưng vẫn đếm đủ)
  const extra = loading.length - 1;

  return (
    <div className="load-overlay" role="status" aria-live="polite">
      <div className="load-cube-wrap">
        <div className="load-cube">
          {FACES.map(f => <span key={f} className={`load-face ${f}`} />)}
          <span className="load-core" />
        </div>
      </div>
      <div className="load-name" title={first.name}>{first.name}{extra > 0 ? ` +${extra}` : ''}</div>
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
