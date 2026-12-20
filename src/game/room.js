import crypto from 'node:crypto';
import { Game, GameStatus } from './game.js';
import { DictionaryVerdict } from './dictionaryService.js';
import { followsChain, normalizeWord, validateWordFormat } from './wordRules.js';
import { WordStatus } from '../store/wordLog.js';

export const CloseCode = Object.freeze({
  UNAUTHORIZED: 4001,
  FORBIDDEN: 4003,
  NOT_FOUND: 4004,
  BANNED: 4005
});

/**
 * A room owns its game and serializes every action through a promise queue,
 * so messages of one room are processed strictly one after another while
 * other rooms keep running independently.
 *
 * Clients are transport-agnostic objects: { userId, username, send(message), close(code, reason) }.
 */
export class Room {
  constructor({ id, name, owner, visibility, allowedUserIds, language, dictionaryCheck, turnSeconds }, deps) {
    this.id = id;
    this.name = name;
    this.ownerId = owner.id;
    this.ownerName = owner.username;
    this.visibility = visibility;
    this.allowedUserIds = new Set(allowedUserIds);
    this.bannedUsers = new Map();
    this.language = language;
    this.dictionaryCheck = dictionaryCheck;
    this.turnSeconds = turnSeconds;
    this.createdAt = new Date().toISOString();
    this.pendingNotifications = [];
    this.game = null;
    this.clients = new Set();
    this.turnTimer = null;
    this.queue = Promise.resolve();
    this.closed = false;
    this.deps = deps;
  }

  enqueue(task) {
    const run = this.queue.then(task);
    this.queue = run.catch((err) => console.error(`Room ${this.id} task failed:`, err));
    return run;
  }

  isBanned(userId) {
    return this.bannedUsers.has(userId);
  }

  canAccess(userId) {
    if (this.isBanned(userId)) return { code: CloseCode.BANNED, message: 'You are banned from this room.' };
    if (this.visibility === 'private' && userId !== this.ownerId && !this.allowedUserIds.has(userId)) {
      return { code: CloseCode.FORBIDDEN, message: 'This room is private.' };
    }
    return null;
  }

  // ---- connections ------------------------------------------------------

  join(client) {
    if (this.closed) {
      client.close(CloseCode.NOT_FOUND, 'Room not found.');
      return false;
    }
    const denied = this.canAccess(client.userId);
    if (denied) {
      client.close(denied.code, denied.message);
      return false;
    }
    this.clients.add(client);
    client.send(this.stateMessage());
    if (client.userId === this.ownerId && this.pendingNotifications.length > 0) {
      for (const alert of this.pendingNotifications) {
        client.send({ type: 'moderation_alert', alert });
      }
      this.pendingNotifications = [];
    }
    this.broadcastState();
    return true;
  }

  leave(client) {
    if (this.clients.delete(client)) this.broadcastState();
    this.closeIfAbandoned();
  }

  /**
   * A room whose game is over is discarded once nobody is connected to it,
   * but not before the owner has received every queued moderation alert.
   */
  closeIfAbandoned() {
    if (this.closed || this.clients.size > 0 || this.game?.status !== GameStatus.FINISHED) return;
    if (this.pendingNotifications.length > 0) return;
    this.closed = true;
    this.deps.onAbandoned();
  }

  isOnline(userId) {
    for (const client of this.clients) {
      if (client.userId === userId) return true;
    }
    return false;
  }

  onlineMembers() {
    const members = new Map();
    for (const client of this.clients) {
      if (!members.has(client.userId)) {
        members.set(client.userId, { userId: client.userId, username: client.username });
      }
    }
    return [...members.values()];
  }

  sendTo(userId, message) {
    let delivered = false;
    for (const client of this.clients) {
      if (client.userId === userId) {
        client.send(message);
        delivered = true;
      }
    }
    return delivered;
  }

  broadcast(message) {
    for (const client of this.clients) client.send(message);
  }

  broadcastState() {
    this.broadcast(this.stateMessage());
  }

  // ---- messages ---------------------------------------------------------

  async handleMessage(client, message) {
    if (!this.clients.has(client)) return;
    switch (message?.type) {
      case 'start_game':
        return this.startGame(client);
      case 'submit_word':
        return this.submitWord(client, message.word);
      case 'update_settings':
        return this.updateSettings(client, message);
      case 'ban_user':
        return this.banUser(client, message.userId);
      case 'get_state':
        client.send(this.stateMessage());
        return;
      default:
        client.send({ type: 'error', message: 'Unknown message type.' });
    }
  }

