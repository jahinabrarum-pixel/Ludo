import { getGlobalTrackIndex, SAFE_TRACK_INDICES } from './boardGeometry';
import {
  AvatarId,
  GameMode,
  GameState,
  LegalMove,
  MoveEvent,
  PlayerColor,
  PlayerSlot,
  TokenState,
} from './types';

export const MODE_COLORS: Record<GameMode, PlayerColor[]> = {
  '2p': ['red', 'yellow'],
  '4p': ['red', 'green', 'yellow', 'blue'],
};

export function createInitialTokens(color: PlayerColor): TokenState[] {
  return [0, 1, 2, 3].map((id) => ({
    id,
    color,
    progress: -1,
  }));
}

export function createPlayerSlot(params: {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  color: PlayerColor;
  isBot?: boolean;
  isReady?: boolean;
}): PlayerSlot {
  return {
    uid: params.uid,
    displayName: params.displayName,
    avatarId: params.avatarId,
    color: params.color,
    isBot: Boolean(params.isBot),
    isReady: Boolean(params.isReady),
    connected: true,
    lastSeenAt: Date.now(),
    tokens: createInitialTokens(params.color),
    captures: 0,
    finishedCount: 0,
  };
}

export function createInitialGameState(params: {
  roomCode: string;
  mode: GameMode;
  players: PlayerSlot[];
  turnTimeoutSec?: number;
  now?: number;
}): GameState {
  const now = params.now ?? Date.now();
  const timeout = params.turnTimeoutSec ?? 30;
  return {
    roomCode: params.roomCode,
    mode: params.mode,
    status: 'lobby',
    phase: 'awaiting_roll',
    players: params.players,
    activePlayerIndex: 0,
    diceValue: null,
    consecutiveSixes: 0,
    legalMoves: [],
    turnNumber: 1,
    turnDeadlineAt: now + timeout * 1000,
    turnTimeoutSec: timeout,
    winnerColor: null,
    winnerUid: null,
    winnerName: null,
    isDraw: false,
    drawVotes: [],
    startedAt: null,
    endedAt: null,
    version: 1,
    lastEvent: null,
    eventLog: [],
  };
}

export function startGame(state: GameState, now: number = Date.now()): GameState {
  if (state.status !== 'lobby') {
    throw new Error('Game has already started.');
  }
  const requiredCount = state.mode === '2p' ? 2 : 4;
  if (state.players.length !== requiredCount) {
    throw new Error(`Requires ${requiredCount} players to start.`);
  }
  const unready = state.players.find((p) => !p.isBot && !p.isReady);
  if (unready) {
    throw new Error(`${unready.displayName} is not ready yet.`);
  }

  const nextPlayers = state.players.map((p) => ({
    ...p,
    tokens: createInitialTokens(p.color),
    captures: 0,
    finishedCount: 0,
    rank: undefined,
  }));

  const startEvt: MoveEvent = {
    seq: state.eventLog.length + 1,
    playerUid: nextPlayers[0].uid,
    playerName: nextPlayers[0].displayName,
    color: nextPlayers[0].color,
    type: 'roll',
    message: `Match begun. ${nextPlayers[0].displayName} rolls first.`,
    timestamp: now,
  };

  return {
    ...state,
    status: 'playing',
    phase: 'awaiting_roll',
    players: nextPlayers,
    activePlayerIndex: 0,
    diceValue: null,
    consecutiveSixes: 0,
    legalMoves: [],
    turnNumber: 1,
    turnDeadlineAt: now + state.turnTimeoutSec * 1000,
    startedAt: now,
    endedAt: null,
    version: state.version + 1,
    lastEvent: startEvt,
    eventLog: [startEvt],
  };
}

export function getLegalMoves(state: GameState, color: PlayerColor, diceValue: number): LegalMove[] {
  if (diceValue < 1 || diceValue > 6) return [];
  const player = state.players.find((p) => p.color === color);
  if (!player) return [];

  const moves: LegalMove[] = [];
  for (const token of player.tokens) {
    if (token.progress === 56) continue;

    if (token.progress === -1) {
      if (diceValue === 6) {
        moves.push({
          tokenId: token.id,
          fromProgress: -1,
          toProgress: 0,
          isDeploy: true,
          isHomeFinish: false,
          capturedTokens: [],
        });
      }
      continue;
    }

    const toProgress = token.progress + diceValue;
    if (toProgress > 56) continue;

    const capturedTokens: Array<{ color: PlayerColor; tokenId: number }> = [];
    if (toProgress <= 50) {
      const targetGlobal = getGlobalTrackIndex(color, toProgress);
      if (targetGlobal !== null && !SAFE_TRACK_INDICES.has(targetGlobal)) {
        for (const opp of state.players) {
          if (opp.color === color) continue;
          for (const oppToken of opp.tokens) {
            if (oppToken.progress >= 0 && oppToken.progress <= 50) {
              const oppGlobal = getGlobalTrackIndex(opp.color, oppToken.progress);
              if (oppGlobal === targetGlobal) {
                capturedTokens.push({ color: opp.color, tokenId: oppToken.id });
              }
            }
          }
        }
      }
    }

    moves.push({
      tokenId: token.id,
      fromProgress: token.progress,
      toProgress,
      isDeploy: false,
      isHomeFinish: toProgress === 56,
      capturedTokens,
    });
  }

  return moves;
}

