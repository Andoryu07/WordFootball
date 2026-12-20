export function extractToken(req) {
  const header = req.headers.authorization ?? '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return readCookie(req.headers.cookie, 'token');
}

export function readCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

export function requireAuth({ sessionStore, userStore }) {
  return (req, res, next) => {
    const token = extractToken(req);
    const userId = sessionStore.resolve(token);
    const user = userId ? userStore.getById(userId) : null;
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.user = user;
    req.token = token;
    next();
  };
}
