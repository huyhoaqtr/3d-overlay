import React from 'react';
import type { DisplayOptions } from '../../types/ui';
import { SettingsIcon, SunIcon, MoonIcon } from '../ui/Icons';

interface SettingsPanelProps {
  options: DisplayOptions;
  onOptionsChange: (options: DisplayOptions) => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({ options, onOptionsChange }) => {
  const toggle = (key: keyof Omit<DisplayOptions, 'contrast'>) => {
    onOptionsChange({ ...options, [key]: !options[key] });
  };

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
