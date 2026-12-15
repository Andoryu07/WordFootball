import { api, el, getCurrentUser, getToken, redirectToLogin, ApiError } from './api.js';

const closeCodes = { unauthorized: 4001, forbidden: 4003, notFound: 4004, banned: 4005 };
const pollIntervalMs = 2000;
const maxReconnectDelayMs = 30000;

const roomId = new URLSearchParams(window.location.search).get('id');
const me = getCurrentUser();
if (!getToken() || !me) redirectToLogin();
if (!roomId) window.location.href = '/lobby.html';

const ui = {
  roomTitle: document.getElementById('roomTitle'),
  connection: document.getElementById('connectionStatus'),
  offlineBanner: document.getElementById('offlineBanner'),
  fatalBanner: document.getElementById('fatalBanner'),
  headline: document.getElementById('gameHeadline'),
  timer: document.getElementById('timer'),
  lastWord: document.getElementById('lastWord'),
  requiredLetter: document.getElementById('requiredLetter'),
  wordForm: document.getElementById('wordForm'),
  wordInput: document.getElementById('wordInput'),
  wordSubmit: document.getElementById('wordSubmit'),
  message: document.getElementById('gameMessage'),
  players: document.getElementById('playerList'),
  ownerControls: document.getElementById('ownerControls'),
  dictionaryToggle: document.getElementById('dictionaryToggle'),
  startButton: document.getElementById('startButton'),
  roomInfo: document.getElementById('roomInfo'),
  alertsCard: document.getElementById('alertsCard'),
  alerts: document.getElementById('alertList'),
  history: document.getElementById('historyList'),
  usedWords: document.getElementById('usedWords')
};

let socket = null;
let state = null;
let clockOffset = 0;
let pollTimer = null;
let reconnectTimer = null;
let reconnectAttempt = 0;
let stopped = false;
const alerts = new Map();

// ---- connection & fallback ------------------------------------------------

function connect() {
  if (stopped) return;
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const params = new URLSearchParams({ token: getToken(), roomId });
  setConnection('connecting…', 'pending');
  socket = new WebSocket(`${protocol}://${window.location.host}/ws?${params}`);

  socket.onopen = () => {
    reconnectAttempt = 0;
    stopFallback();
    setConnection('live', 'ok');
  };
  socket.onmessage = (event) => handleMessage(JSON.parse(event.data));
  socket.onerror = () => startFallback();
  socket.onclose = (event) => {
    socket = null;
    if (handleFatalClose(event)) return;
    startFallback();
  };
}

function handleFatalClose(event) {
  switch (event.code) {
    case closeCodes.unauthorized:
      redirectToLogin();
      return true;
    case closeCodes.banned:
      return stopForGood('You were banned from this room.');
    case closeCodes.forbidden:
    case closeCodes.notFound:
      return stopForGood(event.reason || 'You cannot enter this room.');
    default:
      return false;
  }
}

function stopForGood(text) {
  stopped = true;
  stopFallback();
  setConnection('disconnected', 'error');
  ui.offlineBanner.hidden = true;
  ui.fatalBanner.hidden = false;
  ui.fatalBanner.replaceChildren(text, ' ', el('a', { href: '/lobby.html' }, 'Back to lobby'));
  render();
  return true;
}

function startFallback() {
  if (stopped) return;
  ui.offlineBanner.hidden = false;
  setConnection('offline · polling', 'error');
  if (!pollTimer) {
    pollState();
    pollTimer = setInterval(pollState, pollIntervalMs);
  }
  scheduleReconnect();
  render();
}

function stopFallback() {
  clearInterval(pollTimer);
  pollTimer = null;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  ui.offlineBanner.hidden = true;
}