  startGame(client) {
    if (client.userId !== this.ownerId) {
      return client.send({ type: 'error', message: 'Only the room owner can start the game.' });
    }
    if (this.game?.status === GameStatus.PLAYING) {
      return client.send({ type: 'error', message: 'The game is already running.' });
    }
    const players = this.onlineMembers().filter((m) => !this.isBanned(m.userId));
    if (players.length < 2) {
      return client.send({ type: 'error', message: 'At least two players must be in the room.' });
    }
    this.game = new Game({
      players,
      language: this.language,
      lives: this.deps.config.startingLives,
      turnSeconds: this.turnSeconds
    });
    this.game.record({ type: 'game_started' });
    this.scheduleTurnTimer();
    this.broadcast({ type: 'game_started' });
    this.broadcastState();
  }

  async submitWord(client, rawWord) {
    const game = this.game;
    if (!game || game.status !== GameStatus.PLAYING) {
      return client.send({ type: 'error', message: 'No game is running.' });
    }
    const player = game.currentPlayer;
    if (player.userId !== client.userId) {
      return client.send({ type: 'error', message: 'It is not your turn.' });
    }

    const word = normalizeWord(rawWord);
    const formatError = validateWordFormat(word, this.language, this.deps.config);
    if (formatError) {
      return client.send({ type: 'error', message: formatError });
    }

    const turnId = game.turnId;
    if (Date.now() > game.turnEndsAt) {
      return this.rejectWord(player, word, WordStatus.REJECTED_RULES, 'Turn time limit expired.');
    }
    if (game.isUsed(word)) {
      return this.rejectWord(player, word, WordStatus.REJECTED_RULES, 'Word was already used in this game.');
    }
    if (!followsChain(game.lastWord, word, this.language)) {
      return this.rejectWord(player, word, WordStatus.REJECTED_RULES,
        `Word must start with "${game.requiredLetter}".`);
    }

    if (!this.dictionaryCheck) {
      return this.acceptWord(player, word, WordStatus.ACCEPTED);
    }

    this.broadcast({ type: 'word_checking', userId: player.userId, username: player.username, word });
    const { verdict, reason } = await this.deps.dictionary.check(word, this.language);
    if (this.game !== game || game.turnId !== turnId || game.status !== GameStatus.PLAYING) return;

    if (verdict === DictionaryVerdict.VALID) {
      return this.acceptWord(player, word, WordStatus.ACCEPTED);
    }
    if (verdict === DictionaryVerdict.UNAVAILABLE) {
      return this.acceptWord(player, word, WordStatus.UNVERIFIED, reason);
    }
    this.rejectWord(player, word, WordStatus.REJECTED_DICTIONARY, reason);
    this.notifyOwner({ word, userId: player.userId, username: player.username, reason });
  }

  acceptWord(player, word, status, reason = null) {
    this.logWord(player, word, status, reason);
    this.game.acceptWord(word);
    this.game.record({ type: 'word', userId: player.userId, username: player.username, word, status, reason });
    this.broadcast({ type: 'word_result', userId: player.userId, username: player.username, word, status, reason });
    this.game.advance();
    this.afterTurnChange();
  }

  rejectWord(player, word, status, reason) {
    this.logWord(player, word, status, reason);
    this.game.record({ type: 'word', userId: player.userId, username: player.username, word, status, reason });
    this.broadcast({ type: 'word_result', userId: player.userId, username: player.username, word, status, reason });
    this.penalize(player, reason);
  }

  handleTurnTimeout(turnId) {
    const game = this.game;
    if (!game || game.status !== GameStatus.PLAYING || game.turnId !== turnId) return;
    const player = game.currentPlayer;
    const reason = 'Turn time limit expired.';
    game.record({ type: 'timeout', userId: player.userId, username: player.username, reason });
    this.broadcast({ type: 'turn_timeout', userId: player.userId, username: player.username });
    this.penalize(player, reason);
  }

  penalize(player, reason) {
    const eliminated = this.game.loseLife(player.userId);
    this.broadcast({ type: 'life_lost', userId: player.userId, username: player.username, lives: player.lives, reason });
    if (eliminated) {
      this.game.record({ type: 'eliminated', userId: player.userId, username: player.username });
      this.broadcast({ type: 'player_eliminated', userId: player.userId, username: player.username });
    }
    this.game.advance();
    this.afterTurnChange();
  }