function appendEvent(log: MoveEvent[], evt: MoveEvent): MoveEvent[] {
  const next = [...log, evt];
  return next.length > 40 ? next.slice(next.length - 40) : next;
}

function advanceTurn(
  state: GameState,
  event: MoveEvent,
  now: number,
  resetDice: boolean = false
): GameState {
  const nextIdx = (state.activePlayerIndex + 1) % state.players.length;
  return {
    ...state,
    phase: 'awaiting_roll',
    activePlayerIndex: nextIdx,
    diceValue: resetDice ? null : state.diceValue,
    consecutiveSixes: 0,
    legalMoves: [],
    turnNumber: state.turnNumber + 1,
    turnDeadlineAt: now + state.turnTimeoutSec * 1000,
    version: state.version + 1,
    lastEvent: event,
    eventLog: appendEvent(state.eventLog, event),
  };
}

export function applyDiceRoll(
  state: GameState,
  playerUid: string,
  diceValue: number,
  now: number = Date.now()
): GameState {
  if (state.status !== 'playing' || state.phase !== 'awaiting_roll') {
    throw new Error('Cannot roll dice right now.');
  }
  const activePlayer = state.players[state.activePlayerIndex];
  if (!activePlayer || activePlayer.uid !== playerUid) {
    throw new Error('It is not your turn.');
  }
  if (diceValue < 1 || diceValue > 6 || !Number.isInteger(diceValue)) {
    throw new Error('Invalid dice value.');
  }

  const nextSixes = diceValue === 6 ? state.consecutiveSixes + 1 : 0;

  // Rule: Three consecutive 6s forfeits turn immediately
  if (nextSixes >= 3) {
    const evt: MoveEvent = {
      seq: state.eventLog.length + 1,
      playerUid: activePlayer.uid,
      playerName: activePlayer.displayName,
      color: activePlayer.color,
      type: 'triple_six_forfeit',
      diceValue,
      message: `${activePlayer.displayName} rolled three 6s in a row — turn forfeited.`,
      timestamp: now,
    };
    return advanceTurn(
      {
        ...state,
        diceValue,
      },
      evt,
      now,
      false
    );
  }

  const legalMoves = getLegalMoves(state, activePlayer.color, diceValue);
  if (legalMoves.length === 0) {
    const evt: MoveEvent = {
      seq: state.eventLog.length + 1,
      playerUid: activePlayer.uid,
      playerName: activePlayer.displayName,
      color: activePlayer.color,
      type: 'no_moves',
      diceValue,
      message: `${activePlayer.displayName} rolled ${diceValue} — no legal moves.`,
      timestamp: now,
    };
    return advanceTurn(
      {
        ...state,
        diceValue,
      },
      evt,
      now,
      false
    );
  }

  const evt: MoveEvent = {
    seq: state.eventLog.length + 1,
    playerUid: activePlayer.uid,
    playerName: activePlayer.displayName,
    color: activePlayer.color,
    type: 'roll',
    diceValue,
    message: `${activePlayer.displayName} rolled a ${diceValue}.`,
    timestamp: now,
  };

  return {
    ...state,
    phase: 'awaiting_move',
    diceValue,
    consecutiveSixes: nextSixes,
    legalMoves,
    turnDeadlineAt: now + state.turnTimeoutSec * 1000,
    version: state.version + 1,
    lastEvent: evt,
    eventLog: appendEvent(state.eventLog, evt),
  };
}

function computeRankings(players: PlayerSlot[], winnerColor: PlayerColor | null): PlayerSlot[] {
  const scored = players.map((p) => {
    const totalProgress = p.tokens.reduce((acc, t) => acc + Math.max(0, t.progress), 0);
    const isWinner = p.color === winnerColor ? 1 : 0;
    return { p, score: isWinner * 10000 + p.finishedCount * 1000 + totalProgress };
  });
  scored.sort((a, b) => b.score - a.score);
  return players.map((p) => {
    const idx = scored.findIndex((s) => s.p.uid === p.uid);
    return { ...p, rank: idx + 1 };
  });
}

