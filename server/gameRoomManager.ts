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
} from '../src/game/ludoEngine';
import {
  AvatarId,
  ChatMessage,
  GameMode,
  GameState,
  PlayerSlot,
  RoomSummary,
} from '../src/game/types';

export interface AuthUser {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  isGuest: boolean;
}

export interface RoomRecord {
  roomCode: string;
  name: string;
  mode: GameMode;
  isPrivate: boolean;
  hostUid: string;
  state: GameState;
  chat: ChatMessage[];
  createdAt: number;
  lastActivityAt: number;
  botTimers: NodeJS.Timeout[];
  disconnectTimers: Map<string, NodeJS.Timeout>;
}

export interface RoomBroadcast {
  roomCode: string;
  type: 'room:state' | 'room:chat' | 'room:chat_update' | 'room:typing' | 'room:error' | 'room:closed';
  payload: unknown;
  excludeUid?: string;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['Vesper (AI)', 'Orion (AI)', 'Cyrus (AI)', 'Nadia (AI)'];
const BOT_AVATARS: AvatarId[] = ['falcon', 'lion', 'griffin', 'lotus'];

export class GameRoomManager {
  private rooms = new Map<string, RoomRecord>();
  private userRoom = new Map<string, string>(); // uid -> roomCode
  private queues: Record<GameMode, AuthUser[]> = { '2p': [], '4p': [] };
  private onBroadcast: (msg: RoomBroadcast) => void;
  private onMatchMatched?: (uids: string[], roomCode: string) => void;
  private onQueueUpdated?: (uids: string[], queues: Record<GameMode, number>) => void;
  private recentWinners: Array<{ uid: string; displayName: string; avatarId: AvatarId; wins: number; captures: number; elo: number }> = [];

  constructor(
    onBroadcast: (msg: RoomBroadcast) => void,
    onMatchMatched?: (uids: string[], roomCode: string) => void,
    onQueueUpdated?: (uids: string[], queues: Record<GameMode, number>) => void
  ) {
    this.onBroadcast = onBroadcast;
    this.onMatchMatched = onMatchMatched;
    this.onQueueUpdated = onQueueUpdated;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `LV${crypto.randomInt(1000, 9999)}`;
  }

  private clearBotTimers(room: RoomRecord) {
    for (const t of room.botTimers) clearTimeout(t);
    room.botTimers = [];
  }

  public getRoom(roomCode: string): RoomRecord | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  public getUserActiveRoomCode(uid: string): string | undefined {
    const code = this.userRoom.get(uid);
    if (!code) return undefined;
    const room = this.rooms.get(code);
    if (!room || room.state.status === 'finished') {
      return undefined;
    }
    return code;
  }

  public listPublicRooms(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.isPrivate) continue;
      if (room.state.status !== 'lobby') continue;
      const maxPlayers = room.mode === '2p' ? 2 : 4;
      const host = room.state.players.find((p) => p.uid === room.hostUid);
      out.push({
        roomCode: room.roomCode,
        name: room.name,
        mode: room.mode,
        isPrivate: room.isPrivate,
        hostUid: room.hostUid,
        hostName: host?.displayName ?? 'Host',
        status: room.state.status,
        playerCount: room.state.players.length,
        maxPlayers,
        turnTimeoutSec: room.state.turnTimeoutSec,
        createdAt: room.createdAt,
      });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
  }

  public getQueueCounts(): Record<GameMode, number> {
    return {
      '2p': this.queues['2p'].length,
      '4p': this.queues['4p'].length,
    };
  }

  public getServerLeaderboard() {
    return [...this.recentWinners].sort((a, b) => b.elo - a.elo).slice(0, 25);
  }

  private recordServerStats(state: GameState) {
    if (state.status !== 'finished') return;
    for (const p of state.players) {
      if (p.isBot) continue;
      const won = !state.isDraw && state.winnerUid === p.uid;
      const existing = this.recentWinners.find((w) => w.uid === p.uid);
      if (existing) {
        if (won) existing.wins += 1;
        existing.captures += p.captures;
        existing.elo = Math.max(800, existing.elo + (won ? 24 : state.isDraw ? 4 : -12));
        existing.displayName = p.displayName;
        existing.avatarId = p.avatarId;
      } else {
        this.recentWinners.push({
          uid: p.uid,
          displayName: p.displayName,
          avatarId: p.avatarId,
          wins: won ? 1 : 0,
          captures: p.captures,
          elo: 1200 + (won ? 24 : state.isDraw ? 4 : -12),
        });
      }
    }
  }

