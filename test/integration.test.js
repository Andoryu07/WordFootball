import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { DictionaryVerdict } from '../src/game/dictionaryService.js';
import { startServer } from './helpers.js';

test('REST and WebSocket reject unauthenticated access', async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  for (const path of ['/api/words', '/api/rooms', '/api/users', '/api/rooms/x/state']) {
    assert.equal((await server.request('GET', path)).status, 401, path);
  }
  const anonymous = server.connect(null, 'whatever');
  assert.equal((await anonymous.closed).code, 4001);
  const forged = server.connect('forged-token', 'whatever');
  assert.equal((await forged.closed).code, 4001);
});

test('registration rejects case-insensitive username collisions', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  assert.equal((await server.request('POST', '/api/auth/register', { body: { username: 'Jan', password: 'secret1' } })).status, 201);
  assert.equal((await server.request('POST', '/api/auth/register', { body: { username: 'jAN', password: 'secret1' } })).status, 409);
});

test('full game: rules, dictionary rejection, moderation alert, ban and word log', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');

  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token,
    body: { name: 'Test', language: 'en', dictionaryCheck: true }
  });

  const aliceWs = server.connect(alice.token, room.id);
  await aliceWs.waitForType('room_state');
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);

  bobWs.send({ type: 'start_game' });
  assert.match((await bobWs.waitForType('error')).message, /owner/);

  aliceWs.send({ type: 'start_game' });
  const started = await bobWs.waitForState((s) => s.game?.status === 'PLAYING');
  assert.equal(started.game.currentPlayerId, alice.user.id);
  assert.ok(started.game.turnEndsAt > Date.now());

  bobWs.send({ type: 'submit_word', word: 'apple' });
  assert.match((await bobWs.waitForType('error')).message, /not your turn/);

  aliceWs.send({ type: 'submit_word', word: 'Apple' });
  let result = await bobWs.waitForType('word_result');
  assert.equal(result.status, 'ACCEPTED');

  bobWs.send({ type: 'submit_word', word: 'banana' });
  result = await bobWs.waitForType('word_result');
  assert.equal(result.status, 'REJECTED_RULES');
  let state = await bobWs.waitForState((s) => s.game.players.find((p) => p.userId === bob.user.id).lives === 2);
  assert.equal(state.game.currentPlayerId, alice.user.id);
  assert.equal(state.game.requiredLetter, 'e');

  aliceWs.send({ type: 'submit_word', word: 'apple' });
  result = await aliceWs.waitFor((m) => m.type === 'word_result' && m.status === 'REJECTED_RULES' && m.word === 'apple');
  assert.equal(result.status, 'REJECTED_RULES');
  assert.match(result.reason, /already used/);

  bobWs.send({ type: 'submit_word', word: 'egg' });
  result = await aliceWs.waitFor((m) => m.type === 'word_result' && m.word === 'egg');
  assert.equal(result.status, 'ACCEPTED');

  bobWs.send({ type: 'submit_word', word: '123' });
  assert.equal((await bobWs.waitForType('error')).type, 'error');
  assert.deepEqual(server.dictionary.calls, ['apple', 'egg']);

  server.dictionary.verdicts.set('gzzq', DictionaryVerdict.INVALID);
  aliceWs.send({ type: 'submit_word', word: 'gzzq' });
  result = await aliceWs.waitFor((m) => m.type === 'word_result' && m.word === 'gzzq');
  assert.equal(result.status, 'REJECTED_DICTIONARY');
  const ownAlert = await aliceWs.waitForType('moderation_alert');
  assert.equal(ownAlert.alert.userId, alice.user.id);

  server.dictionary.verdicts.set('golf', DictionaryVerdict.INVALID);
  bobWs.send({ type: 'submit_word', word: 'golf' });
  const { alert } = await aliceWs.waitFor((m) => m.type === 'moderation_alert');
  assert.equal(alert.word, 'golf');
  assert.equal(alert.username, 'bob');
  assert.ok(alert.reason);
  assert.equal(bobWs.messages.some((m) => m.type === 'moderation_alert'), false);

  aliceWs.send({ type: 'ban_user', userId: bob.user.id });
  assert.equal((await bobWs.closed).code, 4005);
  state = await aliceWs.waitForState((s) => s.game.status === 'FINISHED');
  assert.equal(state.game.winnerId, alice.user.id);
  assert.deepEqual(state.bannedUsers.map((u) => u.userId), [bob.user.id]);

  const bobAgain = server.connect(bob.token, room.id);
  assert.equal((await bobAgain.closed).code, 4005);
  assert.equal((await server.request('GET', `/api/rooms/${room.id}/state`, { token: bob.token })).status, 403);

  const all = await server.request('GET', '/api/words', { token: bob.token });
  assert.deepEqual(all.body.words.map((w) => [w.word, w.status]), [
    ['apple', 'ACCEPTED'],
    ['banana', 'REJECTED_RULES'],
    ['apple', 'REJECTED_RULES'],
    ['egg', 'ACCEPTED'],
    ['gzzq', 'REJECTED_DICTIONARY'],
    ['golf', 'REJECTED_DICTIONARY']
  ]);
  const bobWords = await server.request('GET', `/api/words?userId=${bob.user.id}&contains=G`, { token: alice.token });
  assert.deepEqual(bobWords.body.words.map((w) => w.word), ['egg', 'golf']);
  const roomWords = await server.request('GET', `/api/rooms/${room.id}/words?contains=PP`, { token: alice.token });
  assert.equal(roomWords.body.count, 2);
  const userWords = await server.request('GET', `/api/users/${alice.user.id}/words`, { token: alice.token });
  assert.equal(userWords.body.count, 3);
  assert.equal((await server.request('GET', '/api/words?roomId=nope', { token: alice.token })).body.count, 0);

  aliceWs.close();
});

