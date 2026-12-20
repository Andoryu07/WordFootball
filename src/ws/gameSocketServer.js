import { WebSocketServer } from 'ws';
import { CloseCode } from '../game/room.js';
import { readCookie } from '../http/authMiddleware.js';

const heartbeatMs = 30000;
const maxMessageBytes = 4096;

/**
 * WebSocket endpoint: /ws?token=<session token>&roomId=<room id>
 * The token may also come from the "token" cookie. Every connection is bound
 * to exactly one room and is closed if authentication or room access fails.
 */
export function attachGameSocketServer(httpServer, { sessionStore, userStore, roomManager }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes });

  httpServer.on('upgrade', (req, socket, head) => {
    // An exception here would take the whole process down, so malformed URLs must not throw.
    const url = URL.canParse(req.url, 'http://localhost') ? new URL(req.url, 'http://localhost') : null;
    if (url?.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const token = url.searchParams.get('token') || readCookie(req.headers.cookie, 'token');
      const userId = sessionStore.resolve(token);
      const user = userId ? userStore.getById(userId) : null;
      if (!user) {
        ws.close(CloseCode.UNAUTHORIZED, 'Authentication required.');
        return;
      }
      const room = roomManager.get(url.searchParams.get('roomId'));
      if (!room) {
        ws.close(CloseCode.NOT_FOUND, 'Room not found.');
        return;
      }
      const denied = room.canAccess(user.id);
      if (denied) {
        ws.close(denied.code, denied.message);
        return;
      }
      bindConnection(ws, user, room);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));

  return wss;
}

function bindConnection(ws, user, room) {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const client = {
    userId: user.id,
    username: user.username,
    send(message) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    },
    close(code, reason) {
      ws.close(code, reason);
    }
  };

  room.enqueue(() => room.join(client));

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      client.send({ type: 'error', message: 'Invalid JSON.' });
      return;
    }
    if (message?.type === 'ping') {
      client.send({ type: 'pong', serverTime: Date.now() });
      return;
    }
    room.enqueue(() => room.handleMessage(client, message));
  });

  ws.on('close', () => {
    room.enqueue(() => room.leave(client));
  });
  ws.on('error', () => {});
}
