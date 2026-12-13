import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getDatabase, Reference } from 'firebase-admin/database';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { AvatarId, GameMode, GameState } from './engine/types.js';
import { AuthUser, LudoRoomService } from './roomService.js';
import { RtdbStore, TransactionResult } from './rtdbStore.js';

const app = getApps().length ? getApp() : initializeApp();
const database = getDatabase(app);
const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || 'ai-studio-e3963971-5284-482b-a657-91822ba6b059';
const firestore = getFirestore(app, FIRESTORE_DATABASE_ID);

const VALID_AVATARS = new Set<AvatarId>(['crown', 'falcon', 'lion', 'griffin', 'lotus', 'compass']);

class AdminRtdbStore implements RtdbStore {
  private ref(path: string): Reference {
    const clean = path.replace(/^\/+/, '');
    return clean ? database.ref(clean) : database.ref();
  }

  async get<T = unknown>(path: string): Promise<T | null> {
    const snap = await this.ref(path).get();
    return snap.exists() ? (snap.val() as T) : null;
  }

  async set(path: string, value: unknown): Promise<void> {
    await this.ref(path).set(value);
  }

  async update(path: string, updates: Record<string, unknown>): Promise<void> {
    await this.ref(path).update(updates);
  }

  async remove(path: string): Promise<void> {
    await this.ref(path).remove();
  }

  async transaction<T = unknown>(
    path: string,
    updater: (current: T | null) => T | undefined
  ): Promise<TransactionResult<T>> {
    const res = await this.ref(path).transaction((curr) => updater(curr as T | null));
    return {
      committed: res.committed,
      value: (res.snapshot.val() as T | null) ?? null,
    };
  }
}

async function recordFinishedMatchToFirestore(state: GameState): Promise<void> {
  if (state.status !== 'finished') return;
  const humans = state.players.filter((p) => !p.isBot);
  if (humans.length === 0) return;

  const baseMatchId = `m_${state.roomCode}_${state.endedAt ?? Date.now()}`.replace(/[^a-zA-Z0-9_-]/g, '');
  const durationSec =
    state.startedAt && state.endedAt ? Math.max(0, Math.round((state.endedAt - state.startedAt) / 1000)) : 0;

  const summaries = state.players.slice(0, 4).map((p) => ({
    uid: p.uid,
    displayName: p.displayName.slice(0, 32),
    color: p.color,
    captures: p.captures,
    finishedCount: p.finishedCount,
    rank: p.rank ?? 1,
  }));

  await firestore.collection('matches').doc(baseMatchId).set(
    {
      matchId: baseMatchId,
      ownerUid: humans[0].uid,
      roomCode: state.roomCode,
      mode: state.mode,
      winnerUid: state.winnerUid ?? 'draw',
      winnerName: state.winnerName ?? 'Mutual Draw',
      participantUids: humans.map((h) => h.uid),
      playerSummaries: summaries,
      durationSec,
      totalTurns: state.turnNumber,
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  for (const player of humans) {
    const pubRef = firestore.collection('publicProfiles').doc(player.uid);
    const snap = await pubRef.get();
    if (!snap.exists) continue;
    const data = snap.data() || {};
    const didWin = !state.isDraw && state.winnerUid === player.uid;
    const eloDelta = didWin ? 24 : state.isDraw ? 4 : -12;
    const nextElo = Math.max(100, Math.min(5000, Number(data.elo ?? 1200) + eloDelta));

    await pubRef.update({
      wins: Number(data.wins ?? 0) + (didWin ? 1 : 0),
      losses: Number(data.losses ?? 0) + (!didWin && !state.isDraw ? 1 : 0),
      matchesPlayed: Number(data.matchesPlayed ?? 0) + 1,
      captures: Number(data.captures ?? 0) + player.captures,
      elo: nextElo,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

const roomService = new LudoRoomService(new AdminRtdbStore(), recordFinishedMatchToFirestore);

function requireAuthUser(request: CallableRequest<Record<string, unknown>>): AuthUser {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Please sign in before performing game actions.');
  }
  const data = request.data ?? {};
  const tokenName =
    typeof request.auth.token.name === 'string'
      ? request.auth.token.name
      : typeof request.auth.token.email === 'string'
        ? request.auth.token.email.split('@')[0]
        : 'Player';
  const reqName = typeof data.displayName === 'string' ? data.displayName.trim() : '';
  const cleanName = (reqName || tokenName).slice(0, 32);
  const avatarId: AvatarId = VALID_AVATARS.has(data.avatarId as AvatarId)
    ? (data.avatarId as AvatarId)
    : 'crown';

  const isGuest =
    request.auth.token.firebase?.sign_in_provider === 'anonymous' ||
    Boolean(request.auth.token.isGuest);

  return {
    uid: request.auth.uid,
    displayName: cleanName.length >= 2 ? cleanName : 'Player',
    avatarId,
    isGuest,
  };
}

function wrapAction<T>(fn: (request: CallableRequest<Record<string, unknown>>) => Promise<T>) {
  return onCall({ cors: true, region: 'us-central1' }, async (request) => {
    try {
      return await fn(request as CallableRequest<Record<string, unknown>>);
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      const msg = err instanceof Error ? err.message : 'Action failed.';
      throw new HttpsError('failed-precondition', msg);
    }
  });
}

export const createRoom = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const d = request.data ?? {};
  const mode: GameMode = d.mode === '2p' ? '2p' : '4p';
  return roomService.createRoom(user, {
    name: typeof d.name === 'string' ? d.name : undefined,
    mode,
    isPrivate: Boolean(d.isPrivate),
    turnTimeoutSec: typeof d.turnTimeoutSec === 'number' ? d.turnTimeoutSec : 30,
    withBots: Boolean(d.withBots),
  });
});

export const joinRoom = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  return roomService.joinRoom(user, roomCode);
});

export const setReady = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const state = await roomService.setReady(user.uid, roomCode, Boolean(request.data?.ready));
  return { state };
});