test('dictionary outage accepts the word as unverified without notifying the owner', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Outage', language: 'cs', dictionaryCheck: true }
  });
  const aliceWs = server.connect(alice.token, room.id);
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);
  aliceWs.send({ type: 'start_game' });
  await aliceWs.waitForState((s) => s.game?.status === 'PLAYING');

  server.dictionary.verdicts.set('prach', DictionaryVerdict.UNAVAILABLE);
  aliceWs.send({ type: 'submit_word', word: 'prach' });
  const result = await aliceWs.waitForType('word_result');
  assert.equal(result.status, 'UNVERIFIED');
  const state = await aliceWs.waitForState((s) => s.game.lastWord === 'prach');
  assert.equal(state.game.requiredLetter, 'ch');

  bobWs.send({ type: 'submit_word', word: 'chata' });
  assert.equal((await aliceWs.waitFor((m) => m.type === 'word_result' && m.word === 'chata')).status, 'ACCEPTED');
  assert.equal(aliceWs.messages.some((m) => m.type === 'moderation_alert'), false);
  assert.equal(server.wordLog.find({ status: 'UNVERIFIED' }).length, 1);

  aliceWs.close();
  bobWs.close();
});

test('alerts for an offline owner are queued and delivered on reconnect', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Queue', language: 'en', dictionaryCheck: true }
  });
  let aliceWs = server.connect(alice.token, room.id);
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);
  aliceWs.send({ type: 'start_game' });
  await aliceWs.waitForState((s) => s.game?.status === 'PLAYING');
  aliceWs.send({ type: 'submit_word', word: 'tree' });
  await bobWs.waitForState((s) => s.game.currentPlayerId === bob.user.id);

  await aliceWs.close();
  await bobWs.waitForState((s) => s.members.length === 1);

  server.dictionary.verdicts.set('eqqx', DictionaryVerdict.INVALID);
  bobWs.send({ type: 'submit_word', word: 'eqqx' });
  assert.equal((await bobWs.waitFor((m) => m.type === 'word_result' && m.word === 'eqqx')).status, 'REJECTED_DICTIONARY');

  aliceWs = server.connect(alice.token, room.id);
  const { alert } = await aliceWs.waitForType('moderation_alert');
  assert.equal(alert.word, 'eqqx');
  assert.equal(server.roomManager.get(room.id).pendingNotifications.length, 0);

  aliceWs.close();
  bobWs.close();
});

