import test from 'node:test';
import assert from 'node:assert/strict';
import { GameRoomManager, RoomBroadcast } from './gameRoomManager';

test('room creation, joining, ready status, start, and live chat work end-to-end', () => {
  const broadcasts: RoomBroadcast[] = [];
  const manager = new GameRoomManager((msg) => broadcasts.push(msg));

  const alice = { uid: 'u_alice', displayName: 'Alice', avatarId: 'crown' as const, isGuest: false };
  const bob = { uid: 'u_bob', displayName: 'Bob', avatarId: 'lion' as const, isGuest: false };

  const room = manager.createRoom(alice, { name: 'Salon Alpha', mode: '2p', isPrivate: true });
  assert.equal(room.roomCode.length, 6);
  assert.equal(room.state.players.length, 1);

  manager.joinRoom(bob, room.roomCode);
  assert.equal(room.state.players.length, 2);

  manager.setReady(alice.uid, room.roomCode, true);
  manager.setReady(bob.uid, room.roomCode, true);
  manager.startHostMatch(alice.uid, room.roomCode);

  assert.equal(room.state.status, 'playing');

  // Bob cannot roll on Alice's turn
  assert.throws(() => manager.rollDice(bob.uid, room.roomCode), /not your turn/);

  // Alice rolls with version lock
  const expectedVer = room.state.version;
  manager.rollDice(alice.uid, room.roomCode, expectedVer);
  // Stale duplicate roll fails
  assert.throws(() => manager.rollDice(alice.uid, room.roomCode, expectedVer), /duplicate/);

  // Chat and reaction
  manager.sendChat(alice.uid, room.roomCode, 'Good luck!');
  const chatMsg = room.chat[room.chat.length - 1];
  assert.equal(chatMsg.text, 'Good luck!');
  manager.reactToChat(bob.uid, room.roomCode, chatMsg.id, '🔥');
  assert.deepEqual(chatMsg.reactions['🔥'], [bob.uid]);

  // Rejoin restores connected state
  room.state.players[1].connected = false;
  manager.joinRoom(bob, room.roomCode);
  assert.equal(room.state.players[1].connected, true);
});

test('public matchmaking pairs two 2p players automatically', () => {
  const manager = new GameRoomManager(() => {});
  const p1 = { uid: 'm1', displayName: 'Player1', avatarId: 'falcon' as const, isGuest: true };
  const p2 = { uid: 'm2', displayName: 'Player2', avatarId: 'lotus' as const, isGuest: true };

  assert.equal(manager.joinMatchmaking(p1, '2p'), null);
  assert.equal(manager.getQueueCounts()['2p'], 1);

  const matchedRoom = manager.joinMatchmaking(p2, '2p');
  assert.ok(matchedRoom !== null);
  assert.equal(matchedRoom.state.status, 'playing');
  assert.equal(matchedRoom.state.players.length, 2);
  assert.equal(manager.getQueueCounts()['2p'], 0);
});

test('room switching cleans up previous lobby, rejects switching mid-match, and updates lobby profile', () => {
  const manager = new GameRoomManager(() => {});
  const alice = { uid: 'u_a', displayName: 'Alice', avatarId: 'crown' as const, isGuest: false };
  const bob = { uid: 'u_b', displayName: 'Bob', avatarId: 'lion' as const, isGuest: false };

  const r1 = manager.createRoom(alice, { name: 'R1', mode: '2p', isPrivate: false });
  const r2 = manager.createRoom(bob, { name: 'R2', mode: '2p', isPrivate: false });

  // Alice joins R2 while previously alone in R1 -> R1 closes cleanly
  manager.joinRoom(alice, r2.roomCode);
  assert.equal(manager.getRoom(r1.roomCode), undefined);
  assert.equal(r2.state.players.length, 2);

  // Lobby profile update reflects in room state
  manager.updateLobbyProfile(alice.uid, 'Alice Prime', 'lotus');
  assert.equal(r2.state.players.find((p) => p.uid === alice.uid)?.displayName, 'Alice Prime');
  assert.equal(r2.state.players.find((p) => p.uid === alice.uid)?.avatarId, 'lotus');

  // Start R2 -> creating/joining another room while playing throws
  manager.setReady(bob.uid, r2.roomCode, true);
  manager.setReady(alice.uid, r2.roomCode, true);
  manager.startHostMatch(bob.uid, r2.roomCode);
  assert.throws(() => manager.createRoom(alice, { mode: '2p', isPrivate: true }), /active match in progress/);
});

test('4p matchmaking notifies queue updates and resigning from bot match stops the room', () => {
  const queueEvents: Array<{ uids: string[]; count4p: number }> = [];
  const manager = new GameRoomManager(
    () => {},
    undefined,
    (uids, queues) => queueEvents.push({ uids, count4p: queues['4p'] })
  );

  const u1 = { uid: 'q1', displayName: 'Q1', avatarId: 'crown' as const, isGuest: true };
  const u2 = { uid: 'q2', displayName: 'Q2', avatarId: 'falcon' as const, isGuest: true };
  manager.joinMatchmaking(u1, '4p');
  manager.joinMatchmaking(u2, '4p');
  assert.ok(queueEvents.some((e) => e.count4p === 2 && e.uids.includes('q1')));

  const botRoom = manager.createRoom(u1, { mode: '4p', isPrivate: true, withBots: true });
  // Switching from queue to room removed u1 from queue
  assert.equal(manager.getQueueCounts()['4p'], 1);
  manager.leaveRoom(u1.uid, botRoom.roomCode);
  assert.equal(botRoom.state.status, 'finished');
  assert.equal(botRoom.botTimers.length, 0);
});

