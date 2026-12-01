import type { LoadStage } from '../../vsfx/types';
import type { LayerView } from '../panels/OverlayPanel';

const STAGES: { id: LoadStage; label: string }[] = [
  { id: 'decompress', label: 'Giải nén' },
  { id: 'parse', label: 'Phân tích cấu trúc' },
  { id: 'mesh', label: 'Dựng lưới' },
];

const FACES = ['front', 'back', 'right', 'left', 'top', 'bottom'];

export function LoadingOverlay({ layers }: { layers: LayerView[] }) {
  const loading = layers.filter(l => l.status.state === 'loading');
  if (!loading.length) return null;
  const first = loading[0];
  const stage = first.status.state === 'loading' ? first.status.stage : 'decompress';
  const cur = Math.max(0, STAGES.findIndex(s => s.id === stage));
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
      <div className="load-stage">{STAGES[cur].label}<span className="load-dots" /></div>
      <div className="load-bar"><div className="load-bar-fill" style={{ width: `${((cur + 1) / STAGES.length) * 100}%` }} /></div>
    </div>
  );
}
