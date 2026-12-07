import React from 'react';
import type { MeasurePrecision, MeasureUnit, OverlayCorner, OverlayPosition, PerformanceOptions } from 'vsfx-viewer';
import { DEFAULT_DEMO_PERFORMANCE, DEFAULT_DEMO_SELECTION_STYLE, type DisplayOptions } from '../../types/ui';
import { SettingsIcon, SunIcon, MoonIcon } from '../ui/Icons';

/** các khoá bật / tắt (boolean) của DisplayOptions */
type BoolKey = { [K in keyof DisplayOptions]-?: DisplayOptions[K] extends boolean | undefined ? K : never }[keyof DisplayOptions];
type PositionKey = 'cubePosition' | 'fpsPosition' | 'axesPosition';

const CORNERS: { value: OverlayCorner; label: string }[] = [
  { value: 'top-left', label: 'Trên-trái' },
  { value: 'top-right', label: 'Trên-phải' },
  { value: 'bottom-left', label: 'Dưới-trái' },
  { value: 'bottom-right', label: 'Dưới-phải' },
];

/** mặc định của package (chỉ để hiện placeholder; ô để trống = dùng mặc định) */
const POSITION_ROWS: { key: PositionKey; label: string; def: { corner: OverlayCorner; x: string; y: number } }[] = [
  { key: 'cubePosition', label: 'ViewCube', def: { corner: 'top-right', x: '12', y: 56 } },
  { key: 'fpsPosition', label: 'Đồng hồ FPS', def: { corner: 'bottom-right', x: '28 / 18', y: 60 } },
  { key: 'axesPosition', label: 'Hệ trục XYZ', def: { corner: 'bottom-left', x: '16', y: 10 } },
];

const MEASURE_UNITS: { value: MeasureUnit; label: string }[] = [
  { value: 'm', label: 'm (mét)' },
  { value: 'cm', label: 'cm' },
  { value: 'mm', label: 'mm' },
  { value: 'ft', label: 'ft (feet)' },
  { value: 'in', label: 'in (inch)' },
];
const MEASURE_PRECISIONS: MeasurePrecision[] = ['Auto', 0, 1, 2, 3, 4];

const cornerLabel = (c: OverlayCorner) => CORNERS.find(o => o.value === c)?.label ?? c;

