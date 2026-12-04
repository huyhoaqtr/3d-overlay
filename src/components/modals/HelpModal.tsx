import React from 'react';
import { CloseIcon, HelpIcon } from '../ui/Icons';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <HelpIcon size={18} />
            <span>HƯỚNG DẪN ĐIỀU HƯỚNG & PHÍM TẮT VIEWER</span>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="modal-body">
          <section className="modal-section">
            <h4>Thao tác Chuột (3D Navigation)</h4>
            <div className="shortcut-grid">
              <div className="shortcut-item">
                <span className="key-combo">Chuột trái + Kéo</span>
                <span className="action-desc">Xoay mô hình quanh tâm (Orbit 3D)</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">Lệnh Pan + Chuột trái kéo</span>
                <span className="action-desc">Trượt tịnh tiến khung nhìn (Pan) — bật lệnh Pan trên thanh công cụ</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">Lăn con trỏ cuộn</span>
                <span className="action-desc">Phóng to / Thu nhỏ (Zoom In/Out)</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">Click chuột trái</span>
                <span className="action-desc">Chọn cấu kiện hoặc bề mặt đối tượng</span>
              </div>
            </div>
          </section>

          <section className="modal-section">
            <h4>Phím tắt Bàn phím (Hotkeys)</h4>
            <div className="shortcut-grid">
              <div className="shortcut-item">
                <span className="key-combo">H</span>
                <span className="action-desc">Ẩn phần tử đang được chọn</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">Shift + H</span>
                <span className="action-desc">Hiện lại toàn bộ các đối tượng đã ẩn</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">I</span>
                <span className="action-desc">Cô lập chỉ xem đối tượng đang chọn</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">F</span>
                <span className="action-desc">Căn vừa khung nhìn tổng thể (Fit View)</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">Z</span>
                <span className="action-desc">Zoom tới đối tượng đang chọn (Zoom to Selection)</span>
              </div>
              <div className="shortcut-item">
                <span className="key-combo">Esc</span>
                <span className="action-desc">Hủy chọn / Đóng bảng điều khiển</span>
              </div>
            </div>
          </section>

          <section className="modal-section">
            <h4>Chồng ghép Mô hình (Federated BIM / Overlay)</h4>
            <p className="modal-text">
              Bạn có thể kéo thả trực tiếp file <code>.vsfx</code> (Kiến trúc, Kết cấu, MEP) vào trình duyệt.
              Nếu giữ phím <b>Shift</b> khi thả, mô hình mới sẽ được tự động lồng ghép theo đúng hệ tọa độ dự án chuẩn của file đầu tiên.
            </p>
          </section>
        </div>

        <div className="modal-footer">
          <button className="modal-btn-primary" onClick={onClose}>
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
};
