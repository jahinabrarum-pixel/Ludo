import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDiceRoll,
  applyTokenMove,
  chooseBestBotMove,
  createInitialGameState,
  createPlayerSlot,
  forfeitPlayer,
  getLegalMoves,
  startGame,
  voteForDraw,
} from './ludoEngine';
import { getGlobalTrackIndex, getTokenBoardCoord, MAIN_TRACK_COORDS, SAFE_TRACK_INDICES } from './boardGeometry';

function makeTwoPlayerPlayingState() {
  const p1 = createPlayerSlot({ uid: 'u1', displayName: 'Alice', avatarId: 'crown', color: 'red', isReady: true });
  const p2 = createPlayerSlot({ uid: 'u2', displayName: 'Bob', avatarId: 'lion', color: 'yellow', isReady: true });
  const lobby = createInitialGameState({ roomCode: 'TEST01', mode: '2p', players: [p1, p2], now: 1000 });
  return startGame(lobby, 2000);
}

test('board geometry maps 52 outer cells and wraps cleanly', () => {
  assert.equal(MAIN_TRACK_COORDS.length, 52);
  assert.equal(getGlobalTrackIndex('red', 0), 0);
  assert.equal(getGlobalTrackIndex('yellow', 0), 26);
  assert.equal(getGlobalTrackIndex('yellow', 26), 0); // wraps past 51
  assert.equal(getGlobalTrackIndex('red', 51), null); // home stretch
  assert.deepEqual(getTokenBoardCoord('red', 0, 56), { row: 7, col: 6.15 });
});

test('cannot leave yard without rolling a 6', () => {
  let state = makeTwoPlayerPlayingState();
  state = applyDiceRoll(state, 'u1', 4, 3000);
  // No legal moves, auto-advances to u2
  assert.equal(state.activePlayerIndex, 1);
  assert.equal(state.phase, 'awaiting_roll');
  assert.equal(state.lastEvent?.type, 'no_moves');
});

test('rolling a 6 deploys token and grants a bonus roll', () => {
  let state = makeTwoPlayerPlayingState();
  state = applyDiceRoll(state, 'u1', 6, 3000);
  assert.equal(state.phase, 'awaiting_move');
  assert.equal(state.legalMoves.length, 4);
  state = applyTokenMove(state, 'u1', 0, 3500);
  assert.equal(state.players[0].tokens[0].progress, 0);
  assert.equal(state.activePlayerIndex, 0); // bonus roll!
  assert.equal(state.phase, 'awaiting_roll');
  assert.equal(state.consecutiveSixes, 1);
});

test('three consecutive 6s forfeits turn', () => {
  let state = makeTwoPlayerPlayingState();
  state = applyDiceRoll(state, 'u1', 6, 3000);
  state = applyTokenMove(state, 'u1', 0, 3100);
  state = applyDiceRoll(state, 'u1', 6, 3200);
  state = applyTokenMove(state, 'u1', 0, 3300);
  assert.equal(state.consecutiveSixes, 2);
  state = applyDiceRoll(state, 'u1', 6, 3400);
  assert.equal(state.activePlayerIndex, 1); // forfeited to u2
  assert.equal(state.consecutiveSixes, 0);
  assert.equal(state.lastEvent?.type, 'triple_six_forfeit');
});

test('capturing opponent on non-safe cell sends them to yard and grants bonus roll', () => {
  let state = makeTwoPlayerPlayingState();
  // Place yellow token 0 at progress 28 -> global (26 + 28) % 52 = 2 (non-safe!)
  state.players[1].tokens[0].progress = 28;
  // Place red token 0 at progress 0 -> global 0; rolling 2 lands on global 2!
  state.players[0].tokens[0].progress = 0;

  state = applyDiceRoll(state, 'u1', 2, 4000);
  const moves = state.legalMoves;
  assert.equal(moves.length, 1);
  assert.equal(moves[0].capturedTokens.length, 1);

  state = applyTokenMove(state, 'u1', 0, 4100);
  assert.equal(state.players[1].tokens[0].progress, -1); // sent back to yard
  assert.equal(state.players[0].captures, 1);
  assert.equal(state.activePlayerIndex, 0); // capture bonus turn!
});

test('safe cells protect opponent tokens from capture', () => {
  let state = makeTwoPlayerPlayingState();
  // Global index 8 is a star safe cell
  assert.ok(SAFE_TRACK_INDICES.has(8));
  // Yellow token at progress 34 -> (26 + 34) % 52 = 8
  state.players[1].tokens[0].progress = 34;
  // Red token at progress 5 -> global 5; rolling 3 lands on global 8
  state.players[0].tokens[0].progress = 5;

  const legal = getLegalMoves(state, 'red', 3);
  assert.equal(legal[0].capturedTokens.length, 0);

  state = applyDiceRoll(state, 'u1', 3, 4000);
  state = applyTokenMove(state, 'u1', 0, 4100);
  assert.equal(state.players[1].tokens[0].progress, 34); // untouched
  assert.equal(state.activePlayerIndex, 1); // no capture, turn switches
});

