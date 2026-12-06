import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon, TrashIcon } from '../ui/Icons';

interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  loadingLabel?: string;
  successMessage?: React.ReactNode;
  cancelLabel?: string;
  danger?: boolean;
  instant?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

type ModalPhase = 'confirm' | 'loading' | 'success' | 'error';

const ANIM_MS = 180;
const AUTO_CLOSE_MS = 1200;

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Xác nhận',
  loadingLabel = 'Đang xử lý…',
  successMessage = 'Thao tác thành công.',
  cancelLabel = 'Huỷ',
  danger = false,
  instant = false,
  onConfirm,
  onCancel,
}) => {
  const [mounted, setMounted] = useState(isOpen);
  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState<ModalPhase>('confirm');
  const [error, setError] = useState<string | null>(null);
  const autoCloseRef = useRef<number | null>(null);

  const clearAutoClose = () => {
    if (autoCloseRef.current != null) {
      window.clearTimeout(autoCloseRef.current);
      autoCloseRef.current = null;
    }
  };

  useEffect(() => {
    if (isOpen) {
      clearAutoClose();
      setMounted(true);
      setPhase('confirm');
      setError(null);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    clearAutoClose();
    setVisible(false);
    const t = window.setTimeout(() => {
      setMounted(false);
      setPhase('confirm');
      setError(null);
    }, ANIM_MS);
    return () => window.clearTimeout(t);
  }, [isOpen]);

  useEffect(() => () => clearAutoClose(), []);

  const busy = phase === 'loading';

  useEffect(() => {
    if (!isOpen || busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, busy, onCancel]);

  if (!mounted) return null;

  const handleConfirm = async () => {
    if (busy) return;
    clearAutoClose();
    setError(null);
    if (instant) {
      await onConfirm();
      return;
    }
    setPhase('loading');
    try {
      await onConfirm();
      setPhase('success');
      autoCloseRef.current = window.setTimeout(() => {
        autoCloseRef.current = null;
        onCancel();
      }, AUTO_CLOSE_MS);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  };

  const host = (typeof document !== 'undefined' && document.querySelector('.app-container')) || document.body;

  return createPortal(
    <div
      className={`modal-backdrop confirm-modal-backdrop${visible ? ' open' : ''}`}
      role="dialog"
      aria-modal="true"
      onClick={busy ? undefined : onCancel}
    >
      <div className={`modal-card confirm-modal-card${visible ? ' open' : ''}`} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div className={`modal-title${danger && phase !== 'success' ? ' danger' : ''}${phase === 'success' ? ' success' : ''}`}>
            {danger && phase !== 'success' && <TrashIcon size={16} />}
            <span>{title}</span>
          </div>
          <button type="button" className="modal-close-btn" disabled={busy} onClick={onCancel} aria-label="Đóng">
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="modal-body confirm-modal-body">
          {phase === 'success' ? (
            <div className="confirm-status success">
              <span className="confirm-status-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </span>
              <div className="confirm-status-content">
                <p className="confirm-modal-text"><strong>Thành công</strong></p>
                <p className="confirm-modal-sub">{successMessage}</p>
              </div>
            </div>
          ) : phase === 'error' ? (
            <div className="confirm-status error">
              <span className="confirm-status-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </span>
              <div className="confirm-status-content">
                <p className="confirm-modal-text"><strong>Thao tác thất bại</strong></p>
                {error && <p className="confirm-modal-error">{error}</p>}
              </div>
            </div>
          ) : (
            message
          )}
        </div>

        <div className="modal-footer">
          {phase === 'success' ? (
            <button type="button" className="modal-btn primary" onClick={onCancel}>
              Đóng
            </button>
          ) : phase === 'error' ? (
            <>
              <button type="button" className="modal-btn" onClick={onCancel}>
                Đóng
              </button>
              <button type="button" className={`modal-btn ${danger ? 'danger' : 'primary'}`} onClick={handleConfirm}>
                Thử lại
              </button>
            </>
          ) : (
            <>
              <button type="button" className="modal-btn" disabled={busy} onClick={onCancel}>
                {cancelLabel}
              </button>
              <button
                type="button"
                className={`modal-btn ${danger ? 'danger' : 'primary'}`}
                disabled={busy}
                onClick={handleConfirm}
              >
                {busy && <span className="status-spinner" aria-hidden="true" />}
                <span>{busy ? loadingLabel : confirmLabel}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    host,
  );
};