export function applyTokenMove(
  state: GameState,
  playerUid: string,
  tokenId: number,
  now: number = Date.now()
): GameState {
  if (state.status !== 'playing' || state.phase !== 'awaiting_move') {
    throw new Error('No move expected right now.');
  }
  const activePlayer = state.players[state.activePlayerIndex];
  if (!activePlayer || activePlayer.uid !== playerUid) {
    throw new Error('It is not your turn.');
  }

  const chosen = state.legalMoves.find((m) => m.tokenId === tokenId);
  if (!chosen) {
    throw new Error('Illegal token move.');
  }

  const capturedSet = new Set(chosen.capturedTokens.map((c) => `${c.color}:${c.tokenId}`));

  let nextPlayers = state.players.map((p) => {
    if (p.color === activePlayer.color) {
      const updatedTokens = p.tokens.map((t) =>
        t.id === tokenId ? { ...t, progress: chosen.toProgress } : t
      );
      const finishedCount = updatedTokens.filter((t) => t.progress === 56).length;
      return {
        ...p,
        tokens: updatedTokens,
        captures: p.captures + chosen.capturedTokens.length,
        finishedCount,
      };
    }

    if (chosen.capturedTokens.length > 0) {
      const updatedTokens = p.tokens.map((t) =>
        capturedSet.has(`${p.color}:${t.id}`) ? { ...t, progress: -1 } : t
      );
      return {
        ...p,
        tokens: updatedTokens,
      };
    }

    return p;
  });

  const movedActive = nextPlayers[state.activePlayerIndex];

  // Check Victory: all 4 tokens at progress === 56
  if (movedActive.finishedCount === 4) {
    nextPlayers = computeRankings(nextPlayers, movedActive.color);
    const winEvt: MoveEvent = {
      seq: state.eventLog.length + 1,
      playerUid: movedActive.uid,
      playerName: movedActive.displayName,
      color: movedActive.color,
      type: 'win',
      diceValue: state.diceValue ?? undefined,
      tokenId,
      fromProgress: chosen.fromProgress,
      toProgress: chosen.toProgress,
      captured: chosen.capturedTokens,
      message: `${movedActive.displayName} brought all 4 tokens home and won the match!`,
      timestamp: now,
    };

    return {
      ...state,
      status: 'finished',
      phase: 'finished',
      players: nextPlayers,
      legalMoves: [],
      winnerColor: movedActive.color,
      winnerUid: movedActive.uid,
      winnerName: movedActive.displayName,
      endedAt: now,
      version: state.version + 1,
      lastEvent: winEvt,
      eventLog: appendEvent(state.eventLog, winEvt),
    };
  }

  // Determine bonus turn (rolled 6, captured opponent, or reached home)
  const rolledSix = state.diceValue === 6;
  const didCapture = chosen.capturedTokens.length > 0;
  const reachedHome = chosen.isHomeFinish;
  const grantBonusTurn = rolledSix || didCapture || reachedHome;

  let evtType: MoveEvent['type'] = 'move';
  let evtMsg = `${movedActive.displayName} moved token #${tokenId + 1}.`;
  if (didCapture) {
    evtType = 'capture';
    const capCount = chosen.capturedTokens.length;
    evtMsg =
      capCount > 1
        ? `${movedActive.displayName} captured ${capCount} opponent tokens and earned a bonus roll!`
        : `${movedActive.displayName} captured an opponent token and earned a bonus roll!`;
  } else if (reachedHome) {
    evtType = 'home';
    evtMsg = `${movedActive.displayName} reached Home and earned a bonus roll!`;
  } else if (chosen.isDeploy) {
    evtMsg = `${movedActive.displayName} deployed a token onto the board.`;
  }

  const moveEvt: MoveEvent = {
    seq: state.eventLog.length + 1,
    playerUid: movedActive.uid,
    playerName: movedActive.displayName,
    color: movedActive.color,
    type: evtType,
    diceValue: state.diceValue ?? undefined,
    tokenId,
    fromProgress: chosen.fromProgress,
    toProgress: chosen.toProgress,
    captured: chosen.capturedTokens,
    message: evtMsg,
    timestamp: now,
  };

  if (grantBonusTurn) {
    return {
      ...state,
      phase: 'awaiting_roll',
      players: nextPlayers,
      legalMoves: [],
      // Keep consecutiveSixes only if rolledSix, else reset to 0
      consecutiveSixes: rolledSix ? state.consecutiveSixes : 0,
      turnDeadlineAt: now + state.turnTimeoutSec * 1000,
      version: state.version + 1,
      lastEvent: moveEvt,
      eventLog: appendEvent(state.eventLog, moveEvt),
    };
  }

  return advanceTurn(
    {
      ...state,
      players: nextPlayers,
    },
    moveEvt,
    now,
    false
  );
}

