import React from 'react';
import {
  getTokenBoardCoord,
  HOME_STRETCH_COORDS,
  MAIN_TRACK_COORDS,
  PLAYER_THEME,
  SAFE_TRACK_INDICES,
  START_TRACK_INDICES,
  YARD_TOKEN_COORDS,
} from '../game/boardGeometry';
import { GameState, PlayerColor } from '../game/types';

interface LudoBoardProps {
  state: GameState;
  myUid: string;
  animationSpeed: 'normal' | 'fast';
  onSelectToken: (tokenId: number) => void;
}

const CELL = 40; // 15 * 40 = 600px SVG coordinate space

function getCellFill(row: number, col: number): string {
  // Home stretches
  if (row === 7 && col >= 1 && col <= 5) return 'rgba(200, 62, 77, 0.28)';
  if (col === 7 && row >= 1 && row <= 5) return 'rgba(46, 139, 87, 0.28)';
  if (row === 7 && col >= 9 && col <= 13) return 'rgba(217, 155, 38, 0.28)';
  if (col === 7 && row >= 9 && row <= 13) return 'rgba(43, 108, 176, 0.28)';

  // Start squares
  if (row === 6 && col === 1) return 'rgba(200, 62, 77, 0.55)';
  if (row === 1 && col === 8) return 'rgba(46, 139, 87, 0.55)';
  if (row === 8 && col === 13) return 'rgba(217, 155, 38, 0.55)';
  if (row === 13 && col === 6) return 'rgba(43, 108, 176, 0.55)';

  return '#172038';
}

