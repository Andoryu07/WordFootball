import crypto from 'node:crypto';

export const WordStatus = Object.freeze({
  ACCEPTED: 'ACCEPTED',
  REJECTED_RULES: 'REJECTED_RULES',
  REJECTED_DICTIONARY: 'REJECTED_DICTIONARY',
  UNVERIFIED: 'UNVERIFIED'
});

export class WordLog {
  constructor({ onChange = () => {} } = {}) {
    this.onChange = onChange;
    this.entries = [];
  }

  load(entries = []) {
    this.entries.push(...entries);
  }

  snapshot() {
    return this.entries;
  }

  add({ word, userId, username, roomId, roomName, status, reason = null }) {
    const entry = {
      id: crypto.randomUUID(),
      word,
      userId,
      username,
      roomId,
      roomName,
      status,
      reason,
      createdAt: new Date().toISOString()
    };
    this.entries.push(entry);
    this.onChange();
    return entry;
  }

  /**
   * Every filter is optional and they can be combined freely.
   */
  find({ roomId, userId, username, contains, status } = {}) {
    const needle = contains ? String(contains).toLocaleLowerCase() : null;
    const usernameKey = username ? String(username).toLocaleLowerCase() : null;
    return this.entries.filter((entry) =>
      (!roomId || entry.roomId === roomId) &&
      (!userId || entry.userId === userId) &&
      (!usernameKey || entry.username.toLocaleLowerCase() === usernameKey) &&
      (!status || entry.status === status) &&
      (!needle || entry.word.toLocaleLowerCase().includes(needle))
    );
  }
}