export const startMatch = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const state = await roomService.startMatch(user.uid, roomCode);
  return { state };
});

export const fillBotsAndStart = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const state = await roomService.fillBotsAndStart(user.uid, roomCode);
  return { state };
});

export const leaveRoom = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  return roomService.leaveRoom(user.uid, roomCode);
});

export const rollDice = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const expectedVersion =
    typeof request.data?.expectedVersion === 'number' ? request.data.expectedVersion : undefined;
  const state = await roomService.rollDice(user.uid, roomCode, expectedVersion);
  return { state };
});

export const moveToken = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const tokenId = typeof request.data?.tokenId === 'number' ? request.data.tokenId : -1;
  const expectedVersion =
    typeof request.data?.expectedVersion === 'number' ? request.data.expectedVersion : undefined;
  const state = await roomService.moveToken(user.uid, roomCode, tokenId, expectedVersion);
  return { state };
});

export const advanceBotTurn = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const expectedVersion =
    typeof request.data?.expectedVersion === 'number' ? request.data.expectedVersion : undefined;
  const state = await roomService.advanceBotTurn(user.uid, roomCode, expectedVersion);
  return { state };
});

export const enforceTurnTimeout = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const expectedVersion =
    typeof request.data?.expectedVersion === 'number' ? request.data.expectedVersion : undefined;
  const state = await roomService.enforceTurnTimeout(user.uid, roomCode, expectedVersion);
  return { state };
});

export const claimDisconnectForfeit = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const targetUid = typeof request.data?.targetUid === 'string' ? request.data.targetUid : '';
  const state = await roomService.claimDisconnectForfeit(user.uid, roomCode, targetUid);
  return { state };
});

export const voteDraw = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const state = await roomService.voteDraw(user.uid, roomCode);
  return { state };
});

export const updateLobbyProfile = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  await roomService.updateLobbyProfile(user.uid, roomCode, user.displayName, user.avatarId);
  return { ok: true };
});

export const sendChat = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const text = typeof request.data?.text === 'string' ? request.data.text : '';
  const message = await roomService.sendChat(user.uid, roomCode, text);
  return { message };
});

export const reactToChat = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const roomCode = typeof request.data?.roomCode === 'string' ? request.data.roomCode : '';
  const messageId = typeof request.data?.messageId === 'string' ? request.data.messageId : '';
  const emoji = typeof request.data?.emoji === 'string' ? request.data.emoji : '';
  await roomService.reactToChat(user.uid, roomCode, messageId, emoji);
  return { ok: true };
});

export const joinMatchmaking = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const mode: GameMode = request.data?.mode === '2p' ? '2p' : '4p';
  return roomService.joinMatchmaking(user, mode);
});

export const leaveMatchmaking = wrapAction(async (request) => {
  const user = requireAuthUser(request);
  const queues = await roomService.leaveMatchmaking(user.uid);
  return { queues };
});

export const cleanupExpiredRooms = onSchedule(
  { schedule: 'every 5 minutes', region: 'us-central1' },
  async () => {
    await roomService.cleanupExpiredRooms(Date.now());
  }
);
