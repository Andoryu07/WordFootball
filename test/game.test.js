import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, GameStatus } from '../src/game/game.js';

const players = [
  { userId: 'a', username: 'A' },
  { userId: 'b', username: 'B' },
  { userId: 'c', username: 'C' }
];

test('rotates turns and skips eliminated players', () => {
  const game = new Game({ players, language: 'cs', lives: 1, turnSeconds: 20 });
  assert.equal(game.currentPlayer.userId, 'a');
  game.advance();
  assert.equal(game.currentPlayer.userId, 'b');
  assert.ok(game.loseLife('b'));
  game.advance();
  assert.equal(game.currentPlayer.userId, 'c');
  game.advance();
  assert.equal(game.currentPlayer.userId, 'a');
});

test('last remaining player wins', () => {
  const game = new Game({ players: players.slice(0, 2), language: 'en', lives: 2, turnSeconds: 20 });
  game.loseLife('a');
  game.advance();
  assert.equal(game.status, GameStatus.PLAYING);
  game.loseLife('a');
  game.advance();
  assert.equal(game.status, GameStatus.FINISHED);
  assert.equal(game.winnerId, 'b');
});

test('every new turn gets a new id and deadline', () => {
  const game = new Game({ players, language: 'cs', lives: 3, turnSeconds: 20, now: 1000 });
  assert.equal(game.turnEndsAt, 21000);
  const firstTurn = game.turnId;
  game.advance(5000);
  assert.equal(game.turnEndsAt, 25000);
  assert.notEqual(game.turnId, firstTurn);
});
