import { Router } from 'express';
import { WordStatus } from '../store/wordLog.js';

function readFilter(query) {
  const pick = (key) => (typeof query[key] === 'string' && query[key] !== '' ? query[key] : undefined);
  return {
    roomId: pick('roomId'),
    userId: pick('userId'),
    username: pick('username'),
    contains: pick('contains'),
    status: pick('status')
  };
}

/**
 * GET /api/words?roomId=&userId=&username=&contains=&status= - all parameters optional and combinable.
 * The nested routes are shortcuts for the same filter.
 */
export function createWordRouter({ wordLog }) {
  const router = Router();

  const respond = (res, filter) => {
    if (filter.status && !Object.hasOwn(WordStatus, filter.status)) {
      res.status(400).json({ error: `Status must be one of ${Object.keys(WordStatus).join(', ')}.` });
      return;
    }
    const words = wordLog.find(filter);
    res.json({ count: words.length, words });
  };

  router.get('/words', (req, res) => respond(res, readFilter(req.query)));

  router.get('/rooms/:roomId/words', (req, res) => {
    respond(res, { ...readFilter(req.query), roomId: req.params.roomId });
  });

  router.get('/users/:userId/words', (req, res) => {
    respond(res, { ...readFilter(req.query), userId: req.params.userId });
  });

  return router;
}
