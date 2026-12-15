import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '..');

export const config = {
  port: Number(process.env.PORT) || 3000,
  dataFile: process.env.DATA_FILE || path.join(rootDir, 'data', 'data.json'),
  publicDir: path.join(rootDir, 'public'),
  bcryptRounds: 10,
  sessionTtlMs: 12 * 60 * 60 * 1000,
  defaultTurnSeconds: 20,
  minTurnSeconds: 5,
  maxTurnSeconds: 120,
  startingLives: 3,
  minWordLength: 2,
  maxWordLength: 40,
  dictionaryTimeoutMs: 3000,
  persistDebounceMs: 200
};