function scheduleReconnect() {
  if (reconnectTimer || socket || stopped) return;
  const delay = Math.min(1000 * 2 ** reconnectAttempt, maxReconnectDelayMs);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

async function pollState() {
  try {
    applyState(await api(`/api/rooms/${encodeURIComponent(roomId)}/state`));
  } catch (err) {
    if (!(err instanceof ApiError)) return;
    if (err.status === 401) redirectToLogin();
    else if (err.status === 403 && err.body?.banned) stopForGood('You were banned from this room.');
    else if (err.status === 403 || err.status === 404) stopForGood(err.message);
  }
}

function isLive() {
  return socket?.readyState === WebSocket.OPEN;
}

function send(message) {
  if (!isLive()) {
    showMessage('You are offline, the action was not sent.', true);
    return;
  }
  socket.send(JSON.stringify(message));
}

function setConnection(text, kind) {
  ui.connection.textContent = text;
  ui.connection.dataset.kind = kind;
}

// ---- messages ---------------------------------------------------------------

function handleMessage(message) {
  switch (message.type) {
    case 'room_state':
      applyState(message);
      break;
    case 'moderation_alert':
      alerts.set(message.alert.id, message.alert);
      renderAlerts();
      break;
    case 'word_checking':
      showMessage(`Checking "${message.word}" in the dictionary…`);
      break;
    case 'word_result':
      showMessage(describeWordResult(message), message.status.startsWith('REJECTED'));
      break;
    case 'turn_timeout':
      showMessage(`${message.username} ran out of time.`, true);
      break;
    case 'player_eliminated':
      showMessage(`${message.username} is out of the game.`, true);
      break;
    case 'game_over':
      showMessage(message.winnerName ? `${message.winnerName} wins!` : 'Game over.');
      break;
    case 'user_banned':
      removeAlertsOf(message.userId);
      showMessage(`${message.username} was banned.`, true);
      break;
    case 'banned':
      stopForGood('You were banned from this room.');
      break;
    case 'error':
      showMessage(message.message, true);
      break;
    default:
      break;
  }
}

function describeWordResult({ username, word, status, reason }) {
  switch (status) {
    case 'ACCEPTED': return `${username}: "${word}" accepted.`;
    case 'UNVERIFIED': return `${username}: "${word}" accepted without verification (dictionary unavailable).`;
    default: return `${username}: "${word}" rejected. ${reason ?? ''}`;
  }
}

function applyState(next) {
  const wasMyTurn = isMyTurn();
  clockOffset = next.serverTime - Date.now();
  state = next;
  render();
  if (!wasMyTurn && isMyTurn() && isLive()) ui.wordInput.focus();
}

function showMessage(text, isError = false) {
  ui.message.textContent = text;
  ui.message.classList.toggle('error', isError);
}

// ---- rendering ----------------------------------------------------------------

function isOwner() {
  return state?.room.ownerId === me.id;
}

function isMyTurn() {
  return state?.game?.status === 'PLAYING' && state.game.currentPlayerId === me.id;
}

function render() {
  if (!state) return;
  const { room, game } = state;
  const live = isLive() && !stopped;
  document.title = `${room.name} · Word Football`;
  ui.roomTitle.textContent = room.name;
  ui.roomInfo.textContent = [
    room.visibility, room.language.toUpperCase(), `${room.turnSeconds}s per turn`,
    room.dictionaryCheck ? 'dictionary check on' : 'dictionary check off', `owner ${room.ownerName}`
  ].join(' · ');

  if (!game) ui.headline.textContent = 'Lobby · waiting for the owner to start';
  else if (game.status === 'PLAYING') {
    const current = game.players.find((p) => p.userId === game.currentPlayerId);
    ui.headline.textContent = isMyTurn() ? 'Your turn!' : `${current?.username}'s turn`;
  } else {
    ui.headline.textContent = game.winnerName ? `Game over · ${game.winnerName} wins` : 'Game over';
  }

  ui.lastWord.textContent = game?.lastWord ?? '—';
  ui.requiredLetter.textContent = game?.requiredLetter ? game.requiredLetter.toUpperCase() : 'any';
  ui.timer.hidden = game?.status !== 'PLAYING';

  const canType = live && isMyTurn();
  ui.wordInput.disabled = !canType;
  ui.wordSubmit.disabled = !canType;

  ui.ownerControls.hidden = !isOwner();
  ui.dictionaryToggle.checked = room.dictionaryCheck;
  ui.dictionaryToggle.disabled = !live;
  ui.startButton.disabled = !live || game?.status === 'PLAYING' || state.members.length < 2;
  ui.startButton.textContent = game ? 'Start new game' : 'Start game';

  renderPlayers();
  renderHistory();
  ui.usedWords.textContent = game?.usedWords.length ? game.usedWords.join(', ') : '—';
  renderAlerts();
  updateTimer();
}

function renderPlayers() {
  const { game, members } = state;
  const online = new Set(members.map((m) => m.userId));
  const rows = game
    ? [...game.players, ...members.filter((m) => !game.players.some((p) => p.userId === m.userId))
      .map((m) => ({ ...m, spectator: true }))]
    : members;

  ui.players.replaceChildren(...rows.map((player) => {
    const classes = ['player'];
    if (game?.currentPlayerId === player.userId) classes.push('current');
    if (player.eliminated) classes.push('eliminated');
    const lives = player.spectator || !game ? null
      : el('span', { className: 'lives', title: `${player.lives} lives` },
        '♥'.repeat(player.lives) + '♡'.repeat(Math.max(0, 3 - player.lives)));
    const canBan = isOwner() && isLive() && player.userId !== me.id;
    return el('li', { className: classes.join(' ') },
      el('span', { className: `dot ${online.has(player.userId) ? 'online' : ''}` }),
      el('span', { className: 'name' }, player.username,
        player.userId === state.room.ownerId ? ' (owner)' : '',
        player.userId === me.id ? ' (you)' : '',
        player.spectator ? ' · spectator' : ''),
      lives,
      canBan ? el('button', { type: 'button', className: 'small danger', onclick: () => banUser(player) }, 'Ban') : null);
  }));
}

function renderHistory() {
  const history = state.game?.history ?? [];
  ui.history.replaceChildren(...history.slice().reverse().map((entry) => {
    switch (entry.type) {
      case 'word':
        return el('li', {},
          el('span', { className: `status status-${entry.status}` }, entry.status), ' ',
          el('strong', {}, entry.username), ': ', entry.word,
          entry.reason && entry.status !== 'ACCEPTED' ? el('span', { className: 'muted small' }, ` — ${entry.reason}`) : null);
      case 'timeout':
        return el('li', {}, el('strong', {}, entry.username), ' ran out of time');
      case 'eliminated':
        return el('li', {}, el('strong', {}, entry.username), ' was eliminated');
      case 'banned':
        return el('li', {}, el('strong', {}, entry.username), ' was banned');
      case 'game_started':
        return el('li', { className: 'muted' }, 'Game started');
      case 'game_over':
        return el('li', { className: 'muted' }, 'Game over');
      default:
        return el('li', {}, entry.type);
    }
  }));
}

function renderAlerts() {
  ui.alertsCard.hidden = !isOwner() || alerts.size === 0;
  ui.alerts.replaceChildren(...[...alerts.values()].reverse().map((alert) => el('li', {},
    el('div', {}, el('strong', {}, alert.username), ' sent ', el('em', {}, `"${alert.word}"`)),
    el('div', { className: 'muted small' }, alert.reason),
    el('div', { className: 'actions' },
      el('button', { type: 'button', className: 'small danger', disabled: !isLive(),
        onclick: () => banUser({ userId: alert.userId, username: alert.username }) }, 'Ban player'),
      el('button', { type: 'button', className: 'small', onclick: () => {
        alerts.delete(alert.id);
        renderAlerts();
      } }, 'Dismiss')))));
}

function removeAlertsOf(userId) {
  for (const [id, alert] of alerts) {
    if (alert.userId === userId) alerts.delete(id);
  }
  renderAlerts();
}

function updateTimer() {
  const game = state?.game;
  if (game?.status !== 'PLAYING' || !game.turnEndsAt) return;
  const remainingMs = Math.max(0, game.turnEndsAt - (Date.now() + clockOffset));
  ui.timer.textContent = `${Math.ceil(remainingMs / 1000)} s`;
  ui.timer.classList.toggle('urgent', remainingMs <= 5000);
}

// ---- actions ------------------------------------------------------------------

function banUser(player) {
  if (window.confirm(`Ban ${player.username} from this room for good?`)) {
    send({ type: 'ban_user', userId: player.userId });
  }
}

ui.wordForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const word = ui.wordInput.value.trim();
  if (!word) return;
  send({ type: 'submit_word', word });
  ui.wordInput.value = '';
});

ui.startButton.addEventListener('click', () => send({ type: 'start_game' }));
ui.dictionaryToggle.addEventListener('change', () => {
  send({ type: 'update_settings', dictionaryCheck: ui.dictionaryToggle.checked });
});

setInterval(updateTimer, 200);
connect();
