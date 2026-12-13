import crypto from 'node:crypto';
import {
  applyDiceRoll,
  applyTokenMove,
  chooseBestBotMove,
  createInitialGameState,
  createPlayerSlot,
  forfeitPlayer,
  MODE_COLORS,
  startGame,
  voteForDraw,
} from './engine/ludoEngine.js';
import {
  AvatarId,
  ChatMessage,
  GameMode,
  GameState,
  PlayerSlot,
  RoomSummary,
  TokenState,
} from './engine/types.js';
import { RtdbStore } from './rtdbStore.js';

export interface AuthUser {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  isGuest: boolean;
}

export interface RoomMeta {
  roomCode: string;
  name: string;
  mode: GameMode;
  isPrivate: boolean;
  hostUid: string;
  createdAt: number;
  lastActivityAt: number;
}

export interface RtdbPresenceEntry {
  connected: boolean;
  lastSeenAt: number;
}

export interface RtdbRoomRecord {
  meta: RoomMeta;
  state: GameState;
  members: Record<string, boolean>;
  presence?: Record<string, RtdbPresenceEntry>;
}

export interface QueueEntry {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  isGuest: boolean;
  joinedAt: number;
}

export interface RoomPayload {
  roomCode: string;
  name: string;
  isPrivate: boolean;
  hostUid: string;
  state: GameState;
  chat: ChatMessage[];
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['Vesper (AI)', 'Orion (AI)', 'Cyrus (AI)', 'Nadia (AI)'];
const BOT_AVATARS: AvatarId[] = ['falcon', 'lion', 'griffin', 'lotus'];
const ALLOWED_REACTIONS = new Set(['👍', '🔥', '👏', '🎲', '👑', '😅']);

export function normalizeGameState(raw: GameState): GameState {
  const players: PlayerSlot[] = Array.isArray(raw.players)
    ? raw.players.map((p) => {
        const tokens: TokenState[] = [0, 1, 2, 3].map((id) => {
          const found = Array.isArray(p.tokens) ? p.tokens.find((t) => t && t.id === id) : undefined;
          return {
            id,
            color: found?.color ?? p.color,
            progress: typeof found?.progress === 'number' ? found.progress : -1,
          };
        });
        return {
          ...p,
          tokens,
          captures: typeof p.captures === 'number' ? p.captures : 0,
          finishedCount: typeof p.finishedCount === 'number' ? p.finishedCount : 0,
        };
      })
    : [];

  return {
    ...raw,
    players,
    diceValue: raw.diceValue ?? null,
    consecutiveSixes: raw.consecutiveSixes ?? 0,
    legalMoves: Array.isArray(raw.legalMoves) ? raw.legalMoves : [],
    winnerColor: raw.winnerColor ?? null,
    winnerUid: raw.winnerUid ?? null,
    winnerName: raw.winnerName ?? null,
    isDraw: Boolean(raw.isDraw),
    drawVotes: Array.isArray(raw.drawVotes) ? raw.drawVotes : [],
    startedAt: raw.startedAt ?? null,
    endedAt: raw.endedAt ?? null,
    lastEvent: raw.lastEvent ?? null,
    eventLog: Array.isArray(raw.eventLog) ? raw.eventLog : [],
  };
}

export function normalizeChatMessage(raw: ChatMessage): ChatMessage {
  const reactions: Record<string, string[]> = {};
  if (raw.reactions && typeof raw.reactions === 'object') {
    for (const [emoji, val] of Object.entries(raw.reactions)) {
      if (Array.isArray(val)) {
        reactions[emoji] = val.filter((v): v is string => typeof v === 'string');
      } else if (val && typeof val === 'object') {
        reactions[emoji] = Object.keys(val).filter((k) => Boolean((val as Record<string, unknown>)[k]));
      }
    }
  }
  return {
    ...raw,
    reactions,
  };
}

function buildPublicSummary(room: RtdbRoomRecord): RoomSummary {
  const state = normalizeGameState(room.state);
  const host = state.players.find((p) => p.uid === room.meta.hostUid);
  return {
    roomCode: room.meta.roomCode,
    name: room.meta.name,
    mode: room.meta.mode,
    isPrivate: room.meta.isPrivate,
    hostUid: room.meta.hostUid,
    hostName: host?.displayName ?? 'Host',
    status: state.status,
    playerCount: state.players.length,
    maxPlayers: room.meta.mode === '2p' ? 2 : 4,
    turnTimeoutSec: state.turnTimeoutSec,
    createdAt: room.meta.createdAt,
  };
}

export class LudoRoomService {
  constructor(
    private db: RtdbStore,
    private onMatchFinished?: (state: GameState) => Promise<void>
  ) {}

