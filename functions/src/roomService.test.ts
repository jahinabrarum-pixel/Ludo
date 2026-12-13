import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AuthUser, LudoRoomService } from './roomService.js';
import { InMemoryRtdbStore } from './rtdbStore.js';

const alice: AuthUser = { uid: 'user_alice', displayName: 'Alice', avatarId: 'crown', isGuest: false };
const bob: AuthUser = { uid: 'user_bob', displayName: 'Bob', avatarId: 'falcon', isGuest: false };
const carol: AuthUser = { uid: 'user_carol', displayName: 'Carol', avatarId: 'lion', isGuest: false };
const intruder: AuthUser = { uid: 'user_eve', displayName: 'Eve', avatarId: 'lotus', isGuest: false };

test('createRoom, public listing, joinRoom, ready, startMatch lifecycle', async () => {
  const db = new InMemoryRtdbStore();
  const service = new LudoRoomService(db);

  const created = await service.createRoom(alice, {
    name: 'Royal Salon',
    mode: '2p',
    isPrivate: false,
    turnTimeoutSec: 30,
  });

  const beforeStart = await service.listPublicRooms();
  assert.equal(beforeStart.rooms.length, 1);
  assert.equal(beforeStart.rooms[0].roomCode, created.roomCode);

  const joined = await service.joinRoom(bob, created.roomCode);
  assert.equal(joined.state.players.length, 2);

  // Public room disappears once 2p table is full
  const whenFull = await service.listPublicRooms();
  assert.equal(whenFull.rooms.length, 0);

  await service.setReady(alice.uid, created.roomCode, true);
  await assert.rejects(() => service.startMatch(bob.uid, created.roomCode), /Only the host/);
  await assert.rejects(() => service.startMatch(alice.uid, created.roomCode), /not ready/);

  await service.setReady(bob.uid, created.roomCode, true);
  const started = await service.startMatch(alice.uid, created.roomCode);
  assert.equal(started.status, 'playing');

  // Cannot join underway match as a third user
  await assert.rejects(() => service.joinRoom(carol, created.roomCode), /already underway/);
});

test('authoritative rollDice and moveToken reject non-members, wrong turn, and duplicate expectedVersion', async () => {
  const db = new InMemoryRtdbStore();
  const service = new LudoRoomService(db);

  const room = await service.createRoom(alice, { mode: '2p', isPrivate: true });
  await service.joinRoom(bob, room.roomCode);
  await service.setReady(alice.uid, room.roomCode, true);
  await service.setReady(bob.uid, room.roomCode, true);
  const started = await service.startMatch(alice.uid, room.roomCode);

  await assert.rejects(() => service.rollDice(intruder.uid, room.roomCode), /not a member/);
  await assert.rejects(() => service.rollDice(bob.uid, room.roomCode), /not your turn/);
  await assert.rejects(
    () => service.rollDice(alice.uid, room.roomCode, started.version - 1),
    /already updated/
  );

  const afterRoll = await service.rollDice(alice.uid, room.roomCode, started.version);
  assert.ok(afterRoll.diceValue !== null && afterRoll.diceValue >= 1 && afterRoll.diceValue <= 6);
  // Stale expectedVersion after roll must fail
  await assert.rejects(() => service.rollDice(alice.uid, room.roomCode, started.version), /already updated/);
});

test('bot turn advancement works strictly for bot seats', async () => {
  const db = new InMemoryRtdbStore();
  const service = new LudoRoomService(db);

  const room = await service.createRoom(alice, { mode: '2p', isPrivate: true, withBots: true });
  assert.equal(room.state.status, 'playing');

  // Calling advanceBotTurn while human is active returns null cleanly
  const noOp = await service.advanceBotTurn(alice.uid, room.roomCode, room.state.version);
  assert.equal(noOp, null);

  // Force active player to bot and verify advanceBotTurn rolls atomically
  await db.set(`/rooms/${room.roomCode}/state/activePlayerIndex`, 1);
  const botRolled = await service.advanceBotTurn(alice.uid, room.roomCode);
  assert.ok(botRolled !== null);
  assert.ok(botRolled!.diceValue !== null);
});

test('enforceTurnTimeout refuses early execution and triggers after deadline', async () => {
  const db = new InMemoryRtdbStore();
  const service = new LudoRoomService(db);

  const room = await service.createRoom(alice, { mode: '2p', isPrivate: true, withBots: true });
  const early = await service.enforceTurnTimeout(alice.uid, room.roomCode, room.state.version);
  assert.equal(early, null);

  await db.set(`/rooms/${room.roomCode}/state/turnDeadlineAt`, Date.now() - 1000);
  const timedOut = await service.enforceTurnTimeout(alice.uid, room.roomCode, room.state.version);
  assert.ok(timedOut !== null);
  assert.ok(timedOut!.diceValue !== null);
});