  private prepareUserForRoomSwitch(uid: string, targetRoomCode?: string) {
    const prevCode = this.userRoom.get(uid);
    if (!prevCode || prevCode === targetRoomCode) return;
    const prev = this.rooms.get(prevCode);
    if (!prev) {
      this.userRoom.delete(uid);
      return;
    }
    if (prev.state.status === 'playing') {
      throw new Error('You already have an active match in progress. Rejoin or resign first.');
    }
    this.leaveRoom(uid, prevCode);
  }

  public updateLobbyProfile(uid: string, displayName: string, avatarId: AvatarId) {
    const code = this.userRoom.get(uid);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.state.status !== 'lobby') return;
    const player = room.state.players.find((p) => p.uid === uid);
    if (!player) return;
    if (player.displayName === displayName && player.avatarId === avatarId) return;

    room.state = {
      ...room.state,
      players: room.state.players.map((p) =>
        p.uid === uid ? { ...p, displayName, avatarId } : p
      ),
      version: room.state.version + 1,
    };
    this.broadcastState(room);
  }

  public createRoom(
    host: AuthUser,
    options: { name?: string; mode: GameMode; isPrivate: boolean; turnTimeoutSec?: number; withBots?: boolean }
  ): RoomRecord {
    this.prepareUserForRoomSwitch(host.uid);

    const roomCode = this.generateRoomCode();
    const colors = MODE_COLORS[options.mode];
    const hostSlot = createPlayerSlot({
      uid: host.uid,
      displayName: host.displayName,
      avatarId: host.avatarId,
      color: colors[0],
      isBot: false,
      isReady: options.withBots ? true : false,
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

    const cleanName = (options.name ?? `${host.displayName}'s Table`).trim().slice(0, 36) || `${host.displayName}'s Table`;
    const turnTimeout = Math.min(60, Math.max(15, options.turnTimeoutSec ?? 30));

    let state = createInitialGameState({
      roomCode,
      mode: options.mode,
      players,
      turnTimeoutSec: turnTimeout,
    });

    if (options.withBots) {
      state = startGame(state);
    }

    const now = Date.now();
    const room: RoomRecord = {
      roomCode,
      name: cleanName,
      mode: options.mode,
      isPrivate: options.withBots ? true : options.isPrivate,
      hostUid: host.uid,
      state,
      chat: [
        {
          id: crypto.randomUUID(),
          roomCode,
          senderUid: 'system',
          senderName: 'LudoVerse Steward',
          senderAvatar: 'crown',
          text: options.withBots
            ? 'Practice table ready. Roll the dice to begin!'
            : `Table ${roomCode} created. Invite friends using the room code or link.`,
          isSystem: true,
          reactions: {},
          timestamp: now,
        },
      ],
      createdAt: now,
      lastActivityAt: now,
      botTimers: [],
      disconnectTimers: new Map(),
    };

    this.rooms.set(roomCode, room);
    this.userRoom.set(host.uid, roomCode);
    this.removeFromQueues(host.uid);
    this.broadcastState(room);
    return room;
  }

  public joinRoom(user: AuthUser, rawCode: string): RoomRecord {
    const roomCode = rawCode.trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) {
      throw new Error('Room not found or has expired.');
    }

    room.lastActivityAt = Date.now();

    // Check if user is already in this room (Rejoin / Reconnect!)
    const existingIdx = room.state.players.findIndex((p) => p.uid === user.uid);
    if (existingIdx !== -1) {
      const pendingTimer = room.disconnectTimers.get(user.uid);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        room.disconnectTimers.delete(user.uid);
      }

      const wasDisconnected = !room.state.players[existingIdx].connected;
      room.state = {
        ...room.state,
        players: room.state.players.map((p, idx) =>
          idx === existingIdx
            ? {
                ...p,
                connected: true,
                isBot: false,
                displayName: user.displayName,
                avatarId: user.avatarId,
                lastSeenAt: Date.now(),
              }
            : p
        ),
        version: room.state.version + 1,
      };
      this.userRoom.set(user.uid, roomCode);

      if (wasDisconnected) {
        this.pushSystemChat(room, `${user.displayName} reconnected to the table.`);
      }
      this.broadcastState(room);
      return room;
    }

    this.prepareUserForRoomSwitch(user.uid, roomCode);

    if (room.state.status !== 'lobby') {
      throw new Error('This match is already underway.');
    }

    const colors = MODE_COLORS[room.mode];
    if (room.state.players.length >= colors.length) {
      throw new Error('This room is already full.');
    }

    const takenColors = new Set(room.state.players.map((p) => p.color));
    const nextColor = colors.find((c) => !takenColors.has(c));
    if (!nextColor) {
      throw new Error('No open seats remaining.');
    }

    const newSlot = createPlayerSlot({
      uid: user.uid,
      displayName: user.displayName,
      avatarId: user.avatarId,
      color: nextColor,
      isBot: false,
      isReady: false,
    });

    room.state = {
      ...room.state,
      players: [...room.state.players, newSlot],
      version: room.state.version + 1,
    };

    this.userRoom.set(user.uid, roomCode);
    this.removeFromQueues(user.uid);
    this.pushSystemChat(room, `${user.displayName} joined as ${nextColor.toUpperCase()}.`);
    this.broadcastState(room);
    return room;
  }

  public setReady(uid: string, roomCode: string, ready: boolean) {
    const room = this.requireRoomMember(uid, roomCode);
    if (room.state.status !== 'lobby') return;
    room.lastActivityAt = Date.now();
    room.state = {
      ...room.state,
      players: room.state.players.map((p) => (p.uid === uid ? { ...p, isReady: ready } : p)),
      version: room.state.version + 1,
    };
    this.broadcastState(room);
  }

  public fillWithBotsAndStart(uid: string, roomCode: string) {
    const room = this.requireRoomMember(uid, roomCode);
    if (room.hostUid !== uid) {
      throw new Error('Only the room host can add AI players or start the match.');
    }
    if (room.state.status !== 'lobby') {
      throw new Error('Match already started.');
    }

    const colors = MODE_COLORS[room.mode];
    const taken = new Set(room.state.players.map((p) => p.color));
    const addedPlayers = [...room.state.players];

    let botIdx = 0;
    for (const color of colors) {
      if (!taken.has(color)) {
        addedPlayers.push(
          createPlayerSlot({
            uid: `bot_${room.roomCode}_${botIdx}`,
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

    // Also mark host ready if they clicked Fill & Start
    const readyPlayers = addedPlayers.map((p) =>
      p.uid === uid ? { ...p, isReady: true } : p
    );

    const lobbyState: GameState = {
      ...room.state,
      players: readyPlayers,
    };

    room.state = startGame(lobbyState);
    room.lastActivityAt = Date.now();
    this.pushSystemChat(room, 'Match started! May fortune favor the bold.');
    this.broadcastState(room);
    this.maybeScheduleBotTurn(room);
  }

  public startHostMatch(uid: string, roomCode: string) {
    const room = this.requireRoomMember(uid, roomCode);
    if (room.hostUid !== uid) {
      throw new Error('Only the host can start the match.');
    }
    room.state = startGame(room.state);
    room.lastActivityAt = Date.now();
    this.pushSystemChat(room, 'All players ready — match started!');
    this.broadcastState(room);
    this.maybeScheduleBotTurn(room);
  }

  public rollDice(uid: string, roomCode: string, expectedVersion?: number) {
    const room = this.requireRoomMember(uid, roomCode);
    if (expectedVersion !== undefined && expectedVersion !== room.state.version) {
      throw new Error('State already updated. Ignoring duplicate action.');
    }

    const roll = crypto.randomInt(1, 7);
    room.state = applyDiceRoll(room.state, uid, roll);
    room.lastActivityAt = Date.now();
    this.broadcastState(room);
    this.maybeScheduleBotTurn(room);
  }

  public moveToken(uid: string, roomCode: string, tokenId: number, expectedVersion?: number) {
    const room = this.requireRoomMember(uid, roomCode);
    if (expectedVersion !== undefined && expectedVersion !== room.state.version) {
      throw new Error('State already updated. Ignoring duplicate action.');
    }

    room.state = applyTokenMove(room.state, uid, tokenId);
    room.lastActivityAt = Date.now();
    if (room.state.status === 'finished') {
      this.clearBotTimers(room);
      this.recordServerStats(room.state);
      this.pushSystemChat(room, `${room.state.winnerName} wins the match!`);
    }
    this.broadcastState(room);
    this.maybeScheduleBotTurn(room);
  }

  public voteDraw(uid: string, roomCode: string) {
    const room = this.requireRoomMember(uid, roomCode);
    room.state = voteForDraw(room.state, uid);
    room.lastActivityAt = Date.now();
    if (room.state.status === 'finished') {
      this.clearBotTimers(room);
      this.recordServerStats(room.state);
      this.pushSystemChat(room, 'Match ended in a mutual draw.');
    } else {
      const voter = room.state.players.find((p) => p.uid === uid);
      this.pushSystemChat(room, `${voter?.displayName ?? 'Player'} proposed a draw.`);
    }
    this.broadcastState(room);
  }

  public leaveRoom(uid: string, roomCode: string) {
    const code = roomCode.toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return;

    this.userRoom.delete(uid);
    const timer = room.disconnectTimers.get(uid);
    if (timer) {
      clearTimeout(timer);
      room.disconnectTimers.delete(uid);
    }

    if (room.state.status === 'lobby') {
      const leaver = room.state.players.find((p) => p.uid === uid);
      const remaining = room.state.players.filter((p) => p.uid !== uid);
      if (remaining.length === 0 || remaining.every((p) => p.isBot)) {
        this.clearBotTimers(room);
        this.rooms.delete(code);
        this.onBroadcast({ roomCode: code, type: 'room:closed', payload: { roomCode: code } });
        return;
      }
      if (room.hostUid === uid) {
        room.hostUid = remaining[0].uid;
      }
      room.state = {
        ...room.state,
        players: remaining,
        version: room.state.version + 1,
      };
      if (leaver) {
        this.pushSystemChat(room, `${leaver.displayName} left the lobby.`);
      }
      this.broadcastState(room);
      return;
    }

    if (room.state.status === 'playing') {
      const leaver = room.state.players.find((p) => p.uid === uid);
      room.state = forfeitPlayer(room.state, uid, 'forfeit');
      if (room.state.status === 'finished') {
        this.clearBotTimers(room);
        this.recordServerStats(room.state);
        this.pushSystemChat(room, `${room.state.winnerName} wins by forfeit.`);
      } else {
        if (leaver) {
          this.pushSystemChat(room, `${leaver.displayName} resigned — AI steward took over their seat.`);
        }
        this.maybeScheduleBotTurn(room);
      }
      this.broadcastState(room);
      return;
    }

    if (room.state.status === 'finished') {
      const anyHumanStillViewing = room.state.players.some(
        (p) => !p.isBot && this.userRoom.get(p.uid) === code
      );
      if (!anyHumanStillViewing) {
        this.clearBotTimers(room);
        this.rooms.delete(code);
      }
    }
  }

  public handleDisconnect(uid: string) {
    this.removeFromQueues(uid);
    const code = this.userRoom.get(uid);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;

    const player = room.state.players.find((p) => p.uid === uid);
    if (!player) return;

    room.state = {
      ...room.state,
      players: room.state.players.map((p) =>
        p.uid === uid ? { ...p, connected: false, lastSeenAt: Date.now() } : p
      ),
      version: room.state.version + 1,
    };
    this.broadcastState(room);

    // 45-second reconnect grace window
    const existingTimer = room.disconnectTimers.get(uid);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      const currentRoom = this.rooms.get(code);
      if (!currentRoom) return;
      const p = currentRoom.state.players.find((pl) => pl.uid === uid);
      if (!p || p.connected) return;

      if (currentRoom.state.status === 'lobby') {
        this.leaveRoom(uid, code);
      } else if (currentRoom.state.status === 'playing') {
        currentRoom.state = forfeitPlayer(currentRoom.state, uid, 'disconnect');
        this.userRoom.delete(uid);
        if (currentRoom.state.status === 'finished') {
          this.clearBotTimers(currentRoom);
          this.recordServerStats(currentRoom.state);
        } else {
          this.maybeScheduleBotTurn(currentRoom);
        }
        this.broadcastState(currentRoom);
      }
    }, 45_000);

    room.disconnectTimers.set(uid, timer);
  }

  public sendChat(uid: string, roomCode: string, rawText: string) {
    const room = this.requireRoomMember(uid, roomCode);
    const sender = room.state.players.find((p) => p.uid === uid);
    if (!sender) return;

    const text = rawText.trim().slice(0, 320);
    if (!text) return;

    room.lastActivityAt = Date.now();
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      roomCode: room.roomCode,
      senderUid: sender.uid,
      senderName: sender.displayName,
      senderColor: sender.color,
      senderAvatar: sender.avatarId,
      text,
      reactions: {},
      timestamp: Date.now(),
    };

    room.chat.push(message);
    if (room.chat.length > 80) {
      room.chat = room.chat.slice(room.chat.length - 80);
    }

    this.onBroadcast({
      roomCode: room.roomCode,
      type: 'room:chat',
      payload: message,
    });
  }

  public reactToChat(uid: string, roomCode: string, messageId: string, emoji: string) {
    const room = this.requireRoomMember(uid, roomCode);
    const allowedEmoji = new Set(['👍', '🔥', '👏', '🎲', '👑', '😅']);
    if (!allowedEmoji.has(emoji)) return;

    const target = room.chat.find((m) => m.id === messageId);
    if (!target) return;

    const current = target.reactions[emoji] ?? [];
    if (current.includes(uid)) {
      target.reactions[emoji] = current.filter((id) => id !== uid);
    } else {
      target.reactions[emoji] = [...current, uid];
    }

    this.onBroadcast({
      roomCode: room.roomCode,
      type: 'room:chat_update',
      payload: target,
    });
  }

  public broadcastTyping(uid: string, roomCode: string, isTyping: boolean) {
    const room = this.requireRoomMember(uid, roomCode);
    const sender = room.state.players.find((p) => p.uid === uid);
    if (!sender) return;

    this.onBroadcast({
      roomCode: room.roomCode,
      type: 'room:typing',
      payload: { uid, displayName: sender.displayName, isTyping },
      excludeUid: uid,
    });
  }

  private notifyQueuedUsers() {
    if (!this.onQueueUpdated) return;
    const counts = this.getQueueCounts();
    const uids = [...this.queues['2p'], ...this.queues['4p']].map((u) => u.uid);
    if (uids.length > 0) {
      this.onQueueUpdated(uids, counts);
    }
  }

  public joinMatchmaking(user: AuthUser, mode: GameMode): RoomRecord | null {
    this.prepareUserForRoomSwitch(user.uid);
    this.removeFromQueues(user.uid);
    const queue = this.queues[mode];
    queue.push(user);

    const needed = mode === '2p' ? 2 : 4;
    if (queue.length >= needed) {
      const matched = queue.splice(0, needed);
      const room = this.createRoom(matched[0], {
        name: `Ranked ${mode.toUpperCase()} Arena`,
        mode,
        isPrivate: true,
        turnTimeoutSec: 25,
      });

      for (let i = 1; i < matched.length; i++) {
        this.joinRoom(matched[i], room.roomCode);
      }

      // Mark all ready and start immediately
      room.state = {
        ...room.state,
        players: room.state.players.map((p) => ({ ...p, isReady: true })),
      };
      room.state = startGame(room.state);
      this.pushSystemChat(room, 'Matchmaking complete! Game has begun.');
      this.broadcastState(room);
      if (this.onMatchMatched) {
        this.onMatchMatched(matched.map((m) => m.uid), room.roomCode);
      }
      this.notifyQueuedUsers();
      return room;
    }

    this.notifyQueuedUsers();
    return null;
  }

  public removeFromQueues(uid: string) {
    const before = this.queues['2p'].length + this.queues['4p'].length;
    this.queues['2p'] = this.queues['2p'].filter((u) => u.uid !== uid);
    this.queues['4p'] = this.queues['4p'].filter((u) => u.uid !== uid);
    const after = this.queues['2p'].length + this.queues['4p'].length;
    if (after !== before) {
      this.notifyQueuedUsers();
    }
  }

  public tickTimeouts(now: number = Date.now()) {
    for (const [code, room] of this.rooms.entries()) {
      // Expire abandoned lobbies after 15 min
      if (room.state.status === 'lobby' && now - room.lastActivityAt > 15 * 60 * 1000) {
        this.clearBotTimers(room);
        for (const p of room.state.players) this.userRoom.delete(p.uid);
        this.rooms.delete(code);
        this.onBroadcast({ roomCode: code, type: 'room:closed', payload: { roomCode: code } });
        continue;
      }

      // Expire finished rooms 20 min after end
      if (room.state.status === 'finished' && room.state.endedAt && now - room.state.endedAt > 20 * 60 * 1000) {
        this.clearBotTimers(room);
        this.rooms.delete(code);
        continue;
      }

      // Turn timeout enforcement
      if (room.state.status === 'playing' && now > room.state.turnDeadlineAt) {
        const active = room.state.players[room.state.activePlayerIndex];
        if (!active) continue;

        if (room.state.phase === 'awaiting_roll') {
          const roll = crypto.randomInt(1, 7);
          room.state = applyDiceRoll(room.state, active.uid, roll, now);
          this.broadcastState(room);
          this.maybeScheduleBotTurn(room);
        } else if (room.state.phase === 'awaiting_move' && room.state.legalMoves.length > 0) {
          const fallbackToken = chooseBestBotMove(room.state, active.color) ?? room.state.legalMoves[0].tokenId;
          room.state = applyTokenMove(room.state, active.uid, fallbackToken, now);
          if (room.state.status === 'finished') {
            this.clearBotTimers(room);
            this.recordServerStats(room.state);
          }
          this.broadcastState(room);
          this.maybeScheduleBotTurn(room);
        }
      }
    }
  }

  private maybeScheduleBotTurn(room: RoomRecord) {
    this.clearBotTimers(room);
    if (room.state.status !== 'playing') return;
    const active = room.state.players[room.state.activePlayerIndex];
    if (!active || !active.isBot) return;

    const timer = setTimeout(() => {
      const liveRoom = this.rooms.get(room.roomCode);
      if (!liveRoom || liveRoom.state.status !== 'playing') return;
      const currentActive = liveRoom.state.players[liveRoom.state.activePlayerIndex];
      if (!currentActive || currentActive.uid !== active.uid) return;

      try {
        if (liveRoom.state.phase === 'awaiting_roll') {
          const roll = crypto.randomInt(1, 7);
          liveRoom.state = applyDiceRoll(liveRoom.state, active.uid, roll);
          this.broadcastState(liveRoom);
          this.maybeScheduleBotTurn(liveRoom);
        } else if (liveRoom.state.phase === 'awaiting_move') {
          const chosen = chooseBestBotMove(liveRoom.state, active.color);
          if (chosen !== null) {
            liveRoom.state = applyTokenMove(liveRoom.state, active.uid, chosen);
            if (liveRoom.state.status === 'finished') {
              this.clearBotTimers(liveRoom);
              this.recordServerStats(liveRoom.state);
              this.pushSystemChat(liveRoom, `${liveRoom.state.winnerName} wins the match!`);
            }
            this.broadcastState(liveRoom);
            this.maybeScheduleBotTurn(liveRoom);
          }
        }
      } catch {
        // Ignore race condition if room closed
      }
    }, 650);

    room.botTimers.push(timer);
  }

  private pushSystemChat(room: RoomRecord, text: string) {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      roomCode: room.roomCode,
      senderUid: 'system',
      senderName: 'LudoVerse Steward',
      senderAvatar: 'crown',
      text,
      isSystem: true,
      reactions: {},
      timestamp: Date.now(),
    };
    room.chat.push(msg);
    if (room.chat.length > 80) {
      room.chat = room.chat.slice(room.chat.length - 80);
    }
    this.onBroadcast({
      roomCode: room.roomCode,
      type: 'room:chat',
      payload: msg,
    });
  }

  private broadcastState(room: RoomRecord) {
    this.onBroadcast({
      roomCode: room.roomCode,
      type: 'room:state',
      payload: {
        roomCode: room.roomCode,
        name: room.name,
        isPrivate: room.isPrivate,
        hostUid: room.hostUid,
        state: room.state,
        chat: room.chat,
      },
    });
  }

  private requireRoomMember(uid: string, rawCode: string): RoomRecord {
    const room = this.rooms.get(rawCode.trim().toUpperCase());
    if (!room) throw new Error('Room not found.');
    if (!room.state.players.some((p) => p.uid === uid)) {
      throw new Error('You are not a member of this room.');
    }
    return room;
  }
}
