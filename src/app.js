import http from 'node:http';
import express from 'express';
import { config as defaultConfig } from './config.js';
import { JsonStorage } from './store/jsonStorage.js';
import { UserStore } from './store/userStore.js';
import { SessionStore } from './store/sessionStore.js';
import { WordLog } from './store/wordLog.js';
import { DictionaryService } from './game/dictionaryService.js';
import { RoomManager } from './game/roomManager.js';
import { requireAuth as createRequireAuth } from './http/authMiddleware.js';
import { createAuthRouter } from './http/authRoutes.js';
import { createWordRouter } from './http/wordRoutes.js';
import { createRoomRouter } from './http/roomRoutes.js';
import { createUserRouter } from './http/userRoutes.js';
import { attachGameSocketServer } from './ws/gameSocketServer.js';

export function createApp(overrides = {}) {
  const config = { ...defaultConfig, ...overrides.config };

  const storage = new JsonStorage(config.dataFile, { debounceMs: config.persistDebounceMs });
  storage.load();
  const persist = () => storage.scheduleSave();

  const userStore = new UserStore({ bcryptRounds: config.bcryptRounds, onChange: persist });
  userStore.load(storage.get('users', []));
  const wordLog = new WordLog({ onChange: persist });
  wordLog.load(storage.get('words', []));
  storage.register('users', () => userStore.snapshot());
  storage.register('words', () => wordLog.snapshot());

  const sessionStore = new SessionStore({ ttlMs: config.sessionTtlMs });
  const dictionary = overrides.dictionary ?? new DictionaryService({ timeoutMs: config.dictionaryTimeoutMs });
  const roomManager = new RoomManager({ config, userStore, wordLog, dictionary });
  const requireAuth = createRequireAuth({ sessionStore, userStore });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.use('/api/auth', createAuthRouter({ userStore, sessionStore, requireAuth }));
  app.use('/api', requireAuth);
  app.use('/api/rooms', createRoomRouter({ roomManager }));
  app.use('/api/users', createUserRouter({ userStore }));
  app.use('/api', createWordRouter({ wordLog }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use(express.static(config.publicDir));

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body.' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  const server = http.createServer(app);
  const wss = attachGameSocketServer(server, { sessionStore, userStore, roomManager });

  const close = () => new Promise((resolve) => {
    for (const room of roomManager.rooms.values()) room.clearTurnTimer();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    server.close(() => {
      storage.saveNow();
      resolve();
    });
  });

  return { app, server, close, userStore, sessionStore, wordLog, roomManager, storage, config };
}
