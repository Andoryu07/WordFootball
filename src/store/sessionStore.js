import crypto from 'node:crypto';

export class SessionStore {
  constructor({ ttlMs = 12 * 60 * 60 * 1000 } = {}) {
    this.ttlMs = ttlMs;
    this.sessions = new Map();
  }

  create(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, { userId, expiresAt: Date.now() + this.ttlMs });
    return token;
  }

  resolve(token) {
    if (typeof token !== 'string' || !token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (session.expiresAt < Date.now()) {
      this.sessions.delete(token);
      return null;
    }
    session.expiresAt = Date.now() + this.ttlMs;
    return session.userId;
  }

  destroy(token) {
    this.sessions.delete(token);
  }
}
