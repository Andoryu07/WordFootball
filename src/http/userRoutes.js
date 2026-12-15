import { Router } from 'express';

export function createUserRouter({ userStore }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({ users: userStore.list() });
  });

  return router;
}
