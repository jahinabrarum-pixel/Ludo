export type PlayerColor = 'red' | 'green' | 'yellow' | 'blue';
export type GameMode = '2p' | '4p';
export type AvatarId = 'crown' | 'falcon' | 'lion' | 'griffin' | 'lotus' | 'compass';

export interface TokenState {
  id: number; // 0..3
  color: PlayerColor;
  progress: number; // -1 = base, 0..50 = main track, 51..55 = home stretch, 56 = home finished
}

export interface PlayerSlot {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  color: PlayerColor;
  isBot: boolean;
  isReady: boolean;
  connected: boolean;
  lastSeenAt: number;
  tokens: TokenState[];
  captures: number;
  finishedCount: number;
  rank?: number;
}

export type TurnPhase = 'awaiting_roll' | 'awaiting_move' | 'finished';

export interface LegalMove {
  tokenId: number;
  fromProgress: number;
  toProgress: number;
  isDeploy: boolean;
  isHomeFinish: boolean;
  capturedTokens: Array<{ color: PlayerColor; tokenId: number }>;
}

export interface MoveEvent {
  seq: number;
  playerUid: string;
  playerName: string;
  color: PlayerColor;
  type: 'roll' | 'move' | 'triple_six_forfeit' | 'no_moves' | 'capture' | 'home' | 'win' | 'forfeit' | 'draw' | 'timeout';
  diceValue?: number;
  tokenId?: number;
  fromProgress?: number;
  toProgress?: number;
  captured?: Array<{ color: PlayerColor; tokenId: number }>;
  message: string;
  timestamp: number;
}

export interface GameState {
  roomCode: string;
  mode: GameMode;
  status: 'lobby' | 'playing' | 'finished';
  phase: TurnPhase;
  players: PlayerSlot[];
  activePlayerIndex: number;
  diceValue: number | null;
  consecutiveSixes: number;
  legalMoves: LegalMove[];
  turnNumber: number;
  turnDeadlineAt: number;
  turnTimeoutSec: number;
  winnerColor: PlayerColor | null;
  winnerUid: string | null;
  winnerName: string | null;
  isDraw: boolean;
  drawVotes: string[];
  startedAt: number | null;
  endedAt: number | null;
  version: number; // Monotonic version to prevent stale/duplicate actions
  lastEvent: MoveEvent | null;
  eventLog: MoveEvent[];
}

export interface ChatMessage {
  id: string;
  roomCode: string;
  senderUid: string;
  senderName: string;
  senderColor?: PlayerColor;
  senderAvatar: AvatarId;
  text: string;
  isSystem?: boolean;
  reactions: Record<string, string[]>; // emoji -> array of uids
  timestamp: number;
}

export interface RoomSummary {
  roomCode: string;
  name: string;
  mode: GameMode;
  isPrivate: boolean;
  hostUid: string;
  hostName: string;
  status: 'lobby' | 'playing' | 'finished';
  playerCount: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  createdAt: number;
}

export interface UserPreferences {
  soundEnabled: boolean;
  musicEnabled: boolean;
  animationSpeed: 'normal' | 'fast';
}

export interface PublicPlayerProfile {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  wins: number;
  losses: number;
  matchesPlayed: number;
  captures: number;
  elo: number;
}

export interface MatchHistoryItem {
  matchId: string;
  roomCode: string;
  mode: GameMode;
  winnerUid: string;
  winnerName: string;
  participantUids: string[];
  playerSummaries: Array<{
    uid: string;
    displayName: string;
    color: PlayerColor;
    captures: number;
    finishedCount: number;
    rank: number;
  }>;
  durationSec: number;
  totalTurns: number;
  createdAt: number;
}