test('server timer costs a life when the turn limit expires and keeps running without clients', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Timer', language: 'en', turnSeconds: 1 }
  });
  const aliceWs = server.connect(alice.token, room.id);
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);
  aliceWs.send({ type: 'start_game' });
  await aliceWs.waitForState((s) => s.game?.status === 'PLAYING');

  const timeout = await bobWs.waitForType('turn_timeout', 3000);
  assert.equal(timeout.userId, alice.user.id);
  await bobWs.close();
  await aliceWs.close();

  await new Promise((resolve) => setTimeout(resolve, 2500));
  const { body } = await server.request('GET', `/api/rooms/${room.id}/state`, { token: alice.token });
  const lives = Object.fromEntries(body.game.players.map((p) => [p.userId, p.lives]));
  assert.ok(lives[alice.user.id] + lives[bob.user.id] <= 3, 'timer kept running while nobody was connected');
});

test('private rooms are only accessible to invited users', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const carol = await server.login('carol');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Secret', visibility: 'private', allowedUsers: ['BOB'] }
  });

  assert.equal((await server.request('GET', '/api/rooms', { token: carol.token })).body.rooms.length, 0);
  assert.equal((await server.request('GET', '/api/rooms', { token: bob.token })).body.rooms.length, 1);
  assert.equal((await server.connect(carol.token, room.id).closed).code, 4003);
  assert.equal((await server.request('GET', `/api/rooms/${room.id}/state`, { token: carol.token })).status, 403);

  const bobWs = server.connect(bob.token, room.id);
  await bobWs.waitForType('room_state');
  bobWs.close();
});

test('users and words survive a restart, passwords stay hashed', async () => {
  const first = await startServer();
  const alice = await first.login('alice');
  const { body: { room } } = await first.request('POST', '/api/rooms', { token: alice.token, body: { name: 'P' } });
  first.wordLog.add({ word: 'pes', userId: alice.user.id, username: 'alice', roomId: room.id, roomName: 'P', status: 'ACCEPTED' });
  await first.close();

  const second = await startServer({ dataFile: first.dataFile });
  try {
    const login = await second.request('POST', '/api/auth/login', { body: { username: 'Alice', password: 'secret1' } });
    assert.equal(login.status, 200);
    const words = await second.request('GET', '/api/words', { token: login.body.token });
    assert.equal(words.body.count, 1);
    const raw = (await import('node:fs')).readFileSync(first.dataFile, 'utf8');
    assert.ok(!raw.includes('secret1'));
  } finally {
    await second.close();
  }
});

test('finished match leaves the room list, returns on rematch and is deleted once empty', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Finish', language: 'en' }
  });
  const listed = async () => (await server.request('GET', '/api/rooms', { token: bob.token })).body.rooms.map((r) => r.id);
  const stateStatus = async () => (await server.request('GET', `/api/rooms/${room.id}/state`, { token: bob.token })).status;
  const aliceWs = server.connect(alice.token, room.id);
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);

  const playToEnd = async () => {
    aliceWs.send({ type: 'start_game' });
    await aliceWs.waitForType('game_started');
    assert.deepEqual(await listed(), [room.id]);
    // Bob keeps repeating "tree" until he runs out of lives.
    aliceWs.send({ type: 'submit_word', word: 'tree' });
    await aliceWs.waitForType('word_result');
    for (const word of ['eagle', 'edge', 'else']) {
      bobWs.send({ type: 'submit_word', word: 'tree' });
      await aliceWs.waitForType('word_result');
      if (word === 'else') break;
      aliceWs.send({ type: 'submit_word', word });
      await aliceWs.waitForType('word_result');
    }
    assert.equal((await aliceWs.waitForType('game_over')).winnerId, alice.user.id);
  };

  await playToEnd();
  assert.deepEqual(await listed(), []);
  assert.equal(await stateStatus(), 200);

  await playToEnd();
  assert.deepEqual(await listed(), []);

  await bobWs.close();
  await aliceWs.waitForState((s) => s.game?.status === 'FINISHED' && s.members.length === 1);
  assert.equal(await stateStatus(), 200);
  await aliceWs.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await stateStatus(), 404);
  assert.equal(server.roomManager.rooms.size, 0);
  assert.equal((await server.connect(bob.token, room.id).closed).code, 4004);
  assert.equal((await server.request('GET', `/api/words?roomId=${room.id}`, { token: bob.token })).body.count, 12);
});