export const LudoBoard: React.FC<LudoBoardProps> = ({
  state,
  myUid,
  animationSpeed,
  onSelectToken,
}) => {
  const activePlayer = state.players[state.activePlayerIndex];
  const isMyMovePhase =
    state.status === 'playing' &&
    state.phase === 'awaiting_move' &&
    activePlayer?.uid === myUid;

  const legalTokenIds = new Set(isMyMovePhase ? state.legalMoves.map((m) => m.tokenId) : []);

  // Group tokens occupying the exact same coordinate to fan them cleanly
  const coordGroups = new Map<string, Array<{ color: PlayerColor; tokenId: number; progress: number }>>();
  for (const player of state.players) {
    for (const token of player.tokens) {
      const coord = getTokenBoardCoord(player.color, token.id, token.progress);
      const key = `${coord.row.toFixed(2)},${coord.col.toFixed(2)}`;
      if (!coordGroups.has(key)) coordGroups.set(key, []);
      coordGroups.get(key)!.push({ color: player.color, tokenId: token.id, progress: token.progress });
    }
  }

  const transitionMs = animationSpeed === 'fast' ? 140 : 250;

  return (
    <div
      className="relative w-full max-w-[600px] lg:max-w-[min(600px,calc(100vh-250px))] aspect-square mx-auto select-none rounded-2xl p-2.5 bg-[#0F1629] border border-[#D4AF37]/30 shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
      data-testid="ludo-board"
    >
      <svg viewBox="0 0 600 600" className="w-full h-full rounded-xl overflow-hidden bg-[#0D1323]">
        {/* Subtle Gold Outer Frame */}
        <rect x="1" y="1" width="598" height="598" rx="12" fill="#0D1323" stroke="#D4AF37" strokeOpacity="0.35" strokeWidth="2" />

        {/* Track Cells (52 main track + 20 home stretch cells) */}
        {MAIN_TRACK_COORDS.map((coord, idx) => {
          const isSafe = SAFE_TRACK_INDICES.has(idx);
          const startColor = START_TRACK_INDICES[idx];
          return (
            <g key={`track-${idx}`}>
              <rect
                x={coord.col * CELL + 1}
                y={coord.row * CELL + 1}
                width={CELL - 2}
                height={CELL - 2}
                rx="4"
                fill={getCellFill(coord.row, coord.col)}
                stroke="rgba(247, 243, 232, 0.14)"
                strokeWidth="1"
              />
              {isSafe && (
                <path
                  d="M0,-9 L2.6,-3 L9,-2.2 L4.2,2.2 L5.5,8.6 L0,5.3 L-5.5,8.6 L-4.2,2.2 L-9,-2.2 L-2.6,-3 Z"
                  transform={`translate(${coord.col * CELL + CELL / 2}, ${coord.row * CELL + CELL / 2})`}
                  fill={startColor ? '#F7F3E8' : 'rgba(212, 175, 55, 0.72)'}
                  opacity={startColor ? 0.92 : 0.78}
                />
              )}
            </g>
          );
        })}

        {/* Colored Home Stretch Cells */}
        {(Object.keys(HOME_STRETCH_COORDS) as PlayerColor[]).map((color) =>
          HOME_STRETCH_COORDS[color].slice(0, 5).map((coord, i) => (
            <rect
              key={`home-${color}-${i}`}
              x={coord.col * CELL + 1}
              y={coord.row * CELL + 1}
              width={CELL - 2}
              height={CELL - 2}
              rx="4"
              fill={getCellFill(coord.row, coord.col)}
              stroke={PLAYER_THEME[color].ring}
              strokeOpacity="0.32"
              strokeWidth="1"
            />
          ))
        )}

        {/* Four Corner Player Yards (6x6 each) */}
        {[
          { color: 'red' as PlayerColor, x: 0, y: 0 },
          { color: 'green' as PlayerColor, x: 360, y: 0 },
          { color: 'yellow' as PlayerColor, x: 360, y: 360 },
          { color: 'blue' as PlayerColor, x: 0, y: 360 },
        ].map(({ color, x, y }) => {
          const theme = PLAYER_THEME[color];
          const isActiveTurn = state.status === 'playing' && activePlayer?.color === color;
          const playerInSeat = state.players.find((p) => p.color === color);
          return (
            <g key={`yard-${color}`}>
              <rect
                x={x + 4}
                y={y + 4}
                width={232}
                height={232}
                rx="14"
                fill={theme.light}
                stroke={isActiveTurn ? '#D4AF37' : theme.fill}
                strokeWidth={isActiveTurn ? 3 : 1.5}
              />
              {/* Inner Ivory Velvet Plate */}
              <rect
                x={x + 30}
                y={y + 30}
                width={180}
                height={180}
                rx="12"
                fill="#10172A"
                stroke={theme.ring}
                strokeOpacity="0.28"
                strokeWidth="1.2"
              />
              {/* 4 Token Pedestals */}
              {YARD_TOKEN_COORDS[color].map((slot, sIdx) => (
                <circle
                  key={`pedestal-${color}-${sIdx}`}
                  cx={slot.col * CELL + CELL / 2}
                  cy={slot.row * CELL + CELL / 2}
                  r="17"
                  fill="#0A0F1E"
                  stroke={theme.fill}
                  strokeOpacity="0.65"
                  strokeWidth="1.8"
                />
              ))}
              {/* Seat nameplate watermark inside yard bottom */}
              {playerInSeat && (
                <text
                  x={x + 120}
                  y={y + 225}
                  textAnchor="middle"
                  fill="#F7F3E8"
                  fillOpacity="0.82"
                  fontSize="11"
                  fontWeight="600"
                >
                  {playerInSeat.displayName.slice(0, 16)}
                </text>
              )}
            </g>
          );
        })}

        {/* Center 3x3 Home Sanctuary (cells 6..8, 6..8 -> pixels 240..360) */}
        <g>
          <rect x="240" y="240" width="120" height="120" fill="#0B1120" stroke="#D4AF37" strokeWidth="1.5" />
          {/* Left Red Triangle */}
          <polygon points="240,240 300,300 240,360" fill={PLAYER_THEME.red.fill} fillOpacity="0.82" stroke="#0A0F1E" strokeWidth="1.5" />
          {/* Top Green Triangle */}
          <polygon points="240,240 360,240 300,300" fill={PLAYER_THEME.green.fill} fillOpacity="0.82" stroke="#0A0F1E" strokeWidth="1.5" />
          {/* Right Yellow Triangle */}
          <polygon points="360,240 360,360 300,300" fill={PLAYER_THEME.yellow.fill} fillOpacity="0.82" stroke="#0A0F1E" strokeWidth="1.5" />
          {/* Bottom Blue Triangle */}
          <polygon points="240,360 360,360 300,300" fill={PLAYER_THEME.blue.fill} fillOpacity="0.82" stroke="#0A0F1E" strokeWidth="1.5" />
          {/* Center Golden Medallion */}
          <circle cx="300" cy="300" r="18" fill="#10172A" stroke="#D4AF37" strokeWidth="2" />
          <path
            d="M300,289 L303,296 L310,296.5 L304.8,301 L306.5,308.5 L300,304.5 L293.5,308.5 L295.2,301 L290,296.5 L297,296 Z"
            fill="#D4AF37"
          />
        </g>

        {/* Animated Tokens Layer (render selectable tokens last so they sit on top) */}
        {state.players
          .flatMap((player) =>
            player.tokens.map((token) => ({
              player,
              token,
              isSelectable: player.uid === myUid && legalTokenIds.has(token.id),
            }))
          )
          .sort((a, b) => Number(a.isSelectable) - Number(b.isSelectable))
          .map(({ player, token, isSelectable }) => {
            const coord = getTokenBoardCoord(player.color, token.id, token.progress);
            const key = `${coord.row.toFixed(2)},${coord.col.toFixed(2)}`;
            const group = coordGroups.get(key) ?? [];
            const idxInGroup = group.findIndex(
              (g) => g.color === player.color && g.tokenId === token.id
            );

            let offsetX = 0;
            let offsetY = 0;
            let scale = 1;
            if (group.length > 1) {
              scale = group.length >= 3 ? 0.72 : 0.82;
              const angle = (idxInGroup / group.length) * Math.PI * 2;
              const radius = group.length === 2 ? 7 : 8.5;
              offsetX = Math.cos(angle) * radius;
              offsetY = Math.sin(angle) * radius;
            }

            const cx = coord.col * CELL + CELL / 2 + offsetX;
            const cy = coord.row * CELL + CELL / 2 + offsetY;
            const theme = PLAYER_THEME[player.color];
            const isFinished = token.progress === 56;

            return (
              <g
                key={`token-${player.color}-${token.id}`}
                style={{
                  transform: `translate(${cx}px, ${cy}px) scale(${isSelectable ? scale * 1.12 : scale})`,
                  transition: `transform ${transitionMs}ms cubic-bezier(0.16, 1, 0.3, 1)`,
                }}
              >
                {isSelectable && (
                  <circle
                    r="18"
                    fill="none"
                    stroke="#F7F3E8"
                    strokeWidth="2.4"
                    strokeDasharray="4 3"
                  />
                )}
                <circle
                  r={isFinished ? 10 : 13.5}
                  fill="rgba(0,0,0,0.45)"
                  cy="2.5"
                />
                <circle
                  r={isFinished ? 10 : 13.5}
                  fill={theme.fill}
                  stroke={isSelectable ? '#F7F3E8' : '#0A0F1E'}
                  strokeWidth={isSelectable ? 2.5 : 1.8}
                />
                <circle
                  r={isFinished ? 5.5 : 7.5}
                  fill="none"
                  stroke={theme.ring}
                  strokeWidth="1.5"
                />
                <circle r="3" fill="#F7F3E8" fillOpacity="0.9" />

                {/* Accessible Click Target */}
                {isSelectable && (
                  <circle
                    r="20"
                    fill="transparent"
                    role="button"
                    tabIndex={0}
                    aria-label={`Move ${theme.label} token ${token.id + 1}`}
                    data-testid={`token-move-${token.id}`}
                    className="cursor-pointer outline-none"
                    onClick={() => onSelectToken(token.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectToken(token.id);
                      }
                    }}
                  />
                )}
              </g>
            );
          })}
      </svg>
    </div>
  );
};
