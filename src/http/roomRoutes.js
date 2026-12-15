import { Router } from 'express';
import { RoomError } from '../game/roomManager.js';

export function createRoomRouter({ roomManager }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({ rooms: roomManager.listFor(req.user.id) });
  });

  router.post('/', (req, res) => {
    try {
      const room = roomManager.createRoom(req.user, req.body ?? {});
      res.status(201).json({ room: room.summary(req.user.id) });
    } catch (err) {
      if (err instanceof RoomError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  const loadAccessibleRoom = (req, res) => {
    const room = roomManager.get(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return null;
    }
    const denied = room.canAccess(req.user.id);
    if (denied) {
      res.status(403).json({ error: denied.message, banned: room.isBanned(req.user.id) });
      return null;
    }
    return room;
  };

  router.get('/:roomId', (req, res) => {
    const room = loadAccessibleRoom(req, res);
    if (room) res.json({ room: room.summary(req.user.id) });
  });

  // Read-only snapshot used by clients as a fallback while the WebSocket is down.
  router.get('/:roomId/state', (req, res) => {
    const room = loadAccessibleRoom(req, res);
    if (room) res.json(room.state());
  });

  return router;
}