test('room is deleted when the game finishes after everybody left', async (t) => {
  const server = await startServer({ config: { startingLives: 1 } });
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Empty', language: 'en', turnSeconds: 1 }
  });
  const aliceWs = server.connect(alice.token, room.id);
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);
  aliceWs.send({ type: 'start_game' });
  await aliceWs.waitForType('game_started');
  await Promise.all([aliceWs.close(), bobWs.close()]);
  assert.ok(server.roomManager.get(room.id), 'a running game survives without clients');
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.equal(server.roomManager.get(room.id), null);
});

test('finished room with undelivered alerts is kept for the owner until they are delivered', async (t) => {
  const server = await startServer({ config: { startingLives: 1 } });
  t.after(() => server.close());
  const alice = await server.login('alice');
  const bob = await server.login('bob');
  const { body: { room } } = await server.request('POST', '/api/rooms', {
    token: alice.token, body: { name: 'Alerts', language: 'en', dictionaryCheck: true }
  });
  let aliceWs = server.connect(alice.token, room.id);
  const bobWs = server.connect(bob.token, room.id);
  await aliceWs.waitForState((s) => s.members.length === 2);
  aliceWs.send({ type: 'start_game' });
  await aliceWs.waitForState((s) => s.game?.status === 'PLAYING');
  aliceWs.send({ type: 'submit_word', word: 'tree' });
  await bobWs.waitForState((s) => s.game.currentPlayerId === bob.user.id);
  await aliceWs.close();
  await bobWs.waitForState((s) => s.members.length === 1);

  server.dictionary.verdicts.set('eqqx', DictionaryVerdict.INVALID);
  bobWs.send({ type: 'submit_word', word: 'eqqx' });
  await bobWs.waitForState((s) => s.game.status === 'FINISHED');
  await bobWs.close();
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.ok(server.roomManager.get(room.id), 'room with a queued alert is not deleted');
  const ownerRooms = (await server.request('GET', '/api/rooms', { token: alice.token })).body.rooms;
  assert.deepEqual(ownerRooms.map((r) => [r.id, r.pendingAlerts]), [[room.id, 1]]);
  assert.equal((await server.request('GET', '/api/rooms', { token: bob.token })).body.rooms.length, 0);

  aliceWs = server.connect(alice.token, room.id);
  const { alert } = await aliceWs.waitForType('moderation_alert');
  assert.equal(alert.word, 'eqqx');
  await aliceWs.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(server.roomManager.get(room.id), null);
});

test('malformed upgrade requests do not crash the server', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { port } = server.server.address();
  for (const head of ['GET // HTTP/1.1', 'GET /ws?roomId=x HTTP/1.1\r\nCookie: token=%']) {
    await new Promise((resolve) => {
      const socket = net.connect(port, 'localhost', () => {
        socket.write(`${head}\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n`
          + 'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
      });
      socket.on('error', () => {});
      // Either the socket is dropped or a close frame arrives.
      socket.once('data', () => socket.destroy());
      socket.on('close', resolve);
    });
  }
  const response = await fetch(`http://localhost:${port}/api/words`, { headers: { Cookie: 'token=%' } });
  assert.equal(response.status, 401);
});