interface SettingsPanelProps {
  options: DisplayOptions;
  onOptionsChange: (options: DisplayOptions) => void;
  /** đơn vị / làm tròn của công cụ đo (dùng chung state với thanh phụ Measure) */
  measureUnit: MeasureUnit;
  onMeasureUnitChange: (unit: MeasureUnit) => void;
  measurePrecision: MeasurePrecision;
  onMeasurePrecisionChange: (p: MeasurePrecision) => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  options,
  onOptionsChange,
  measureUnit,
  onMeasureUnitChange,
  measurePrecision,
  onMeasurePrecisionChange,
}) => {
  const toggle = (key: BoolKey) => {
    onOptionsChange({ ...options, [key]: !options[key] });
  };
  const setPosition = (key: PositionKey, patch: Partial<OverlayPosition>) => {
    const next: OverlayPosition = { ...options[key], ...patch };
    // bỏ hẳn trường rỗng để package dùng mặc định
    (Object.keys(next) as (keyof OverlayPosition)[]).forEach(k => { if (next[k] === undefined) delete next[k]; });
    onOptionsChange({ ...options, [key]: next });
  };
  const numOrUndef = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
  const sel = options.selectionStyle;
  const setSel = (patch: Partial<typeof sel>) => onOptionsChange({ ...options, selectionStyle: { ...sel, ...patch } });
  const perf = options.performance;
  const setPerf = (patch: Partial<PerformanceOptions>) => onOptionsChange({ ...options, performance: { ...perf, ...patch } });

  return (
    <div className="panel-content">
      <div className="panel-section">
        <div className="section-title">
          <SettingsIcon size={15} />
          <span>TÙY CHỌN ĐỒ HỌA & HIỂN THỊ</span>
        </div>

        <div className="setting-rows-group">
          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Đường viền hình học (Edges)</span>
              <span className="setting-desc">Vẽ rõ các cạnh và đường biên của cấu kiện 3D</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={options.edges}
              onChange={() => toggle('edges')}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Kính trong suốt (Glass Transparency)</span>
              <span className="setting-desc">Áp dụng độ trong suốt thực tế cho cửa kính, vách kính</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={options.glass}
              onChange={() => toggle('glass')}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Màu phân tách Entity (Debug Colors)</span>
              <span className="setting-desc">Gán màu sắc riêng biệt cho từng phần tử</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={options.debugColors}
              onChange={() => toggle('debugColors')}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Đồng hồ FPS</span>
              <span className="setting-desc">Hiện tốc độ khung hình ở góc dưới-phải khung nhìn</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={options.showFps}
              onChange={() => toggle('showFps')}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Hệ trục toạ độ XYZ</span>
              <span className="setting-desc">Hiện hệ trục ở góc dưới-trái khung nhìn</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={options.showAxes}
              onChange={() => toggle('showAxes')}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Môi trường nền sáng</span>
              <span className="setting-desc">Chuyển đổi giữa nền phòng vẽ Studio trắng hoặc nền tối</span>
            </div>
            <div className="theme-toggle-inline">
              <button
                type="button"
                className={`theme-choice-btn ${options.light ? 'active' : ''}`}
                onClick={() => onOptionsChange({ ...options, light: true })}
              >
                <SunIcon size={14} /> Sáng
              </button>
              <button
                type="button"
                className={`theme-choice-btn ${!options.light ? 'active' : ''}`}
                onClick={() => onOptionsChange({ ...options, light: false })}
              >
                <MoonIcon size={14} /> Tối
              </button>
            </div>
          </label>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>ĐO ĐẠC (MEASURE)</span>
        </div>

        <div className="slider-control-group">
          <div className="overlay-pos-grid">
            <label className="overlay-pos-field">
              <span>Đơn vị</span>
              <select
                className="panel-select"
                value={measureUnit}
                onChange={e => onMeasureUnitChange(e.target.value as MeasureUnit)}
              >
                {MEASURE_UNITS.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            </label>
            <label className="overlay-pos-field">
              <span>Làm tròn (số lẻ)</span>
              <select
                className="panel-select"
                value={String(measurePrecision)}
                onChange={e => {
                  const v = e.target.value;
                  onMeasurePrecisionChange(v === 'Auto' ? 'Auto' : (Number(v) as MeasurePrecision));
                }}
              >
                {MEASURE_PRECISIONS.map(p => (
                  <option key={String(p)} value={String(p)}>{p === 'Auto' ? 'Auto' : `${p} chữ số`}</option>
                ))}
              </select>
            </label>
          </div>
          <span className="slider-hint">Áp cho mọi số đo đang có và số đo mới</span>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>VỊ TRÍ LỚP PHỦ (CUBE · FPS · TRỤC)</span>
        </div>

        <div className="setting-rows-group">
          {POSITION_ROWS.map(row => {
            const pos = options[row.key];
            return (
              <div key={row.key} className="slider-control-group">
                <div className="slider-header">
                  <span className="control-label">{row.label}</span>
                  <button
                    className="slider-reset-btn"
                    onClick={() => onOptionsChange({ ...options, [row.key]: {} })}
                    title="Về vị trí mặc định"
                  >
                    Mặc định
                  </button>
                </div>
                <div className="overlay-pos-grid">
                  <label className="overlay-pos-field overlay-pos-corner">
                    <span>Góc</span>
                    <select
                      className="panel-select"
                      value={pos.corner ?? ''}
                      onChange={e => setPosition(row.key, { corner: (e.target.value || undefined) as OverlayCorner | undefined })}
                    >
                      <option value="">Mặc định ({cornerLabel(row.def.corner)})</option>
                      {CORNERS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </label>
                  <label className="overlay-pos-field">
                    <span>X (px)</span>
                    <input
                      type="number"
                      className="panel-select"
                      placeholder={row.def.x}
                      value={pos.x ?? ''}
                      onChange={e => setPosition(row.key, { x: numOrUndef(e.target.value) })}
                    />
                  </label>
                  <label className="overlay-pos-field">
                    <span>Y (px)</span>
                    <input
                      type="number"
                      className="panel-select"
                      placeholder={String(row.def.y)}
                      value={pos.y ?? ''}
                      onChange={e => setPosition(row.key, { y: numOrUndef(e.target.value) })}
                    />
                  </label>
                </div>
              </div>
            );
          })}
          <span className="slider-hint">X: cách cạnh trái/phải, Y: cách cạnh trên/dưới (theo góc). Ô trống = mặc định.</span>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>MÀU CHỌN ĐỐI TƯỢNG (SELECTION)</span>
        </div>

        <div className="slider-control-group">
          <label className="setting-toggle-row">
            <span className="control-label">Màu phủ (fill)</span>
            <input type="color" className="overlay-color-input" value={sel.fillColor} onChange={e => setSel({ fillColor: e.target.value })} />
          </label>
          <div className="slider-header">
            <span className="control-label">Độ đục phủ:</span>
            <span className="slider-value">{sel.fillOpacity.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={sel.fillOpacity}
            className="panel-range-slider"
            onChange={e => setSel({ fillOpacity: Number(e.target.value) })}
          />
          <label className="setting-toggle-row">
            <span className="control-label">Màu viền (edge)</span>
            <input type="color" className="overlay-color-input" value={sel.edgeColor} onChange={e => setSel({ edgeColor: e.target.value })} />
          </label>
          <div className="slider-footer">
            <span className="slider-hint">Chọn một đối tượng để xem; độ đục 0 = chỉ còn viền</span>
            <button
              className="slider-reset-btn"
              onClick={() => onOptionsChange({ ...options, selectionStyle: DEFAULT_DEMO_SELECTION_STYLE })}
              title="Về màu cam mặc định"
            >
              Mặc định
            </button>
          </div>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>ĐIỀU HƯỚNG (NAVIGATION)</span>
        </div>

        <div className="slider-control-group">
          <div className="slider-header">
            <span className="control-label">Tốc độ zoom:</span>
            <span className="slider-value">{options.zoomSpeed.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min={0.25}
            max={5}
            step={0.25}
            value={options.zoomSpeed}
            className="panel-range-slider"
            onChange={e => onOptionsChange({ ...options, zoomSpeed: Number(e.target.value) })}
          />
          <div className="slider-footer">
            <span className="slider-hint">Áp dụng cho cuộn chuột và công cụ Zoom</span>
            <button
              className="slider-reset-btn"
              onClick={() => onOptionsChange({ ...options, zoomSpeed: 1 })}
              title="Đặt lại tốc độ mặc định (1.00x)"
            >
              Mặc định
            </button>
          </div>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>HIỆU NĂNG ĐIỀU HƯỚNG (MODEL LỚN)</span>
        </div>

        <div className="setting-rows-group">
          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Hạ DPR tạm khi xoay / pan</span>
              <span className="setting-desc">Giảm độ phân giải vẽ lúc đang kéo, tự nét lại khi dừng</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.dynamicResolution}
              onChange={() => setPerf({ dynamicResolution: !perf.dynamicResolution })}
            />
          </label>
          {perf.dynamicResolution && (
            <div className="slider-control-group">
              <div className="slider-header">
                <span className="control-label">DPR khi điều hướng:</span>
                <span className="slider-value">{perf.interactingPixelRatio.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.25}
                value={perf.interactingPixelRatio}
                className="panel-range-slider"
                onChange={e => setPerf({ interactingPixelRatio: Number(e.target.value) })}
              />
            </div>
          )}

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Ẩn chi tiết nhỏ khi kéo (Small-Feature)</span>
              <span className="setting-desc">Bỏ qua các cụm quá nhỏ trên màn hình lúc điều hướng</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.smallFeatureCulling}
              onChange={() => setPerf({ smallFeatureCulling: !perf.smallFeatureCulling })}
            />
          </label>
          {perf.smallFeatureCulling && (
            <div className="slider-control-group">
              <div className="slider-header">
                <span className="control-label">Ngưỡng kích thước nhỏ:</span>
                <span className="slider-value">{perf.smallFeatureMinPx} px</span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={perf.smallFeatureMinPx}
                className="panel-range-slider"
                onChange={e => setPerf({ smallFeatureMinPx: Number(e.target.value) })}
              />
            </div>
          )}

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Ẩn đường viền cạnh khi kéo</span>
              <span className="setting-desc">Giảm một nửa số draw call lúc xoay / pan, hiện lại khi dừng</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.hideEdgesOnInteract}
              onChange={() => setPerf({ hideEdgesOnInteract: !perf.hideEdgesOnInteract })}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Progressive Rendering (Ngân sách ms)</span>
              <span className="setting-desc">Tự điều chỉnh chi tiết theo tốc độ khung hình, hiện dần khi dừng</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.progressiveRendering}
              onChange={() => setPerf({ progressiveRendering: !perf.progressiveRendering })}
            />
          </label>
          {perf.progressiveRendering && (
            <div className="slider-control-group">
              <div className="slider-header">
                <span className="control-label">Ngân sách mỗi frame:</span>
                <span className="slider-value">{perf.frameBudgetMs} ms</span>
              </div>
              <input
                type="range"
                min={8}
                max={33}
                step={1}
                value={perf.frameBudgetMs}
                className="panel-range-slider"
                onChange={e => setPerf({ frameBudgetMs: Number(e.target.value) })}
              />
            </div>
          )}

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">Vẽ gần trước xa sau (Early-Z)</span>
              <span className="setting-desc">Sắp xếp vật liệu đục từ gần tới xa để GPU bỏ qua phần bị che</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.frontToBackSort}
              onChange={() => setPerf({ frontToBackSort: !perf.frontToBackSort })}
            />
          </label>

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">LOD hộp bao (InstancedMesh ở xa)</span>
              <span className="setting-desc">Thay các đối tượng lặp phức tạp ở xa bằng hộp bao 12 tam giác</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.instancedLod}
              onChange={() => setPerf({ instancedLod: !perf.instancedLod })}
            />
          </label>
          {perf.instancedLod && (
            <div className="slider-control-group">
              <div className="slider-header">
                <span className="control-label">Ngưỡng chuyển LOD:</span>
                <span className="slider-value">{perf.instancedLodPx} px</span>
              </div>
              <input
                type="range"
                min={8}
                max={64}
                step={2}
                value={perf.instancedLodPx}
                className="panel-range-slider"
                onChange={e => setPerf({ instancedLodPx: Number(e.target.value) })}
              />
            </div>
          )}

          <label className="setting-toggle-row">
            <div className="setting-text">
              <span className="setting-label">WebGL2 Occlusion Culling</span>
              <span className="setting-desc">Ẩn các cụm bị tường che khuất 100% bằng GPU query (WebGL2)</span>
            </div>
            <input
              type="checkbox"
              className="custom-toggle"
              checked={perf.occlusionCulling}
              onChange={() => setPerf({ occlusionCulling: !perf.occlusionCulling })}
            />
          </label>

          <div className="slider-footer">
            <span className="slider-hint">Áp dụng tức thì khi xoay, pan, zoom</span>
            <button
              className="slider-reset-btn"
              onClick={() => onOptionsChange({ ...options, performance: DEFAULT_DEMO_PERFORMANCE })}
              title="Đặt lại mặc định tối ưu"
            >
              Mặc định
            </button>
          </div>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>HIỆU CHỈNH HÌNH ẢNH (POST-PROCESSING)</span>
        </div>

        <div className="slider-control-group">
          <div className="slider-header">
            <span className="control-label">Độ tương phản (Contrast):</span>
            <span className="slider-value">{options.contrast.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min={0.6}
            max={1.8}
            step={0.05}
            value={options.contrast}
            className="panel-range-slider"
            onChange={e => onOptionsChange({ ...options, contrast: Number(e.target.value) })}
          />
          <div className="slider-footer">
            <span className="slider-hint">Kéo để tăng độ rõ nét chi tiết</span>
            <button
              className="slider-reset-btn"
              onClick={() => onOptionsChange({ ...options, contrast: 1.15 })}
              title="Đặt lại mức tiêu chuẩn"
            >
              Mặc định
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
