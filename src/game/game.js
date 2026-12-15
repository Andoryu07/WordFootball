import { lastLetter } from './wordRules.js';

export const GameStatus = Object.freeze({
  PLAYING: 'PLAYING',
  FINISHED: 'FINISHED'
});

const historyLimit = 50;

/**
 * Pure game state. It knows nothing about sockets, timers or dictionaries;
 * the owning Room drives it.
 */
export class Game {
  constructor({ players, language, lives, turnSeconds, now = Date.now() }) {
    this.language = language;
    this.turnMs = turnSeconds * 1000;
    this.players = players.map(({ userId, username }) => ({ userId, username, lives, eliminated: false }));
    this.status = GameStatus.PLAYING;
    this.currentIndex = 0;
    this.turnId = 0;
    this.lastWord = null;
    this.usedWords = new Set();
    this.history = [];
    this.winnerId = null;
    this.startedAt = now;
    this.startTurn(now);
  }

  get currentPlayer() {
    return this.players[this.currentIndex];
  }

  get alivePlayers() {
    return this.players.filter((p) => !p.eliminated);
  }

  get requiredLetter() {
    return this.lastWord ? lastLetter(this.lastWord, this.language) : null;
  }

  getPlayer(userId) {
    return this.players.find((p) => p.userId === userId);
  }

  isUsed(word) {
    return this.usedWords.has(word);
  }

  startTurn(now = Date.now()) {
    this.turnId += 1;
    this.turnEndsAt = now + this.turnMs;
  }

  record(entry) {
    this.history.push({ ...entry, at: Date.now() });
    if (this.history.length > historyLimit) this.history.shift();
  }

  acceptWord(word) {
    this.usedWords.add(word);
    this.lastWord = word;
  }

  /**
   * Returns true when the player was eliminated by this loss.
   */
  loseLife(userId) {
    const player = this.getPlayer(userId);
    if (!player || player.eliminated) return false;
    player.lives = Math.max(0, player.lives - 1);
    if (player.lives === 0) {
      player.eliminated = true;
      return true;
    }
    return false;
  }

  eliminate(userId) {
    const player = this.getPlayer(userId);
    if (!player || player.eliminated) return false;
    player.lives = 0;
    player.eliminated = true;
    return true;
  }

  /**
   * Finishes the game if at most one player is left, otherwise moves the turn
   * to the next player still in the game.
   */
  advance(now = Date.now()) {
    if (this.status !== GameStatus.PLAYING) return;
    const alive = this.alivePlayers;
    if (alive.length <= 1) {
      this.finish(alive[0]?.userId ?? null);
      return;
    }
    for (let step = 1; step <= this.players.length; step += 1) {
      const index = (this.currentIndex + step) % this.players.length;
      if (!this.players[index].eliminated) {
        this.currentIndex = index;
        break;
      }
    }
    this.startTurn(now);
  }

  finish(winnerId) {
    this.status = GameStatus.FINISHED;
    this.winnerId = winnerId;
    this.turnEndsAt = null;
    this.turnId += 1;
  }

  toJSON() {
    const winner = this.winnerId ? this.getPlayer(this.winnerId) : null;
    return {
      status: this.status,
      players: this.players.map((p) => ({ ...p })),
      currentPlayerId: this.status === GameStatus.PLAYING ? this.currentPlayer.userId : null,
      turnId: this.turnId,
      turnEndsAt: this.turnEndsAt,
      turnSeconds: this.turnMs / 1000,
      lastWord: this.lastWord,
      requiredLetter: this.requiredLetter,
      usedWords: [...this.usedWords],
      winnerId: this.winnerId,
      winnerName: winner?.username ?? null,
      history: this.history
    };
  }
}
