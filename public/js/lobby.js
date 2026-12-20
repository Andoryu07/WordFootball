import { api, el, formatTime, getCurrentUser, getToken, redirectToLogin, ApiError } from './api.js';

if (!getToken()) redirectToLogin();

const me = getCurrentUser();
const roomList = document.getElementById('roomList');
const roomListEmpty = document.getElementById('roomListEmpty');
const createForm = document.getElementById('createRoomForm');
const createMessage = document.getElementById('createRoomMessage');
const allowedUsersBox = document.getElementById('allowedUsersBox');
const allowedUsers = document.getElementById('allowedUsers');
const searchForm = document.getElementById('wordSearchForm');
const wordTable = document.getElementById('wordTable');
const wordCount = document.getElementById('wordCount');

document.getElementById('currentUser').textContent = me ? `Logged in as ${me.username}` : '';

async function guarded(action) {
  try {
    return await action();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirectToLogin();
    throw err;
  }
}

document.getElementById('logoutButton').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  redirectToLogin();
});

async function loadRooms() {
  const { rooms } = await guarded(() => api('/api/rooms'));
  roomList.replaceChildren(...rooms.map(renderRoom));
  roomListEmpty.hidden = rooms.length > 0;
  const select = searchForm.roomId;
  const selected = select.value;
  select.replaceChildren(el('option', { value: '' }, 'All rooms'),
    ...rooms.map((room) => el('option', { value: room.id }, room.name)));
  select.value = selected;
}

function renderRoom(room) {
  const badges = [
    room.visibility === 'private' ? 'private' : 'public',
    room.language.toUpperCase(),
    `${room.turnSeconds}s`,
    room.dictionaryCheck ? 'dictionary' : null,
    room.gameStatus.toLowerCase(),
    room.pendingAlerts ? `${room.pendingAlerts} alert(s) waiting` : null
  ].filter(Boolean);
  return el('li', { className: 'room-item' },
    el('div', {},
      el('strong', {}, room.name),
      el('div', { className: 'muted small' }, `owner ${room.ownerName} · ${room.onlineCount} online`),
      el('div', { className: 'badges' }, badges.map((b) => el('span', { className: 'badge' }, b)))),
    room.banned
      ? el('span', { className: 'badge danger' }, 'banned')
      : el('a', { className: 'button primary', href: `/room.html?id=${encodeURIComponent(room.id)}` }, 'Enter'));
}

async function loadUsers() {
  const { users } = await guarded(() => api('/api/users'));
  allowedUsers.replaceChildren(...users
    .filter((user) => user.id !== me?.id)
    .map((user) => el('label', { className: 'checkbox' },
      el('input', { type: 'checkbox', name: 'allowedUser', value: user.username }), user.username)));
  searchForm.userId.replaceChildren(el('option', { value: '' }, 'All users'),
    ...users.map((user) => el('option', { value: user.id }, user.username)));
}

createForm.addEventListener('change', () => {
  allowedUsersBox.hidden = createForm.visibility.value !== 'private';
});

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = {
    name: createForm.name.value.trim(),
    language: createForm.language.value,
    turnSeconds: Number(createForm.turnSeconds.value),
    dictionaryCheck: createForm.dictionaryCheck.checked,
    visibility: createForm.visibility.value,
    allowedUsers: [...createForm.querySelectorAll('input[name="allowedUser"]:checked')].map((input) => input.value)
  };
  try {
    const { room } = await guarded(() => api('/api/rooms', { method: 'POST', body }));
    window.location.href = `/room.html?id=${encodeURIComponent(room.id)}`;
  } catch (err) {
    createMessage.textContent = err.message;
    createMessage.classList.add('error');
  }
});

async function searchWords() {
  const params = new URLSearchParams();
  for (const key of ['roomId', 'userId', 'contains']) {
    const value = searchForm[key].value.trim();
    if (value) params.set(key, value);
  }
  const { words, count } = await guarded(() => api(`/api/words?${params}`));
  wordCount.textContent = `${count} word(s) · GET /api/words?${params}`;
  wordTable.replaceChildren(...words.slice().reverse().map((entry) => el('tr', {},
    el('td', {}, entry.word),
    el('td', {}, entry.username),
    el('td', {}, entry.roomName),
    el('td', {}, el('span', { className: `status status-${entry.status}`, title: entry.reason ?? '' }, entry.status)),
    el('td', { className: 'small' }, formatTime(entry.createdAt)))));
}

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  searchWords();
});
document.getElementById('refreshRooms').addEventListener('click', loadRooms);

await Promise.all([loadRooms(), loadUsers(), searchWords()]);
setInterval(() => loadRooms().catch(() => {}), 5000);
