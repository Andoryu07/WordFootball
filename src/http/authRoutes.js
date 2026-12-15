import { Router } from 'express';
import { UserError } from '../store/userStore.js';

export function createAuthRouter({ userStore, sessionStore, requireAuth }) {
  const router = Router();

  router.post('/register', async (req, res) => {
    const { username, password } = req.body ?? {};
    try {
      const user = await userStore.register(username, password);
      res.status(201).json({ user });
    } catch (err) {
      if (err instanceof UserError) {
        res.status(err.code === 'USERNAME_TAKEN' ? 409 : 400).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  router.post('/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    const user = await userStore.verifyCredentials(username, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    const token = sessionStore.create(user.id);
    res.json({ token, user });
  });

  router.post('/logout', requireAuth, (req, res) => {
    sessionStore.destroy(req.token);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