export function chooseBestBotMove(state: GameState, botColor: PlayerColor): number | null {
  if (state.legalMoves.length === 0) return null;
  let bestMove = state.legalMoves[0];
  let bestScore = -Infinity;

  for (const move of state.legalMoves) {
    let score = 0;
    if (move.isHomeFinish) score += 200;
    if (move.capturedTokens.length > 0) score += 160 * move.capturedTokens.length;
    if (move.isDeploy) score += 95;
    if (move.toProgress >= 51) score += 75; // Safe inside home column
    if (move.toProgress <= 50) {
      const targetGlobal = getGlobalTrackIndex(botColor, move.toProgress);
      if (targetGlobal !== null && SAFE_TRACK_INDICES.has(targetGlobal)) {
        score += 55;
      }
      // Escape danger if currently on an unsafe square near opponent
      if (move.fromProgress >= 0 && move.fromProgress <= 50) {
        const fromGlobal = getGlobalTrackIndex(botColor, move.fromProgress);
        if (fromGlobal !== null && !SAFE_TRACK_INDICES.has(fromGlobal)) {
          score += 20;
        }
      }
    }
    score += move.toProgress * 0.8;

    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
  }

  return bestMove.tokenId;
}

export function forfeitPlayer(state: GameState, playerUid: string, reason: 'forfeit' | 'disconnect', now: number = Date.now()): GameState {
  if (state.status !== 'playing') return state;
  const leaver = state.players.find((p) => p.uid === playerUid);
  if (!leaver) return state;

  const remainingConnected = state.players.filter((p) => p.uid !== playerUid && p.connected);
  const remainingHumans = remainingConnected.filter((p) => !p.isBot);

  // Finish the match if no connected humans remain (e.g. 1P vs bots or last human left) or <= 1 total player left
  if (remainingHumans.length === 0 || remainingConnected.length <= 1) {
    const winner =
      remainingHumans[0] ??
      remainingConnected[0] ??
      state.players.find((p) => p.uid !== playerUid) ??
      leaver;
    const updatedPlayers = state.players.map((p) =>
      p.uid === playerUid ? { ...p, connected: false } : p
    );
    const ranked = computeRankings(updatedPlayers, winner.color);
    const evt: MoveEvent = {
      seq: state.eventLog.length + 1,
      playerUid: leaver.uid,
      playerName: leaver.displayName,
      color: leaver.color,
      type: 'forfeit',
      message:
        reason === 'disconnect'
          ? `${leaver.displayName} disconnected. ${winner.displayName} wins!`
          : `${leaver.displayName} resigned. ${winner.displayName} wins!`,
      timestamp: now,
    };

    return {
      ...state,
      status: 'finished',
      phase: 'finished',
      players: ranked,
      legalMoves: [],
      winnerColor: winner.color,
      winnerUid: winner.uid,
      winnerName: winner.displayName,
      endedAt: now,
      version: state.version + 1,
      lastEvent: evt,
      eventLog: appendEvent(state.eventLog, evt),
    };
  }

  // In a multi-human 4P game with >0 humans still left, convert leaver into an AI steward
  const updatedPlayers = state.players.map((p) =>
    p.uid === playerUid ? { ...p, isBot: true, connected: false } : p
  );
  const evt: MoveEvent = {
    seq: state.eventLog.length + 1,
    playerUid: leaver.uid,
    playerName: leaver.displayName,
    color: leaver.color,
    type: 'forfeit',
    message: `${leaver.displayName} left the match — AI steward took over their seat.`,
    timestamp: now,
  };

  return {
    ...state,
    players: updatedPlayers,
    version: state.version + 1,
    lastEvent: evt,
    eventLog: appendEvent(state.eventLog, evt),
  };
}

export function voteForDraw(state: GameState, playerUid: string, now: number = Date.now()): GameState {
  if (state.status !== 'playing') return state;
  const humanPlayers = state.players.filter((p) => !p.isBot && p.connected);
  if (!humanPlayers.some((p) => p.uid === playerUid)) return state;

  const drawVotes = state.drawVotes.includes(playerUid)
    ? state.drawVotes
    : [...state.drawVotes, playerUid];

  const allAgreed = humanPlayers.every((p) => drawVotes.includes(p.uid));
  if (!allAgreed) {
    return {
      ...state,
      drawVotes,
      version: state.version + 1,
    };
  }

  const drawEvt: MoveEvent = {
    seq: state.eventLog.length + 1,
    playerUid,
    playerName: humanPlayers.find((p) => p.uid === playerUid)?.displayName ?? 'Player',
    color: humanPlayers[0].color,
    type: 'draw',
    message: 'All players agreed to a mutual draw.',
    timestamp: now,
  };

  return {
    ...state,
    status: 'finished',
    phase: 'finished',
    isDraw: true,
    drawVotes,
    legalMoves: [],
    players: computeRankings(state.players, null),
    endedAt: now,
    version: state.version + 1,
    lastEvent: drawEvt,
    eventLog: appendEvent(state.eventLog, drawEvt),
  };
}
