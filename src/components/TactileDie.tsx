import React from 'react';
import { PLAYER_THEME } from '../game/boardGeometry';
import { PlayerColor } from '../game/types';

interface TactileDieProps {
  value: number | null;
  rolling: boolean;
  canRoll: boolean;
  activeColor: PlayerColor;
  onRoll: () => void;
}

const PIP_POSITIONS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 26],
    [72, 26],
    [28, 50],
    [72, 50],
    [28, 74],
    [72, 74],
  ],
};

export const TactileDie: React.FC<TactileDieProps> = ({
  value,
  rolling,
  canRoll,
  activeColor,
  onRoll,
}) => {
  const theme = PLAYER_THEME[activeColor];
  const displayVal = value ?? 6;
  const pips = PIP_POSITIONS[displayVal] ?? PIP_POSITIONS[6];

  return (
    <button
      type="button"
      onClick={onRoll}
      disabled={!canRoll || rolling}
      aria-label={canRoll ? 'Roll dice' : `Dice showing ${displayVal}`}
      data-testid="roll-dice-btn"
      className={`group relative flex items-center gap-3 rounded-xl px-4 py-2.5 border transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D4AF37] ${
        canRoll
          ? 'bg-[#161F36] border-[#D4AF37] shadow-[0_6px_24px_rgba(212,175,55,0.22)] hover:-translate-y-0.5 active:translate-y-0 cursor-pointer'
          : 'bg-[#121829] border-white/10 opacity-85 cursor-default'
      }`}
    >
      <div
        className={`relative w-12 h-12 rounded-lg bg-[#F7F3E8] border border-[#D4AF37]/60 shadow-inner flex items-center justify-center shrink-0 ${
          rolling ? 'animate-die-tumble' : ''
        }`}
      >
        <svg viewBox="0 0 100 100" className="w-full h-full">
          <rect x="4" y="4" width="92" height="92" rx="16" fill="#F7F3E8" stroke="#D8CCB2" strokeWidth="2" />
          {pips.map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r={displayVal === 1 ? 11 : 8.5}
              fill={displayVal === 1 || displayVal === 6 ? theme.fill : '#111827'}
            />
          ))}
        </svg>
      </div>
      <div className="text-left min-w-[92px]">
        <div className="text-[11px] uppercase tracking-[0.12em] text-[#A8B1C7] font-medium">
          {rolling ? 'Rolling' : value ? `Rolled ${value}` : 'Ready'}
        </div>
        <div className="text-sm font-semibold text-[#F7F3E8] whitespace-nowrap">
          {canRoll ? 'Roll Dice' : `${theme.label}'s Turn`}
        </div>
      </div>
    </button>
  );
};
