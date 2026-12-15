import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

export class UserError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const usernamePattern = /^[\p{L}\p{N}_.-]{3,24}$/u;

/**
 * Usernames are case-insensitive: "Jan" and "jan" are the same account.
 * The map key is the lowercased name, the original spelling is kept for display.
 */
export function normalizeUsername(username) {
  return String(username ?? '').trim().normalize('NFC').toLowerCase();
}

export class UserStore {
  constructor({ bcryptRounds = 10, onChange = () => {} } = {}) {
    this.bcryptRounds = bcryptRounds;
    this.onChange = onChange;
    this.usersByName = new Map();
    this.usersById = new Map();
  }

  load(users = []) {
    for (const user of users) {
      this.usersByName.set(normalizeUsername(user.username), user);
      this.usersById.set(user.id, user);
    }
  }

  snapshot() {
    return [...this.usersById.values()];
  }

  async register(username, password) {
    const displayName = String(username ?? '').trim().normalize('NFC');
    if (!usernamePattern.test(displayName)) {
      throw new UserError('INVALID_USERNAME', 'Username must have 3-24 characters (letters, digits, _ . -).');
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 72) {
      throw new UserError('INVALID_PASSWORD', 'Password must have 6-72 characters.');
    }
    const key = normalizeUsername(displayName);
    if (this.usersByName.has(key)) {
      throw new UserError('USERNAME_TAKEN', 'Username is already taken.');
    }
    const passwordHash = await bcrypt.hash(password, this.bcryptRounds);
    const user = {
      id: crypto.randomUUID(),
      username: displayName,
      passwordHash,
      createdAt: new Date().toISOString()
    };
    // Hashing is async, so the check above may be outdated by now. The final
    // check and the insert run synchronously together, which makes them atomic
    // with respect to every other request handled by the event loop.
    if (!this.insertIfAbsent(key, user)) {
      throw new UserError('USERNAME_TAKEN', 'Username is already taken.');
    }
    return toPublicUser(user);
  }

  insertIfAbsent(key, user) {
    if (this.usersByName.has(key)) return false;
    this.usersByName.set(key, user);
    this.usersById.set(user.id, user);
    this.onChange();
    return true;
  }

  async verifyCredentials(username, password) {
    const user = this.usersByName.get(normalizeUsername(username));
    if (!user || typeof password !== 'string') return null;
    const matches = await bcrypt.compare(password, user.passwordHash);
    return matches ? toPublicUser(user) : null;
  }

  getById(id) {
    const user = this.usersById.get(id);
    return user ? toPublicUser(user) : null;
  }

  getByUsername(username) {
    const user = this.usersByName.get(normalizeUsername(username));
    return user ? toPublicUser(user) : null;
  }

  list() {
    return [...this.usersById.values()].map(toPublicUser);
  }
}

export function toPublicUser(user) {
  return { id: user.id, username: user.username };
}