test('claimDisconnectForfeit enforces 45s grace window and handles forfeit', async () => {
  const db = new InMemoryRtdbStore();
  let matchRecorded = false;
  const service = new LudoRoomService(db, async () => {
    matchRecorded = true;
  });

  const room = await service.createRoom(alice, { mode: '2p', isPrivate: true });
  await service.joinRoom(bob, room.roomCode);
  await service.setReady(alice.uid, room.roomCode, true);
  await service.setReady(bob.uid, room.roomCode, true);
  await service.startMatch(alice.uid, room.roomCode);

  // Bob disconnects 10s ago -> must NOT forfeit yet
  await db.set(`/rooms/${room.roomCode}/presence/${bob.uid}`, {
    connected: false,
    lastSeenAt: Date.now() - 10_000,
  });
  const tooSoon = await service.claimDisconnectForfeit(alice.uid, room.roomCode, bob.uid);
  assert.equal(tooSoon, null);

  // Bob disconnected 46s ago -> must forfeit and finish 2p match
  await db.set(`/rooms/${room.roomCode}/presence/${bob.uid}`, {
    connected: false,
    lastSeenAt: Date.now() - 46_000,
  });
  const forfeited = await service.claimDisconnectForfeit(alice.uid, room.roomCode, bob.uid);
  assert.ok(forfeited !== null);
  assert.equal(forfeited!.status, 'finished');
  assert.equal(forfeited!.winnerUid, alice.uid);
  assert.equal(matchRecorded, true);
});

test('matchmaking pairs 2p queue and starts room automatically', async () => {
  const db = new InMemoryRtdbStore();
  const service = new LudoRoomService(db);

  const q1 = await service.joinMatchmaking(alice, '2p');
  assert.equal(q1.matchedRoomCode, null);
  assert.equal(q1.queues['2p'], 1);

  const q2 = await service.joinMatchmaking(bob, '2p');
  assert.ok(q2.matchedRoomCode !== null);
  assert.equal(q2.queues['2p'], 0);

  const aliceSeat = await db.get<{ roomCode: string; status: string }>(`/userRooms/${alice.uid}`);
  const bobSeat = await db.get<{ roomCode: string; status: string }>(`/userRooms/${bob.uid}`);
  assert.equal(aliceSeat?.roomCode, q2.matchedRoomCode);
  assert.equal(bobSeat?.roomCode, q2.matchedRoomCode);
  assert.equal(aliceSeat?.status, 'playing');
});

test('chat send, reactions, draw voting, and room cleanup work securely', async () => {
  const db = new InMemoryRtdbStore();
  const service = new LudoRoomService(db);

  const room = await service.createRoom(alice, { mode: '2p', isPrivate: true });
  await service.joinRoom(bob, room.roomCode);
  await service.setReady(alice.uid, room.roomCode, true);
  await service.setReady(bob.uid, room.roomCode, true);
  await service.startMatch(alice.uid, room.roomCode);

  await assert.rejects(() => service.sendChat(intruder.uid, room.roomCode, 'hack'), /not a member/);

  const msg = await service.sendChat(alice.uid, room.roomCode, '  Good luck!  ');
  assert.equal(msg.text, 'Good luck!');

  await service.reactToChat(bob.uid, room.roomCode, msg.id, '🎲');
  await assert.rejects(() => service.reactToChat(bob.uid, room.roomCode, msg.id, '💀'), /Unsupported/);

  const afterVote1 = await service.voteDraw(alice.uid, room.roomCode);
  assert.equal(afterVote1.status, 'playing');
  const afterVote2 = await service.voteDraw(bob.uid, room.roomCode);
  assert.equal(afterVote2.status, 'finished');
  assert.equal(afterVote2.isDraw, true);

  // Room cleanup after 21 minutes
  const cleaned = await service.cleanupExpiredRooms((afterVote2.endedAt ?? Date.now()) + 21 * 60 * 1000);
  assert.equal(cleaned, 1);
  const removed = await db.get(`/rooms/${room.roomCode}`);
  assert.equal(removed, null);
});

test('database.rules.json enforces read-only game state and participant-only access', () => {
  const rulesRaw = fs.readFileSync(path.resolve(process.cwd(), 'database.rules.json'), 'utf8');
  const parsed = JSON.parse(rulesRaw) as {
    rules: {
      '.read': boolean;
      '.write': boolean;
      rooms: {
        $roomCode: {
          '.read': string;
          meta: { '.write': boolean };
          state: { '.write': boolean };
          members: { '.write': boolean };
        };
      };
      chat: { $roomCode: { '.read': string; '.write': boolean } };
      queues: { '.read': boolean; '.write': boolean };
    };
  };

  assert.equal(parsed.rules['.read'], false);
  assert.equal(parsed.rules['.write'], false);
  assert.equal(parsed.rules.rooms.$roomCode.state['.write'], false);
  assert.equal(parsed.rules.rooms.$roomCode.members['.write'], false);
  assert.equal(parsed.rules.rooms.$roomCode.meta['.write'], false);
  assert.ok(parsed.rules.rooms.$roomCode['.read'].includes('members'));
  assert.equal(parsed.rules.chat.$roomCode['.write'], false);
  assert.equal(parsed.rules.queues['.read'], false);
  assert.equal(parsed.rules.queues['.write'], false);
});