  private async generateRoomCode(): Promise<string> {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
      }
      const existing = await this.db.get(`/rooms/${code}/meta`);
      if (!existing) return code;
    }
    return `LV${crypto.randomInt(1000, 9999)}`;
  }

  private async prepareUserForRoomSwitch(uid: string, targetRoomCode?: string): Promise<void> {
    const active = await this.db.get<{ roomCode: string; status: string }>(`/userRooms/${uid}`);
    if (!active || !active.roomCode || active.roomCode === targetRoomCode) return;

    const prevRoom = await this.db.get<RtdbRoomRecord>(`/rooms/${active.roomCode}`);
    if (!prevRoom || !prevRoom.state) {
      await this.db.remove(`/userRooms/${uid}`);
      return;
    }

    const prevState = normalizeGameState(prevRoom.state);
    if (prevState.status === 'playing') {
      throw new Error('You already have an active match in progress. Rejoin or resign first.');
    }

    await this.leaveRoom(uid, active.roomCode);
  }

  private async appendChatMessage(roomCode: string, message: ChatMessage): Promise<void> {
    await this.db.set(`/chat/${roomCode}/${message.id}`, message);
    const allChat = await this.db.get<Record<string, ChatMessage>>(`/chat/${roomCode}`);
    if (allChat) {
      const entries = Object.values(allChat).sort((a, b) => a.timestamp - b.timestamp);
      if (entries.length > 80) {
        const toDelete = entries.slice(0, entries.length - 80);
        const updates: Record<string, null> = {};
        for (const item of toDelete) {
          updates[item.id] = null;
        }
        await this.db.update(`/chat/${roomCode}`, updates);
      }
    }
  }

  private createSystemChat(roomCode: string, text: string, now = Date.now()): ChatMessage {
    return {
      id: `${now}_${crypto.randomUUID().slice(0, 8)}`,
      roomCode,
      senderUid: 'system',
      senderName: 'LudoVerse Steward',
      senderAvatar: 'crown',
      text,
      isSystem: true,
      reactions: {},
      timestamp: now,
    };
  }

  private async buildRoomPayload(roomCode: string, room: RtdbRoomRecord): Promise<RoomPayload> {
    const rawChat = await this.db.get<Record<string, ChatMessage>>(`/chat/${roomCode}`);
    const chat = rawChat
      ? Object.values(rawChat)
          .map(normalizeChatMessage)
          .sort((a, b) => a.timestamp - b.timestamp)
      : [];
    return {
      roomCode,
      name: room.meta.name,
      isPrivate: room.meta.isPrivate,
      hostUid: room.meta.hostUid,
      state: normalizeGameState(room.state),
      chat,
    };
  }

  private async syncPublicRoomEntry(room: RtdbRoomRecord): Promise<void> {
    const state = normalizeGameState(room.state);
    const maxPlayers = room.meta.mode === '2p' ? 2 : 4;
    if (!room.meta.isPrivate && state.status === 'lobby' && state.players.length < maxPlayers) {
      await this.db.set(`/publicRooms/${room.meta.roomCode}`, buildPublicSummary(room));
    } else {
      await this.db.remove(`/publicRooms/${room.meta.roomCode}`);
    }
  }

  private async finalizeMatchSideEffects(
    roomCode: string,
    state: GameState,
    excludeUid?: string
  ): Promise<void> {
    const updates: Record<string, unknown> = {
      [`/publicRooms/${roomCode}`]: null,
    };
    for (const p of state.players) {
      if (!p.isBot && p.uid !== excludeUid) {
        updates[`/userRooms/${p.uid}`] = {
          roomCode,
          status: 'finished',
          updatedAt: Date.now(),
        };
      }
    }
    await this.db.update('/', updates);
    if (this.onMatchFinished) {
      await this.onMatchFinished(state).catch(() => {});
    }
  }

  public async listPublicRooms(): Promise<{ rooms: RoomSummary[]; queues: Record<GameMode, number> }> {
    const [rawRooms, rawStats] = await Promise.all([
      this.db.get<Record<string, RoomSummary>>('/publicRooms'),
      this.db.get<Record<GameMode, number>>('/queueStats'),
    ]);
    const rooms = rawRooms
      ? Object.values(rawRooms)
          .filter((r) => r && r.status === 'lobby' && !r.isPrivate)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 20)
      : [];
    return {
      rooms,
      queues: {
        '2p': Number(rawStats?.['2p'] ?? 0),
        '4p': Number(rawStats?.['4p'] ?? 0),
      },
    };
  }

  public async createRoom(
    host: AuthUser,
    options: { name?: string; mode: GameMode; isPrivate: boolean; turnTimeoutSec?: number; withBots?: boolean }
  ): Promise<RoomPayload> {
    await this.prepareUserForRoomSwitch(host.uid);
    await this.leaveMatchmaking(host.uid);

    const roomCode = await this.generateRoomCode();
    const mode: GameMode = options.mode === '2p' ? '2p' : '4p';
    const colors = MODE_COLORS[mode];

    const hostSlot = createPlayerSlot({
      uid: host.uid,
      displayName: host.displayName,
      avatarId: host.avatarId,
      color: colors[0],
      isBot: false,
      isReady: Boolean(options.withBots),
    });

    const players: PlayerSlot[] = [hostSlot];
    if (options.withBots) {
      for (let i = 1; i < colors.length; i++) {
        players.push(
          createPlayerSlot({
            uid: `bot_${roomCode}_${i}`,
            displayName: BOT_NAMES[i - 1],
            avatarId: BOT_AVATARS[(i - 1) % BOT_AVATARS.length],
            color: colors[i],
            isBot: true,
            isReady: true,
          })
        );
      }
    }

    const cleanName =
      (options.name ?? `${host.displayName}'s Table`).trim().slice(0, 36) || `${host.displayName}'s Table`;
    const turnTimeout = Math.min(60, Math.max(15, Math.round(options.turnTimeoutSec ?? 30)));
    const now = Date.now();

    let state = createInitialGameState({
      roomCode,
      mode,
      players,
      turnTimeoutSec: turnTimeout,
      now,
    });
    if (options.withBots) {
      state = startGame(state, now);
    }

    const isPrivate = options.withBots ? true : Boolean(options.isPrivate);
    const roomRecord: RtdbRoomRecord = {
      meta: {
        roomCode,
        name: cleanName,
        mode,
        isPrivate,
        hostUid: host.uid,
        createdAt: now,
        lastActivityAt: now,
      },
      state,
      members: { [host.uid]: true },
      presence: {
        [host.uid]: { connected: true, lastSeenAt: now },
      },
    };

    const sysMsg = this.createSystemChat(
      roomCode,
      options.withBots
        ? 'Practice table ready. Roll the dice to begin!'
        : `Table ${roomCode} created. Invite friends using the room code or link.`,
      now
    );

    const updates: Record<string, unknown> = {
      [`/rooms/${roomCode}`]: roomRecord,
      [`/chat/${roomCode}/${sysMsg.id}`]: sysMsg,
      [`/userRooms/${host.uid}`]: {
        roomCode,
        status: state.status,
        updatedAt: now,
      },
    };
    if (!isPrivate && state.status === 'lobby') {
      updates[`/publicRooms/${roomCode}`] = buildPublicSummary(roomRecord);
    }
    await this.db.update('/', updates);

    return {
      roomCode,
      name: cleanName,
      isPrivate,
      hostUid: host.uid,
      state,
      chat: [sysMsg],
    };
  }

  public async joinRoom(user: AuthUser, rawCode: string): Promise<RoomPayload> {
    const roomCode = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,16}$/.test(roomCode)) {
      throw new Error('Please enter a valid room code.');
    }

    const existingCheck = await this.db.get<RtdbRoomRecord>(`/rooms/${roomCode}`);
    if (!existingCheck || !existingCheck.state) {
      throw new Error('Room not found or has expired.');
    }

    const alreadyMember = normalizeGameState(existingCheck.state).players.some((p) => p.uid === user.uid);
    if (!alreadyMember) {
      await this.prepareUserForRoomSwitch(user.uid, roomCode);
    }
    await this.leaveMatchmaking(user.uid);

    const txCtx: {
      error: string | null;
      joinedAsColor: string | null;
      reconnectedNotice: boolean;
    } = {
      error: null,
      joinedAsColor: null,
      reconnectedNotice: false,
    };
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txCtx.error = 'Room not found or has expired.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      const existingIdx = state.players.findIndex((p) => p.uid === user.uid);

      if (existingIdx !== -1) {
        const wasDisconnected = !state.players[existingIdx].connected;
        txCtx.reconnectedNotice = wasDisconnected;
        const nextPlayers = state.players.map((p, idx) =>
          idx === existingIdx
            ? {
                ...p,
                connected: true,
                isBot: false,
                displayName: user.displayName,
                avatarId: user.avatarId,
                lastSeenAt: now,
              }
            : p
        );
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          members: { ...(current.members ?? {}), [user.uid]: true },
          presence: {
            ...(current.presence ?? {}),
            [user.uid]: { connected: true, lastSeenAt: now },
          },
          state: {
            ...state,
            players: nextPlayers,
            version: state.version + 1,
          },
        };
      }

      if (state.status !== 'lobby') {
        txCtx.error = 'This match is already underway.';
        return undefined;
      }

      const colors = MODE_COLORS[current.meta.mode];
      if (state.players.length >= colors.length) {
        txCtx.error = 'This room is already full.';
        return undefined;
      }

      const taken = new Set(state.players.map((p) => p.color));
      const nextColor = colors.find((c) => !taken.has(c));
      if (!nextColor) {
        txCtx.error = 'No open seats remaining.';
        return undefined;
      }

      txCtx.joinedAsColor = nextColor;
      const newSlot = createPlayerSlot({
        uid: user.uid,
        displayName: user.displayName,
        avatarId: user.avatarId,
        color: nextColor,
        isBot: false,
        isReady: false,
      });

      return {
        ...current,
        meta: { ...current.meta, lastActivityAt: now },
        members: { ...(current.members ?? {}), [user.uid]: true },
        presence: {
          ...(current.presence ?? {}),
          [user.uid]: { connected: true, lastSeenAt: now },
        },
        state: {
          ...state,
          players: [...state.players, newSlot],
          version: state.version + 1,
        },
      };
    });

    if (txCtx.error) throw new Error(txCtx.error);
    if (!tx.committed || !tx.value) throw new Error('Unable to join room right now.');

    const updated = tx.value;
    await this.db.set(`/userRooms/${user.uid}`, {
      roomCode,
      status: updated.state.status,
      updatedAt: now,
    });
    await this.syncPublicRoomEntry(updated);

    if (txCtx.reconnectedNotice) {
      await this.appendChatMessage(
        roomCode,
        this.createSystemChat(roomCode, `${user.displayName} reconnected to the table.`, now)
      );
    } else if (txCtx.joinedAsColor) {
      await this.appendChatMessage(
        roomCode,
        this.createSystemChat(
          roomCode,
          `${user.displayName} joined as ${txCtx.joinedAsColor.toUpperCase()}.`,
          now
        )
      );
    }

    return this.buildRoomPayload(roomCode, updated);
  }

  public async setReady(uid: string, rawCode: string, ready: boolean): Promise<GameState> {
    const roomCode = rawCode.trim().toUpperCase();
    let txError: string | null = null;
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txError = 'Room not found.';
        return undefined;
      }
      if (!current.members?.[uid]) {
        txError = 'You are not a member of this room.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      if (state.status !== 'lobby') {
        txError = 'Match already started.';
        return undefined;
      }
      return {
        ...current,
        meta: { ...current.meta, lastActivityAt: now },
        state: {
          ...state,
          players: state.players.map((p) => (p.uid === uid ? { ...p, isReady: Boolean(ready) } : p)),
          version: state.version + 1,
        },
      };
    });

    if (txError) throw new Error(txError);
    if (!tx.committed || !tx.value) throw new Error('Failed to update ready state.');
    return normalizeGameState(tx.value.state);
  }

  public async startMatch(uid: string, rawCode: string): Promise<GameState> {
    const roomCode = rawCode.trim().toUpperCase();
    let txError: string | null = null;
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txError = 'Room not found.';
        return undefined;
      }
      if (!current.members?.[uid]) {
        txError = 'You are not a member of this room.';
        return undefined;
      }
      if (current.meta.hostUid !== uid) {
        txError = 'Only the host can start the match.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      try {
        const started = startGame(state, now);
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: started,
        };
      } catch (err) {
        txError = err instanceof Error ? err.message : 'Unable to start match.';
        return undefined;
      }
    });

    if (txError) throw new Error(txError);
    if (!tx.committed || !tx.value) throw new Error('Unable to start match.');

    const updates: Record<string, unknown> = {
      [`/publicRooms/${roomCode}`]: null,
    };
    for (const p of tx.value.state.players) {
      if (!p.isBot) {
        updates[`/userRooms/${p.uid}`] = { roomCode, status: 'playing', updatedAt: now };
      }
    }
    await this.db.update('/', updates);
    await this.appendChatMessage(
      roomCode,
      this.createSystemChat(roomCode, 'All players ready — match started!', now)
    );

    return normalizeGameState(tx.value.state);
  }

  public async fillBotsAndStart(uid: string, rawCode: string): Promise<GameState> {
    const roomCode = rawCode.trim().toUpperCase();
    let txError: string | null = null;
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txError = 'Room not found.';
        return undefined;
      }
      if (!current.members?.[uid]) {
        txError = 'You are not a member of this room.';
        return undefined;
      }
      if (current.meta.hostUid !== uid) {
        txError = 'Only the room host can add AI players or start the match.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      if (state.status !== 'lobby') {
        txError = 'Match already started.';
        return undefined;
      }

      const colors = MODE_COLORS[state.mode];
      const taken = new Set(state.players.map((p) => p.color));
      const addedPlayers = [...state.players];
      let botIdx = 0;
      for (const color of colors) {
        if (!taken.has(color)) {
          addedPlayers.push(
            createPlayerSlot({
              uid: `bot_${roomCode}_${botIdx}`,
              displayName: BOT_NAMES[botIdx % BOT_NAMES.length],
              avatarId: BOT_AVATARS[botIdx % BOT_AVATARS.length],
              color,
              isBot: true,
              isReady: true,
            })
          );
          botIdx++;
        }
      }
      const readyPlayers = addedPlayers.map((p) => (p.uid === uid ? { ...p, isReady: true } : p));
      try {
        const started = startGame({ ...state, players: readyPlayers }, now);
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: started,
        };
      } catch (err) {
        txError = err instanceof Error ? err.message : 'Unable to start match.';
        return undefined;
      }
    });

    if (txError) throw new Error(txError);
    if (!tx.committed || !tx.value) throw new Error('Unable to start match.');

    const updates: Record<string, unknown> = {
      [`/publicRooms/${roomCode}`]: null,
    };
    for (const p of tx.value.state.players) {
      if (!p.isBot) {
        updates[`/userRooms/${p.uid}`] = { roomCode, status: 'playing', updatedAt: now };
      }
    }
    await this.db.update('/', updates);
    await this.appendChatMessage(
      roomCode,
      this.createSystemChat(roomCode, 'Match started! May fortune favor the bold.', now)
    );

    return normalizeGameState(tx.value.state);
  }

  public async rollDice(uid: string, rawCode: string, expectedVersion?: number): Promise<GameState> {
    const roomCode = rawCode.trim().toUpperCase();
    let txError: string | null = null;
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txError = 'Room not found.';
        return undefined;
      }
      if (!current.members?.[uid]) {
        txError = 'You are not a member of this room.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      if (expectedVersion !== undefined && expectedVersion !== state.version) {
        txError = 'State already updated. Ignoring duplicate action.';
        return undefined;
      }
      const roll = crypto.randomInt(1, 7);
      try {
        const nextState = applyDiceRoll(state, uid, roll, now);
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: nextState,
        };
      } catch (err) {
        txError = err instanceof Error ? err.message : 'Cannot roll dice right now.';
        return undefined;
      }
    });

    if (txError) throw new Error(txError);
    if (!tx.committed || !tx.value) throw new Error('Concurrent update detected. Try again.');
    return normalizeGameState(tx.value.state);
  }

  public async moveToken(
    uid: string,
    rawCode: string,
    tokenId: number,
    expectedVersion?: number
  ): Promise<GameState> {
    const roomCode = rawCode.trim().toUpperCase();
    let txError: string | null = null;
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txError = 'Room not found.';
        return undefined;
      }
      if (!current.members?.[uid]) {
        txError = 'You are not a member of this room.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      if (expectedVersion !== undefined && expectedVersion !== state.version) {
        txError = 'State already updated. Ignoring duplicate action.';
        return undefined;
      }
      try {
        const nextState = applyTokenMove(state, uid, tokenId, now);
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: nextState,
        };
      } catch (err) {
        txError = err instanceof Error ? err.message : 'Illegal token move.';
        return undefined;
      }
    });

    if (txError) throw new Error(txError);
    if (!tx.committed || !tx.value) throw new Error('Concurrent update detected. Try again.');

    const nextState = normalizeGameState(tx.value.state);
    if (nextState.status === 'finished') {
      await this.finalizeMatchSideEffects(roomCode, nextState);
      await this.appendChatMessage(
        roomCode,
        this.createSystemChat(roomCode, `${nextState.winnerName ?? 'Winner'} wins the match!`, now)
      );
    }

    return nextState;
  }

  public async advanceBotTurn(
    requesterUid: string,
    rawCode: string,
    expectedVersion?: number
  ): Promise<GameState | null> {
    const roomCode = rawCode.trim().toUpperCase();
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state || !current.members?.[requesterUid]) {
        return undefined;
      }
      const state = normalizeGameState(current.state);
      if (state.status !== 'playing') return undefined;
      if (expectedVersion !== undefined && state.version !== expectedVersion) return undefined;

      const active = state.players[state.activePlayerIndex];
      if (!active || !active.isBot) return undefined;

      try {
        let nextState: GameState;
        if (state.phase === 'awaiting_roll') {
          const roll = crypto.randomInt(1, 7);
          nextState = applyDiceRoll(state, active.uid, roll, now);
        } else if (state.phase === 'awaiting_move') {
          const chosen = chooseBestBotMove(state, active.color);
          if (chosen === null) return undefined;
          nextState = applyTokenMove(state, active.uid, chosen, now);
        } else {
          return undefined;
        }
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: nextState,
        };
      } catch {
        return undefined;
      }
    });

    if (!tx.committed || !tx.value) return null;
    const nextState = normalizeGameState(tx.value.state);
    if (nextState.status === 'finished') {
      await this.finalizeMatchSideEffects(roomCode, nextState);
      await this.appendChatMessage(
        roomCode,
        this.createSystemChat(roomCode, `${nextState.winnerName ?? 'Winner'} wins the match!`, now)
      );
    }
    return nextState;
  }

  public async enforceTurnTimeout(
    requesterUid: string,
    rawCode: string,
    expectedVersion?: number
  ): Promise<GameState | null> {
    const roomCode = rawCode.trim().toUpperCase();
    const now = Date.now();

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state || !current.members?.[requesterUid]) return undefined;
      const state = normalizeGameState(current.state);
      if (state.status !== 'playing') return undefined;
      if (expectedVersion !== undefined && state.version !== expectedVersion) return undefined;
      if (now < state.turnDeadlineAt) return undefined;

      const active = state.players[state.activePlayerIndex];
      if (!active) return undefined;

      try {
        let nextState: GameState;
        if (state.phase === 'awaiting_roll') {
          const roll = crypto.randomInt(1, 7);
          nextState = applyDiceRoll(state, active.uid, roll, now);
        } else if (state.phase === 'awaiting_move' && state.legalMoves.length > 0) {
          const fallback = chooseBestBotMove(state, active.color) ?? state.legalMoves[0].tokenId;
          nextState = applyTokenMove(state, active.uid, fallback, now);
        } else {
          return undefined;
        }
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: nextState,
        };
      } catch {
        return undefined;
      }
    });

    if (!tx.committed || !tx.value) return null;
    const nextState = normalizeGameState(tx.value.state);
    if (nextState.status === 'finished') {
      await this.finalizeMatchSideEffects(roomCode, nextState);
    }
    return nextState;
  }

  public async voteDraw(uid: string, rawCode: string): Promise<GameState> {
    const roomCode = rawCode.trim().toUpperCase();
    let txError: string | null = null;
    const now = Date.now();
    let voterName = 'Player';

    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) {
        txError = 'Room not found.';
        return undefined;
      }
      if (!current.members?.[uid]) {
        txError = 'You are not a member of this room.';
        return undefined;
      }
      const state = normalizeGameState(current.state);
      voterName = state.players.find((p) => p.uid === uid)?.displayName ?? 'Player';
      const nextState = voteForDraw(state, uid, now);
      return {
        ...current,
        meta: { ...current.meta, lastActivityAt: now },
        state: nextState,
      };
    });

    if (txError) throw new Error(txError);
    if (!tx.committed || !tx.value) throw new Error('Unable to register draw vote.');

    const nextState = normalizeGameState(tx.value.state);
    if (nextState.status === 'finished') {
      await this.finalizeMatchSideEffects(roomCode, nextState);
      await this.appendChatMessage(
        roomCode,
        this.createSystemChat(roomCode, 'Match ended in a mutual draw.', now)
      );
    } else {
      await this.appendChatMessage(
        roomCode,
        this.createSystemChat(roomCode, `${voterName} proposed a draw.`, now)
      );
    }
    return nextState;
  }

  public async leaveRoom(uid: string, rawCode: string): Promise<{ closed: boolean }> {
    const roomCode = rawCode.trim().toUpperCase();
    const now = Date.now();
    const txCtx: {
      systemNotice: string | null;
      shouldDeleteRoom: boolean;
      leaverRemovedFromMembers: boolean;
      finalState: GameState | null;
    } = {
      systemNotice: null,
      shouldDeleteRoom: false,
      leaverRemovedFromMembers: false,
      finalState: null,
    };

    const tx = await this.db.transaction<RtdbRoomRecord | null>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state) return undefined;
      const state = normalizeGameState(current.state);
      const leaver = state.players.find((p) => p.uid === uid);

      if (state.status === 'lobby') {
        const remaining = state.players.filter((p) => p.uid !== uid);
        if (remaining.length === 0 || remaining.every((p) => p.isBot)) {
          txCtx.shouldDeleteRoom = true;
          return null;
        }
        const nextMembers = { ...(current.members ?? {}) };
        delete nextMembers[uid];
        const nextPresence = { ...(current.presence ?? {}) };
        delete nextPresence[uid];
        txCtx.leaverRemovedFromMembers = true;
        if (leaver) {
          txCtx.systemNotice = `${leaver.displayName} left the lobby.`;
        }
        return {
          ...current,
          meta: {
            ...current.meta,
            hostUid: current.meta.hostUid === uid ? remaining[0].uid : current.meta.hostUid,
            lastActivityAt: now,
          },
          members: nextMembers,
          presence: nextPresence,
          state: {
            ...state,
            players: remaining,
            version: state.version + 1,
          },
        };
      }

      if (state.status === 'playing') {
        const nextState = forfeitPlayer(state, uid, 'forfeit', now);
        txCtx.finalState = nextState;
        const nextMembers = { ...(current.members ?? {}) };
        delete nextMembers[uid];
        txCtx.leaverRemovedFromMembers = true;
        if (nextState.status === 'finished') {
          txCtx.systemNotice = `${nextState.winnerName ?? 'Winner'} wins by forfeit.`;
        } else if (leaver) {
          txCtx.systemNotice = `${leaver.displayName} resigned — AI steward took over their seat.`;
        }
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          members: nextMembers,
          state: nextState,
        };
      }

      return undefined;
    });

    await this.db.remove(`/userRooms/${uid}`);

    if (txCtx.shouldDeleteRoom) {
      await this.db.update('/', {
        [`/rooms/${roomCode}`]: null,
        [`/chat/${roomCode}`]: null,
        [`/publicRooms/${roomCode}`]: null,
      });
      return { closed: true };
    }

    if (txCtx.leaverRemovedFromMembers) {
      await this.db.remove(`/rooms/${roomCode}/typing/${uid}`);
    }

    if (tx.committed && tx.value) {
      await this.syncPublicRoomEntry(tx.value);
      if (txCtx.finalState && txCtx.finalState.status === 'finished') {
        await this.finalizeMatchSideEffects(roomCode, txCtx.finalState, uid);
      }
      if (txCtx.systemNotice) {
        await this.appendChatMessage(
          roomCode,
          this.createSystemChat(roomCode, txCtx.systemNotice, now)
        );
      }
    }

    return { closed: false };
  }

  public async claimDisconnectForfeit(
    requesterUid: string,
    rawCode: string,
    targetUid: string
  ): Promise<GameState | null> {
    const roomCode = rawCode.trim().toUpperCase();
    const now = Date.now();
    const presence = await this.db.get<RtdbPresenceEntry>(`/rooms/${roomCode}/presence/${targetUid}`);
    if (!presence || presence.connected || now - presence.lastSeenAt < 45_000) {
      return null;
    }

    const txCtx: { finalState: GameState | null; shouldDeleteLobby: boolean } = {
      finalState: null,
      shouldDeleteLobby: false,
    };

    const tx = await this.db.transaction<RtdbRoomRecord | null>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state || !current.members?.[requesterUid]) return undefined;
      const state = normalizeGameState(current.state);
      const target = state.players.find((p) => p.uid === targetUid);
      if (!target || target.isBot) return undefined;

      if (state.status === 'lobby') {
        const remaining = state.players.filter((p) => p.uid !== targetUid);
        if (remaining.length === 0 || remaining.every((p) => p.isBot)) {
          txCtx.shouldDeleteLobby = true;
          return null;
        }
        const nextMembers = { ...(current.members ?? {}) };
        delete nextMembers[targetUid];
        return {
          ...current,
          meta: {
            ...current.meta,
            hostUid: current.meta.hostUid === targetUid ? remaining[0].uid : current.meta.hostUid,
            lastActivityAt: now,
          },
          members: nextMembers,
          state: {
            ...state,
            players: remaining,
            version: state.version + 1,
          },
        };
      }

      if (state.status === 'playing') {
        const nextState = forfeitPlayer(state, targetUid, 'disconnect', now);
        txCtx.finalState = nextState;
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: now },
          state: nextState,
        };
      }

      return undefined;
    });

    if (txCtx.shouldDeleteLobby) {
      await this.db.update('/', {
        [`/rooms/${roomCode}`]: null,
        [`/chat/${roomCode}`]: null,
        [`/publicRooms/${roomCode}`]: null,
        [`/userRooms/${targetUid}`]: null,
      });
      return null;
    }

    if (!tx.committed || !tx.value) return null;
    await this.db.remove(`/userRooms/${targetUid}`);
    await this.syncPublicRoomEntry(tx.value);

    const nextState = normalizeGameState(tx.value.state);
    if (txCtx.finalState && txCtx.finalState.status === 'finished') {
      await this.finalizeMatchSideEffects(roomCode, nextState, targetUid);
    }
    return nextState;
  }

  public async updateLobbyProfile(
    uid: string,
    rawCode: string,
    displayName: string,
    avatarId: AvatarId
  ): Promise<void> {
    const roomCode = rawCode.trim().toUpperCase();
    const tx = await this.db.transaction<RtdbRoomRecord>(`/rooms/${roomCode}`, (current) => {
      if (!current || !current.state || !current.members?.[uid]) return undefined;
      const state = normalizeGameState(current.state);
      if (state.status !== 'lobby') return undefined;
      const player = state.players.find((p) => p.uid === uid);
      if (!player || (player.displayName === displayName && player.avatarId === avatarId)) {
        return undefined;
      }
      return {
        ...current,
        state: {
          ...state,
          players: state.players.map((p) =>
            p.uid === uid ? { ...p, displayName, avatarId } : p
          ),
          version: state.version + 1,
        },
      };
    });
    if (tx.committed && tx.value) {
      await this.syncPublicRoomEntry(tx.value);
    }
  }

  public async sendChat(uid: string, rawCode: string, rawText: string): Promise<ChatMessage> {
    const roomCode = rawCode.trim().toUpperCase();
    const text = rawText.trim().slice(0, 320);
    if (!text) {
      throw new Error('Message cannot be empty.');
    }

    const room = await this.db.get<RtdbRoomRecord>(`/rooms/${roomCode}`);
    if (!room || !room.state || !room.members?.[uid]) {
      throw new Error('You are not a member of this room.');
    }
    const state = normalizeGameState(room.state);
    const sender = state.players.find((p) => p.uid === uid);
    if (!sender) {
      throw new Error('Player not found in room.');
    }

    const now = Date.now();
    const message: ChatMessage = {
      id: `${now}_${crypto.randomUUID().slice(0, 8)}`,
      roomCode,
      senderUid: sender.uid,
      senderName: sender.displayName,
      senderColor: sender.color,
      senderAvatar: sender.avatarId,
      text,
      reactions: {},
      timestamp: now,
    };

    await this.appendChatMessage(roomCode, message);
    await this.db.set(`/rooms/${roomCode}/meta/lastActivityAt`, now);
    await this.db.remove(`/rooms/${roomCode}/typing/${uid}`);
    return message;
  }

  public async reactToChat(
    uid: string,
    rawCode: string,
    messageId: string,
    emoji: string
  ): Promise<void> {
    if (!ALLOWED_REACTIONS.has(emoji)) {
      throw new Error('Unsupported reaction emoji.');
    }
    const roomCode = rawCode.trim().toUpperCase();
    const isMember = await this.db.get<boolean>(`/rooms/${roomCode}/members/${uid}`);
    if (!isMember) {
      throw new Error('You are not a member of this room.');
    }

    await this.db.transaction<ChatMessage>(`/chat/${roomCode}/${messageId}`, (current) => {
      if (!current) return undefined;
      const normalized = normalizeChatMessage(current);
      const existingList = normalized.reactions[emoji] ?? [];
      const nextList = existingList.includes(uid)
        ? existingList.filter((id) => id !== uid)
        : [...existingList, uid];
      return {
        ...normalized,
        reactions: {
          ...normalized.reactions,
          [emoji]: nextList,
        },
      };
    });
  }

  public async joinMatchmaking(
    user: AuthUser,
    mode: GameMode
  ): Promise<{ matchedRoomCode: string | null; queues: Record<GameMode, number> }> {
    await this.prepareUserForRoomSwitch(user.uid);
    await this.leaveMatchmaking(user.uid);

    const targetMode: GameMode = mode === '2p' ? '2p' : '4p';
    const needed = targetMode === '2p' ? 2 : 4;
    const now = Date.now();
    let matchedPlayers: QueueEntry[] = [];

    await this.db.transaction<Record<string, QueueEntry>>(`/queues/${targetMode}`, (current) => {
      const map = { ...(current ?? {}) };
      map[user.uid] = {
        uid: user.uid,
        displayName: user.displayName,
        avatarId: user.avatarId,
        isGuest: user.isGuest,
        joinedAt: now,
      };
      const sorted = Object.values(map).sort((a, b) => a.joinedAt - b.joinedAt);
      if (sorted.length >= needed) {
        matchedPlayers = sorted.slice(0, needed);
        for (const p of matchedPlayers) {
          delete map[p.uid];
        }
      } else {
        matchedPlayers = [];
      }
      return map;
    });

    await this.syncQueueStats();

    if (matchedPlayers.length === needed) {
      const created = await this.createRoom(matchedPlayers[0], {
        name: `Ranked ${targetMode.toUpperCase()} Arena`,
        mode: targetMode,
        isPrivate: true,
        turnTimeoutSec: 25,
      });

      for (let i = 1; i < matchedPlayers.length; i++) {
        await this.joinRoom(matchedPlayers[i], created.roomCode);
      }

      const startNow = Date.now();
      await this.db.transaction<RtdbRoomRecord>(`/rooms/${created.roomCode}`, (current) => {
        if (!current || !current.state) return undefined;
        const state = normalizeGameState(current.state);
        const readyState: GameState = {
          ...state,
          players: state.players.map((p) => ({ ...p, isReady: true })),
        };
        return {
          ...current,
          meta: { ...current.meta, lastActivityAt: startNow },
          state: startGame(readyState, startNow),
        };
      });

      const updates: Record<string, unknown> = {};
      for (const p of matchedPlayers) {
        updates[`/userRooms/${p.uid}`] = {
          roomCode: created.roomCode,
          status: 'playing',
          updatedAt: startNow,
        };
      }
      await this.db.update('/', updates);
      await this.appendChatMessage(
        created.roomCode,
        this.createSystemChat(created.roomCode, 'Matchmaking complete! Game has begun.', startNow)
      );

      const { queues } = await this.listPublicRooms();
      return { matchedRoomCode: created.roomCode, queues };
    }

    const { queues } = await this.listPublicRooms();
    return { matchedRoomCode: null, queues };
  }

  public async leaveMatchmaking(uid: string): Promise<Record<GameMode, number>> {
    await Promise.all([
      this.db.remove(`/queues/2p/${uid}`),
      this.db.remove(`/queues/4p/${uid}`),
    ]);
    return this.syncQueueStats();
  }

  private async syncQueueStats(): Promise<Record<GameMode, number>> {
    const [q2, q4] = await Promise.all([
      this.db.get<Record<string, QueueEntry>>('/queues/2p'),
      this.db.get<Record<string, QueueEntry>>('/queues/4p'),
    ]);
    const stats: Record<GameMode, number> = {
      '2p': q2 ? Object.keys(q2).length : 0,
      '4p': q4 ? Object.keys(q4).length : 0,
    };
    await this.db.set('/queueStats', stats);
    return stats;
  }

  public async cleanupExpiredRooms(now = Date.now()): Promise<number> {
    const allRooms = await this.db.get<Record<string, RtdbRoomRecord>>('/rooms');
    if (!allRooms) return 0;

    let cleaned = 0;
    const updates: Record<string, unknown> = {};
    for (const [code, room] of Object.entries(allRooms)) {
      if (!room || !room.state || !room.meta) continue;
      const state = normalizeGameState(room.state);
      const isAbandonedLobby = state.status === 'lobby' && now - room.meta.lastActivityAt > 15 * 60 * 1000;
      const isExpiredFinish = state.status === 'finished' && state.endedAt && now - state.endedAt > 20 * 60 * 1000;
      if (isAbandonedLobby || isExpiredFinish) {
        cleaned += 1;
        updates[`/rooms/${code}`] = null;
        updates[`/chat/${code}`] = null;
        updates[`/publicRooms/${code}`] = null;
        for (const p of state.players) {
          if (!p.isBot) {
            updates[`/userRooms/${p.uid}`] = null;
          }
        }
      }
    }
    if (cleaned > 0) {
      await this.db.update('/', updates);
    }
    return cleaned;
  }
}