test('exact roll required to enter home and 4th token home wins match', () => {
  let state = makeTwoPlayerPlayingState();
  state.players[0].tokens[0].progress = 56;
  state.players[0].tokens[1].progress = 56;
  state.players[0].tokens[2].progress = 56;
  state.players[0].tokens[3].progress = 53; // needs exact 3 to finish
  state.players[0].finishedCount = 3;

  // Rolling 4 overshoots -> no legal moves
  const overshootMoves = getLegalMoves(state, 'red', 4);
  assert.equal(overshootMoves.length, 0);

  // Rolling 3 finishes token 3 and wins
  state = applyDiceRoll(state, 'u1', 3, 5000);
  state = applyTokenMove(state, 'u1', 3, 5100);
  assert.equal(state.status, 'finished');
  assert.equal(state.winnerUid, 'u1');
  assert.equal(state.players[0].rank, 1);
});

test('prevents out-of-turn rolls and duplicate move submissions', () => {
  let state = makeTwoPlayerPlayingState();
  assert.throws(() => applyDiceRoll(state, 'u2', 6, 3000), /not your turn/);
  state = applyDiceRoll(state, 'u1', 6, 3000);
  assert.throws(() => applyDiceRoll(state, 'u1', 4, 3100), /Cannot roll/);
  state = applyTokenMove(state, 'u1', 0, 3200);
  assert.throws(() => applyTokenMove(state, 'u1', 0, 3300), /No move expected/);
});

test('draw voting and forfeit finish match cleanly', () => {
  let state = makeTwoPlayerPlayingState();
  state = voteForDraw(state, 'u1', 4000);
  assert.equal(state.status, 'playing');
  state = voteForDraw(state, 'u2', 4100);
  assert.equal(state.status, 'finished');
  assert.equal(state.isDraw, true);

  let state2 = makeTwoPlayerPlayingState();
  state2 = forfeitPlayer(state2, 'u1', 'forfeit', 5000);
  assert.equal(state2.status, 'finished');
  assert.equal(state2.winnerUid, 'u2');
});

test('smart bot prefers winning move or capture', () => {
  let state = makeTwoPlayerPlayingState();
  state.players[0].tokens[0].progress = 54;
  state.players[0].tokens[1].progress = 2;
  state = applyDiceRoll(state, 'u1', 2, 5000);
  const chosen = chooseBestBotMove(state, 'red');
  assert.equal(chosen, 0); // token 0 finishes at 56!
});

test('multiple opponent tokens on same non-safe square are all captured', () => {
  let state = makeTwoPlayerPlayingState();
  state.players[1].tokens[0].progress = 28; // global 2
  state.players[1].tokens[1].progress = 28; // global 2
  state.players[0].tokens[0].progress = 0;  // global 0

  state = applyDiceRoll(state, 'u1', 2, 4000);
  assert.equal(state.legalMoves[0].capturedTokens.length, 2);
  state = applyTokenMove(state, 'u1', 0, 4100);
  assert.equal(state.players[1].tokens[0].progress, -1);
  assert.equal(state.players[1].tokens[1].progress, -1);
  assert.equal(state.players[0].captures, 2);
  assert.equal(state.activePlayerIndex, 0); // bonus turn
});

test('forfeit finishes match immediately when no connected human players remain', () => {
  const p1 = createPlayerSlot({ uid: 'u1', displayName: 'Human', avatarId: 'crown', color: 'red', isReady: true });
  const b1 = createPlayerSlot({ uid: 'b1', displayName: 'Vesper (AI)', avatarId: 'falcon', color: 'green', isBot: true, isReady: true });
  const b2 = createPlayerSlot({ uid: 'b2', displayName: 'Orion (AI)', avatarId: 'lion', color: 'yellow', isBot: true, isReady: true });
  const b3 = createPlayerSlot({ uid: 'b3', displayName: 'Cyrus (AI)', avatarId: 'griffin', color: 'blue', isBot: true, isReady: true });

  const lobby = createInitialGameState({ roomCode: 'BOT4P1', mode: '4p', players: [p1, b1, b2, b3], now: 1000 });
  const playing = startGame(lobby, 2000);

  const afterResign = forfeitPlayer(playing, 'u1', 'forfeit', 3000);
  assert.equal(afterResign.status, 'finished');
  assert.equal(afterResign.phase, 'finished');
  assert.equal(afterResign.players[0].connected, false);
});

test('4p match with two humans converts first leaver to AI steward and ends when last human leaves', () => {
  const p1 = createPlayerSlot({ uid: 'u1', displayName: 'H1', avatarId: 'crown', color: 'red', isReady: true });
  const p2 = createPlayerSlot({ uid: 'u2', displayName: 'H2', avatarId: 'lion', color: 'green', isReady: true });
  const b1 = createPlayerSlot({ uid: 'b1', displayName: 'Bot1', avatarId: 'falcon', color: 'yellow', isBot: true, isReady: true });
  const b2 = createPlayerSlot({ uid: 'b2', displayName: 'Bot2', avatarId: 'lotus', color: 'blue', isBot: true, isReady: true });

  let state = startGame(createInitialGameState({ roomCode: 'FOURP1', mode: '4p', players: [p1, p2, b1, b2], now: 1000 }), 2000);
  state = forfeitPlayer(state, 'u1', 'forfeit', 3000);
  assert.equal(state.status, 'playing');
  assert.equal(state.players[0].isBot, true);
  assert.equal(state.players[0].connected, false);

  state = forfeitPlayer(state, 'u2', 'forfeit', 4000);
  assert.equal(state.status, 'finished');
});

