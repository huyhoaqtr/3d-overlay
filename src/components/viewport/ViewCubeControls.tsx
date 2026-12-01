import React from 'react';

interface ViewCubeControlsProps {
  alignedFace?: string | null;
  hidden?: boolean;
  onStep: (dir: 'up' | 'down' | 'left' | 'right') => void;
  onRoll: (dir: 'ccw' | 'cw') => void;
}

const pt = (r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(65 + r * Math.sin(a)).toFixed(2)} ${(65 - r * Math.cos(a)).toFixed(2)}`;
};

/** Đường viền mũi tên cong dạng dải (Autodesk ViewCube): từ góc `from` tới `head`, đầu nhọn tại `tip` (góc tính từ đỉnh 12h theo chiều kim đồng hồ). */
function rollArcPath(from: number, head: number, tip: number): string {
  const R0 = 62, R1 = 66.5, H0 = 59.25, H1 = 69.25, RM = 64.25;
  const cw = tip > from ? 1 : 0;
  return cw
    ? `M ${pt(R0, from)} A ${R0} ${R0} 0 0 1 ${pt(R0, head)} L ${pt(H0, head)} L ${pt(RM, tip)} L ${pt(H1, head)} L ${pt(R1, head)} A ${R1} ${R1} 0 0 0 ${pt(R1, from)} Z`
    : `M ${pt(R1, from)} A ${R1} ${R1} 0 0 0 ${pt(R1, head)} L ${pt(H1, head)} L ${pt(RM, tip)} L ${pt(H0, head)} L ${pt(R0, head)} A ${R0} ${R0} 0 0 1 ${pt(R0, from)} Z`;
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

      {/* 3. Two Curved Roll Arrows (Top-Right, hugging the compass circle) */}
      <svg
        className={`cube-roll-group ${isAligned ? 'is-visible' : ''}`}
        width="130"
        height="130"
        viewBox="0 0 130 130"
        style={{ overflow: 'visible' }}
      >
        <g
          className="cube-roll-item"
          onPointerDown={stopEvents}
          onPointerUp={stopEvents}
          onClick={(e) => { stopEvents(e); onRoll('ccw'); }}
        >
          <title>Xoay ngược chiều kim đồng hồ 90°</title>
          <path className="cube-roll-hit" d={rollArcPath(42, 23, 13)} />
          <path className="cube-roll-arc" d={rollArcPath(42, 23, 13)} />
        </g>
        <g
          className="cube-roll-item"
          onPointerDown={stopEvents}
          onPointerUp={stopEvents}
          onClick={(e) => { stopEvents(e); onRoll('cw'); }}
        >
          <title>Xoay theo chiều kim đồng hồ 90°</title>
          <path className="cube-roll-hit" d={rollArcPath(48, 67, 77)} />
          <path className="cube-roll-arc" d={rollArcPath(48, 67, 77)} />
        </g>
      </svg>
    </div>
  );
};
