import React from 'react';

interface ViewCubeControlsProps {
  alignedFace?: string | null;
  hidden?: boolean;
  onStep: (dir: 'up' | 'down' | 'left' | 'right') => void;
  onRoll: (dir: 'ccw' | 'cw') => void;
}

export const ViewCubeControls: React.FC<ViewCubeControlsProps> = ({
  alignedFace,
  hidden,
  onStep,
  onRoll,
}) => {
  if (hidden) return null;
  const isAligned = Boolean(alignedFace);

  const stopEvents = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div className="viewcube-overlay-container" onPointerDown={stopEvents} onPointerUp={stopEvents}>

      {/* 2. Four Directional Triangles (Visible only when aligned to main face) */}
      {/* Top Arrow: Click to view face above (points up ▲) */}
      <button
        className={`cube-arrow-btn up ${isAligned ? 'is-visible' : ''}`}
        onPointerDown={stopEvents}
        onPointerUp={stopEvents}
        onClick={(e) => {
          stopEvents(e);
          onStep('up');
        }}
        title="Xem mặt phía trên"
        aria-label="Xem mặt phía trên"
        tabIndex={isAligned ? 0 : -1}
      >
        <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor">
          <polygon
            points="8,2 14,10 2,10"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {/* Bottom Arrow: Click to view face below (points down ▼) */}
      <button
        className={`cube-arrow-btn down ${isAligned ? 'is-visible' : ''}`}
        onPointerDown={stopEvents}
        onPointerUp={stopEvents}
        onClick={(e) => {
          stopEvents(e);
          onStep('down');
        }}
        title="Xem mặt phía dưới"
        aria-label="Xem mặt phía dưới"
        tabIndex={isAligned ? 0 : -1}
      >
        <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor">
          <polygon
            points="8,10 2,2 14,2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {/* Left Arrow: Click to view face on left (points left ◀) */}
      <button
        className={`cube-arrow-btn left ${isAligned ? 'is-visible' : ''}`}
        onPointerDown={stopEvents}
        onPointerUp={stopEvents}
        onClick={(e) => {
          stopEvents(e);
          onStep('left');
        }}
        title="Xem mặt bên trái"
        aria-label="Xem mặt bên trái"
        tabIndex={isAligned ? 0 : -1}
      >
        <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
          <polygon
            points="2,8 10,2 10,14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {/* Right Arrow: Click to view face on right (points right ▶) */}
      <button
        className={`cube-arrow-btn right ${isAligned ? 'is-visible' : ''}`}
        onPointerDown={stopEvents}
        onPointerUp={stopEvents}
        onClick={(e) => {
          stopEvents(e);
          onStep('right');
        }}
        title="Xem mặt bên phải"
        aria-label="Xem mặt bên phải"
        tabIndex={isAligned ? 0 : -1}
      >
        <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
          <polygon
            points="10,8 2,14 2,2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {/* 3. Two Curved Roll Arrows (Top-Right, curving along the compass circle) */}
      <div className={`cube-roll-group ${isAligned ? 'is-visible' : ''}`}>
        {/* Roll CCW (left curved arrow) */}
        <button
          className="cube-roll-btn ccw"
          onPointerDown={stopEvents}
          onPointerUp={stopEvents}
          onClick={(e) => {
            stopEvents(e);
            onRoll('ccw');
          }}
          title="Xoay ngược chiều kim đồng hồ 90°"
          aria-label="Xoay ngược chiều kim đồng hồ 90°"
          tabIndex={isAligned ? 0 : -1}
        >
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
            <path
              d="M 18 16 A 13 13 0 0 0 6 7"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <polygon
              points="2,7.5 7.5,3.5 7.5,10"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="0.8"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {/* Roll CW (right curved arrow) */}
        <button
          className="cube-roll-btn cw"
          onPointerDown={stopEvents}
          onPointerUp={stopEvents}
          onClick={(e) => {
            stopEvents(e);
            onRoll('cw');
          }}
          title="Xoay theo chiều kim đồng hồ 90°"
          aria-label="Xoay theo chiều kim đồng hồ 90°"
          tabIndex={isAligned ? 0 : -1}
        >
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
            <path
              d="M 6 6 A 13 13 0 0 1 15 17"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <polygon
              points="16,20.5 12,15 18,15.5"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="0.8"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </div>
  );
};
