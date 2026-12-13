import { PlayerColor } from './types';

export interface GridCoord {
  row: number; // 0..14
  col: number; // 0..14
}

export const COLOR_ORDER: PlayerColor[] = ['red', 'green', 'yellow', 'blue'];

export const START_OFFSET: Record<PlayerColor, number> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

// 52-cell clockwise outer loop on a 15x15 Ludo board
export const MAIN_TRACK_COORDS: GridCoord[] = [
  // Red arm top row moving right (0..4)
  { row: 6, col: 1 }, // 0: Red start (safe)
  { row: 6, col: 2 }, // 1
  { row: 6, col: 3 }, // 2
  { row: 6, col: 4 }, // 3
  { row: 6, col: 5 }, // 4
  // Top arm left column moving up (5..10)
  { row: 5, col: 6 }, // 5
  { row: 4, col: 6 }, // 6
  { row: 3, col: 6 }, // 7
  { row: 2, col: 6 }, // 8: Star safe
  { row: 1, col: 6 }, // 9
  { row: 0, col: 6 }, // 10
  // Top bridge (11..12)
  { row: 0, col: 7 }, // 11
  { row: 0, col: 8 }, // 12
  // Top arm right column moving down (13..17)
  { row: 1, col: 8 }, // 13: Green start (safe)
  { row: 2, col: 8 }, // 14
  { row: 3, col: 8 }, // 15
  { row: 4, col: 8 }, // 16
  { row: 5, col: 8 }, // 17
  // Right arm top row moving right (18..23)
  { row: 6, col: 9 }, // 18
  { row: 6, col: 10 }, // 19
  { row: 6, col: 11 }, // 20
  { row: 6, col: 12 }, // 21: Star safe
  { row: 6, col: 13 }, // 22
  { row: 6, col: 14 }, // 23
  // Right bridge (24..25)
  { row: 7, col: 14 }, // 24
  { row: 8, col: 14 }, // 25
  // Right arm bottom row moving left (26..30)
  { row: 8, col: 13 }, // 26: Yellow start (safe)
  { row: 8, col: 12 }, // 27
  { row: 8, col: 11 }, // 28
  { row: 8, col: 10 }, // 29
  { row: 8, col: 9 }, // 30
  // Bottom arm right column moving down (31..36)
  { row: 9, col: 8 }, // 31
  { row: 10, col: 8 }, // 32
  { row: 11, col: 8 }, // 33
  { row: 12, col: 8 }, // 34: Star safe
  { row: 13, col: 8 }, // 35
  { row: 14, col: 8 }, // 36
  // Bottom bridge (37..38)
  { row: 14, col: 7 }, // 37
  { row: 14, col: 6 }, // 38
  // Bottom arm left column moving up (39..43)
  { row: 13, col: 6 }, // 39: Blue start (safe)
  { row: 12, col: 6 }, // 40
  { row: 11, col: 6 }, // 41
  { row: 10, col: 6 }, // 42
  { row: 9, col: 6 }, // 43
  // Left arm bottom row moving left (44..49)
  { row: 8, col: 5 }, // 44
  { row: 8, col: 4 }, // 45
  { row: 8, col: 3 }, // 46
  { row: 8, col: 2 }, // 47: Star safe
  { row: 8, col: 1 }, // 48
  { row: 8, col: 0 }, // 49
  // Left bridge (50..51)
  { row: 7, col: 0 }, // 50
  { row: 6, col: 0 }, // 51
];

export const SAFE_TRACK_INDICES = new Set<number>([0, 8, 13, 21, 26, 34, 39, 47]);
export const START_TRACK_INDICES: Record<number, PlayerColor> = {
  0: 'red',
  13: 'green',
  26: 'yellow',
  39: 'blue',
};

// Home stretch (progress 51..55) + final center triangle (progress 56)
export const HOME_STRETCH_COORDS: Record<PlayerColor, GridCoord[]> = {
  red: [
    { row: 7, col: 1 },
    { row: 7, col: 2 },
    { row: 7, col: 3 },
    { row: 7, col: 4 },
    { row: 7, col: 5 },
    { row: 7, col: 6.15 },
  ],
  green: [
    { row: 1, col: 7 },
    { row: 2, col: 7 },
    { row: 3, col: 7 },
    { row: 4, col: 7 },
    { row: 5, col: 7 },
    { row: 6.15, col: 7 },
  ],
  yellow: [
    { row: 7, col: 13 },
    { row: 7, col: 12 },
    { row: 7, col: 11 },
    { row: 7, col: 10 },
    { row: 7, col: 9 },
    { row: 7, col: 7.85 },
  ],
  blue: [
    { row: 13, col: 7 },
    { row: 12, col: 7 },
    { row: 11, col: 7 },
    { row: 10, col: 7 },
    { row: 9, col: 7 },
    { row: 7.85, col: 7 },
  ],
};

// 4 token slots inside each 6x6 yard (centered in fractional grid coords)
export const YARD_TOKEN_COORDS: Record<PlayerColor, GridCoord[]> = {
  red: [
    { row: 1.75, col: 1.75 },
    { row: 1.75, col: 3.25 },
    { row: 3.25, col: 1.75 },
    { row: 3.25, col: 3.25 },
  ],
  green: [
    { row: 1.75, col: 10.75 },
    { row: 1.75, col: 12.25 },
    { row: 3.25, col: 10.75 },
    { row: 3.25, col: 12.25 },
  ],
  yellow: [
    { row: 10.75, col: 10.75 },
    { row: 10.75, col: 12.25 },
    { row: 12.25, col: 10.75 },
    { row: 12.25, col: 12.25 },
  ],
  blue: [
    { row: 10.75, col: 1.75 },
    { row: 10.75, col: 3.25 },
    { row: 12.25, col: 1.75 },
    { row: 12.25, col: 3.25 },
  ],
};

export function getGlobalTrackIndex(color: PlayerColor, progress: number): number | null {
  if (progress < 0 || progress > 50) return null;
  return (START_OFFSET[color] + progress) % 52;
}

export function getTokenBoardCoord(color: PlayerColor, tokenId: number, progress: number): GridCoord {
  if (progress < 0) {
    return YARD_TOKEN_COORDS[color][tokenId];
  }
  if (progress <= 50) {
    const idx = getGlobalTrackIndex(color, progress)!;
    return MAIN_TRACK_COORDS[idx];
  }
  const homeIdx = Math.min(progress - 51, 5);
  return HOME_STRETCH_COORDS[color][homeIdx];
}

export const PLAYER_THEME: Record<
  PlayerColor,
  { label: string; fill: string; ring: string; light: string; text: string; glow: string }
> = {
  red: {
    label: 'Crimson',
    fill: '#C83E4D',
    ring: '#F4A3AB',
    light: '#47151C',
    text: '#FCA5A5',
    glow: 'rgba(200, 62, 77, 0.45)',
  },
  green: {
    label: 'Emerald',
    fill: '#2E8B57',
    ring: '#8BE2B0',
    light: '#113522',
    text: '#86EFAC',
    glow: 'rgba(46, 139, 87, 0.45)',
  },
  yellow: {
    label: 'Amber',
    fill: '#D99B26',
    ring: '#FDE68A',
    light: '#45300A',
    text: '#FCD34D',
    glow: 'rgba(217, 155, 38, 0.45)',
  },
  blue: {
    label: 'Sapphire',
    fill: '#2B6CB0',
    ring: '#93C5FD',
    light: '#112A46',
    text: '#93C5FD',
    glow: 'rgba(43, 108, 176, 0.45)',
  },
};
