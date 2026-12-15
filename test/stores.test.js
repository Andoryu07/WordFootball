import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserStore } from '../src/store/userStore.js';
import { WordLog, WordStatus } from '../src/store/wordLog.js';

test('usernames are case-insensitive and unique even for concurrent registrations', async () => {
  const store = new UserStore({ bcryptRounds: 4 });
  const results = await Promise.allSettled([
    store.register('Jan', 'secret1'),
    store.register('jan', 'secret2'),
    store.register('JAN', 'secret3')
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(store.list().length, 1);
});

test('stores only a bcrypt hash of the password', async () => {
  const store = new UserStore({ bcryptRounds: 4 });
  await store.register('alice', 'secret1');
  const [stored] = store.snapshot();
  assert.notEqual(stored.passwordHash, 'secret1');
  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.ok(await store.verifyCredentials('ALICE', 'secret1'));
  assert.equal(await store.verifyCredentials('alice', 'wrong'), null);
});

test('word log filters are combinable and substring search is case-insensitive', () => {
  const log = new WordLog();
  log.add({ word: 'Žába', userId: 'u1', username: 'a', roomId: 'r1', roomName: 'R1', status: WordStatus.ACCEPTED });
  log.add({ word: 'auto', userId: 'u2', username: 'b', roomId: 'r1', roomName: 'R1', status: WordStatus.ACCEPTED });
  log.add({ word: 'obal', userId: 'u1', username: 'a', roomId: 'r2', roomName: 'R2', status: WordStatus.REJECTED_RULES });
  assert.equal(log.find().length, 3);
  assert.equal(log.find({ roomId: 'r1' }).length, 2);
  assert.equal(log.find({ userId: 'u1' }).length, 2);
  assert.equal(log.find({ contains: 'ŽÁ' }).length, 1);
  assert.equal(log.find({ contains: 'A', userId: 'u1', roomId: 'r2' }).length, 1);
  assert.equal(log.find({ contains: 'x' }).length, 0);
});