  afterTurnChange() {
    if (this.game.status === GameStatus.FINISHED) {
      this.clearTurnTimer();
      this.game.record({ type: 'game_over', userId: this.game.winnerId });
      this.broadcast({ type: 'game_over', winnerId: this.game.winnerId, winnerName: this.game.toJSON().winnerName });
    } else {
      this.scheduleTurnTimer();
    }
    this.broadcastState();
    this.closeIfAbandoned();
  }

  scheduleTurnTimer() {
    this.clearTurnTimer();
    const { turnId, turnEndsAt } = this.game;
    const delay = Math.max(0, turnEndsAt - Date.now());
    this.turnTimer = setTimeout(() => {
      this.enqueue(() => this.handleTurnTimeout(turnId));
    }, delay);
  }

  clearTurnTimer() {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
  }

  // ---- moderation -------------------------------------------------------

  notifyOwner({ word, userId, username, reason }) {
    const alert = {
      id: crypto.randomUUID(),
      roomId: this.id,
      roomName: this.name,
      word,
      userId,
      username,
      reason,
      createdAt: new Date().toISOString()
    };
    if (!this.sendTo(this.ownerId, { type: 'moderation_alert', alert })) {
      this.pendingNotifications.push(alert);
    }
  }

  updateSettings(client, { dictionaryCheck }) {
    if (client.userId !== this.ownerId) {
      return client.send({ type: 'error', message: 'Only the room owner can change settings.' });
    }
    if (typeof dictionaryCheck === 'boolean') this.dictionaryCheck = dictionaryCheck;
    this.broadcastState();
  }

  banUser(client, targetUserId) {
    if (client.userId !== this.ownerId) {
      return client.send({ type: 'error', message: 'Only the room owner can ban players.' });
    }
    if (!targetUserId || targetUserId === this.ownerId) {
      return client.send({ type: 'error', message: 'This user cannot be banned.' });
    }
    if (this.isBanned(targetUserId)) return;

    const target = this.deps.userStore.getById(targetUserId);
    if (!target) {
      return client.send({ type: 'error', message: 'Unknown user.' });
    }
    this.bannedUsers.set(target.id, target.username);
    this.pendingNotifications = this.pendingNotifications.filter((a) => a.userId !== target.id);

    for (const targetClient of [...this.clients]) {
      if (targetClient.userId === target.id) {
        this.clients.delete(targetClient);
        targetClient.send({ type: 'banned', roomId: this.id });
        targetClient.close(CloseCode.BANNED, 'You were banned from this room.');
      }
    }

    this.broadcast({ type: 'user_banned', userId: target.id, username: target.username });
    const game = this.game;
    if (game?.status === GameStatus.PLAYING && game.eliminate(target.id)) {
      game.record({ type: 'banned', userId: target.id, username: target.username });
      const wasOnTurn = game.currentPlayer.userId === target.id;
      if (wasOnTurn || game.alivePlayers.length <= 1) {
        game.advance();
        this.afterTurnChange();
        return;
      }
    }
    this.broadcastState();
  }

  // ---- state ------------------------------------------------------------

  logWord(player, word, status, reason) {
    this.deps.wordLog.add({
      word,
      userId: player.userId,
      username: player.username,
      roomId: this.id,
      roomName: this.name,
      status,
      reason
    });
  }

  summary(forUserId) {
    return {
      id: this.id,
      name: this.name,
      ownerId: this.ownerId,
      ownerName: this.ownerName,
      visibility: this.visibility,
      language: this.language,
      dictionaryCheck: this.dictionaryCheck,
      turnSeconds: this.turnSeconds,
      createdAt: this.createdAt,
      onlineCount: this.onlineMembers().length,
      gameStatus: this.game?.status ?? 'LOBBY',
      banned: forUserId ? this.isBanned(forUserId) : undefined,
      pendingAlerts: forUserId === this.ownerId ? this.pendingNotifications.length : undefined
    };
  }

  state() {
    const online = new Set(this.onlineMembers().map((m) => m.userId));
    const game = this.game?.toJSON() ?? null;
    if (game) {
      for (const player of game.players) player.online = online.has(player.userId);
    }
    return {
      room: this.summary(),
      members: this.onlineMembers(),
      bannedUsers: [...this.bannedUsers].map(([userId, username]) => ({ userId, username })),
      game,
      serverTime: Date.now()
    };
  }

  stateMessage() {
    return { type: 'room_state', ...this.state() };
  }
}
