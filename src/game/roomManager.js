import crypto from 'node:crypto';
import { GameStatus } from './game.js';
import { Room } from './room.js';
import { isSupportedLanguage } from './wordRules.js';

export class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class RoomManager {
  constructor(deps) {
    this.deps = deps;
    this.rooms = new Map();
  }

  createRoom(owner, input = {}) {
    const { config, userStore } = this.deps;
    const name = String(input.name ?? '').trim();
    if (name.length < 1 || name.length > 40) {
      throw new RoomError(400, 'Room name must have 1-40 characters.');
    }
    const visibility = input.visibility ?? 'public';
    if (!['public', 'private'].includes(visibility)) {
      throw new RoomError(400, 'Visibility must be "public" or "private".');
    }
    const language = input.language ?? 'cs';
    if (!isSupportedLanguage(language)) {
      throw new RoomError(400, 'Language must be "cs" or "en".');
    }
    const turnSeconds = input.turnSeconds === undefined ? config.defaultTurnSeconds : Number(input.turnSeconds);
    if (!Number.isInteger(turnSeconds) || turnSeconds < config.minTurnSeconds || turnSeconds > config.maxTurnSeconds) {
      throw new RoomError(400, `Turn limit must be an integer between ${config.minTurnSeconds} and ${config.maxTurnSeconds} seconds.`);
    }

    const allowedUserIds = [];
    if (visibility === 'private') {
      const names = Array.isArray(input.allowedUsers) ? input.allowedUsers : [];
      const unknown = [];
      for (const username of names) {
        const user = userStore.getByUsername(username);
        if (user) allowedUserIds.push(user.id);
        else unknown.push(username);
      }
      if (unknown.length > 0) {
        throw new RoomError(400, `Unknown users: ${unknown.join(', ')}.`);
      }
    }

    const room = new Room({
      id: crypto.randomUUID(),
      name,
      owner,
      visibility,
      allowedUserIds,
      language,
      dictionaryCheck: Boolean(input.dictionaryCheck),
      turnSeconds
    }, { ...this.deps, onAbandoned: () => this.rooms.delete(room.id) });
    this.rooms.set(room.id, room);
    return room;
  }

  get(roomId) {
    return this.rooms.get(roomId) ?? null;
  }

  /**
   * Public rooms are listed for everyone, private ones only for the owner and invited users.
   * Rooms with a finished game are hidden until the owner starts a rematch; the owner
   * still sees them while moderation alerts are waiting to be delivered.
   */
  listFor(userId) {
    return [...this.rooms.values()]
      .filter((room) => room.game?.status !== GameStatus.FINISHED
        || (room.ownerId === userId && room.pendingNotifications.length > 0))
      .filter((room) => room.visibility === 'public' || room.ownerId === userId || room.allowedUserIds.has(userId))
      .map((room) => room.summary(userId));
  }
}
