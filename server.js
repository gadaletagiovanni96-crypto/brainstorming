const path = require('path');
const os = require('os');
const http = require('http');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { guessGender } = require('./lib/gender');
const { TEAMS, makeTeams, bestTeamFor } = require('./lib/teams');

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || 'ac2026';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const MAX_NAME = 30;
const MAX_ANSWER = 280;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ---------------------------------------------------------------------------
// Stato (in memoria: si azzera al riavvio del server)
// ---------------------------------------------------------------------------
const state = {
  phase: 'lobby', // lobby | question | closed
  view: 'lobby', // cosa mostra il proiettore: lobby | answers | teams
  question: '',
  round: 0,
  showNames: true,
  participants: new Map(), // deviceId -> { id, name, gender, online, joinedAt }
  answers: [], // { id, deviceId, name, text, ts }
  answered: new Set(), // deviceId che hanno già risposto al round corrente
  teams: null, // array di array di deviceId
  history: [], // { round, question, answers }
};

let answerSeq = 0;

const clean = (s, max) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(id);

function teamIndexOf(deviceId) {
  if (!state.teams) return -1;
  return state.teams.findIndex((t) => t.includes(deviceId));
}

function teamsPayload() {
  if (!state.teams) return null;
  return state.teams.map((members, i) => ({
    ...TEAMS[i],
    members: members
      .map((id) => state.participants.get(id))
      .filter(Boolean)
      .map((p) => ({ id: p.id, name: p.name, gender: p.gender })),
  }));
}

function publicState() {
  return {
    phase: state.phase,
    view: state.view,
    question: state.question,
    round: state.round,
    showNames: state.showNames,
    participants: [...state.participants.values()].map((p) => ({ id: p.id, name: p.name })),
    answers: state.answers.map((a) => ({
      id: a.id,
      text: a.text,
      name: state.showNames ? a.name : null,
    })),
    teams: state.view === 'teams' ? teamsPayload() : null,
  };
}

function adminState() {
  return {
    ...publicState(),
    participants: [...state.participants.values()].map((p) => ({
      ...p,
      answered: state.answered.has(p.id),
      team: teamIndexOf(p.id),
    })),
    answers: state.answers,
    teams: teamsPayload(),
    historyCount: state.history.length,
  };
}

function participantState(deviceId) {
  const p = state.participants.get(deviceId);
  const t = teamIndexOf(deviceId);
  return {
    registered: !!p,
    name: p ? p.name : null,
    phase: state.phase,
    question: state.question,
    round: state.round,
    answered: state.answered.has(deviceId),
    team: t >= 0 && state.view === 'teams' ? TEAMS[t] : null,
  };
}

let broadcastTimer = null;
function broadcast() {
  // piccolo debounce per non inondare i client quando arrivano molte risposte insieme
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    io.to('display').emit('state', publicState());
    io.to('admin').emit('state', adminState());
    for (const [, socket] of io.of('/').sockets) {
      if (socket.data.deviceId) socket.emit('me', participantState(socket.data.deviceId));
    }
  }, 60);
}

function updateOnline() {
  const online = new Set();
  for (const [, s] of io.of('/').sockets) if (s.data.deviceId) online.add(s.data.deviceId);
  for (const p of state.participants.values()) p.online = online.has(p.id);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) return i.address;
    }
  }
  return 'localhost';
}

function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = req.get('host') || `localhost:${PORT}`;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0];
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)) {
    // In locale il QR deve puntare all'IP della rete, non a "localhost"
    return `http://${lanIp()}:${PORT}`;
  }
  return `${proto}://${host}`;
}

app.set('trust proxy', true);
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'join.html')));
app.get('/healthz', (req, res) => res.send('ok'));

app.get('/api/info', async (req, res) => {
  const joinUrl = baseUrl(req) + '/';
  const qr = await QRCode.toDataURL(joinUrl, {
    margin: 1,
    width: 800,
    errorCorrectionLevel: 'M',
    color: { dark: '#0b2d6b', light: '#ffffff' },
  });
  res.json({ joinUrl, qr });
});

app.get('/api/export.csv', (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  const rounds = [...state.history];
  if (state.answers.length) rounds.push({ round: state.round, question: state.question, answers: state.answers });
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['round;domanda;nome;risposta;ora'];
  for (const r of rounds) {
    for (const a of r.answers) {
      lines.push([r.round, r.question, a.name, a.text, new Date(a.ts).toLocaleTimeString('it-IT')].map(esc).join(';'));
    }
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="risposte.csv"');
  res.send('﻿' + lines.join('\n'));
});

// ---------------------------------------------------------------------------
// Socket.io
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  // --- Proiettore (sola lettura) ---
  socket.on('display:hello', () => {
    socket.join('display');
    socket.emit('state', publicState());
  });

  // --- Partecipanti (smartphone) ---
  socket.on('join:hello', ({ deviceId, name } = {}) => {
    if (!validId(deviceId)) return;
    socket.data.deviceId = deviceId;
    // Se il server si è riavviato, il telefono si ri-registra da solo con il nome salvato
    if (!state.participants.has(deviceId) && name) registerParticipant(deviceId, name);
    updateOnline();
    socket.emit('me', participantState(deviceId));
    broadcast();
  });

  socket.on('join:register', ({ deviceId, name } = {}, ack) => {
    if (!validId(deviceId)) return ack && ack({ ok: false, error: 'Dispositivo non valido' });
    const n = clean(name, MAX_NAME);
    if (n.length < 2) return ack && ack({ ok: false, error: 'Scrivi il tuo nome' });
    socket.data.deviceId = deviceId;
    registerParticipant(deviceId, n);
    updateOnline();
    ack && ack({ ok: true });
    broadcast();
  });

  socket.on('join:answer', ({ deviceId, text } = {}, ack) => {
    const reply = (r) => ack && ack(r);
    if (!validId(deviceId) || deviceId !== socket.data.deviceId) return reply({ ok: false, error: 'Dispositivo non valido' });
    const p = state.participants.get(deviceId);
    if (!p) return reply({ ok: false, error: 'Prima inserisci il tuo nome' });
    if (state.phase !== 'question') return reply({ ok: false, error: 'Le risposte non sono aperte' });
    if (state.answered.has(deviceId)) return reply({ ok: false, error: 'Hai già risposto' });
    const t = clean(text, MAX_ANSWER);
    if (!t) return reply({ ok: false, error: 'La risposta è vuota' });
    state.answered.add(deviceId);
    state.answers.push({ id: ++answerSeq, deviceId, name: p.name, text: t, ts: Date.now() });
    reply({ ok: true });
    broadcast();
  });

  // --- Dashboard ---
  socket.on('admin:auth', ({ pin } = {}, ack) => {
    if (pin !== ADMIN_PIN) return ack && ack({ ok: false });
    socket.join('admin');
    socket.data.admin = true;
    ack && ack({ ok: true });
    updateOnline();
    socket.emit('state', adminState());
  });

  const adminOn = (event, fn) =>
    socket.on(event, (payload = {}, ack) => {
      if (!socket.data.admin) return ack && ack({ ok: false, error: 'Non autorizzato' });
      const res = fn(payload) || { ok: true };
      ack && ack(res);
      broadcast();
    });

  adminOn('admin:start', ({ question }) => {
    const q = clean(question, 300);
    if (!q) return { ok: false, error: 'Scrivi una domanda' };
    archiveRound();
    state.round++;
    state.question = q;
    state.answers = [];
    state.answered = new Set();
    state.phase = 'question';
    state.view = 'answers';
  });

  adminOn('admin:stop', () => {
    if (state.phase === 'question') state.phase = 'closed';
  });

  adminOn('admin:reopen', () => {
    if (state.question) state.phase = 'question';
  });

  adminOn('admin:view', ({ view }) => {
    if (['lobby', 'answers', 'teams'].includes(view)) state.view = view;
  });

  adminOn('admin:showNames', ({ value }) => {
    state.showNames = !!value;
  });

  adminOn('admin:deleteAnswer', ({ id }) => {
    const a = state.answers.find((x) => x.id === id);
    if (!a) return;
    state.answers = state.answers.filter((x) => x.id !== id);
  });

  adminOn('admin:allowAgain', ({ id }) => {
    // permette a un dispositivo di rispondere di nuovo (cancella la sua risposta)
    state.answered.delete(id);
    state.answers = state.answers.filter((x) => x.deviceId !== id);
  });

  adminOn('admin:makeTeams', () => {
    const people = [...state.participants.values()];
    if (!people.length) return { ok: false, error: 'Nessun partecipante' };
    state.teams = makeTeams(people);
  });

  adminOn('admin:clearTeams', () => {
    state.teams = null;
    if (state.view === 'teams') state.view = 'lobby';
  });

  adminOn('admin:setGender', ({ id, gender }) => {
    const p = state.participants.get(id);
    if (p && ['M', 'F', '?'].includes(gender)) p.gender = gender;
  });

  adminOn('admin:moveTeam', ({ id, team }) => {
    if (!state.teams || !state.participants.has(id)) return;
    state.teams = state.teams.map((t) => t.filter((x) => x !== id));
    if (team >= 0 && team < state.teams.length) state.teams[team].push(id);
  });

  adminOn('admin:remove', ({ id }) => {
    state.participants.delete(id);
    state.answered.delete(id);
    state.answers = state.answers.filter((x) => x.deviceId !== id);
    if (state.teams) state.teams = state.teams.map((t) => t.filter((x) => x !== id));
    for (const [, s] of io.of('/').sockets) if (s.data.deviceId === id) s.emit('kicked');
  });

  adminOn('admin:resetAll', () => {
    state.phase = 'lobby';
    state.view = 'lobby';
    state.question = '';
    state.round = 0;
    state.participants.clear();
    state.answers = [];
    state.answered = new Set();
    state.teams = null;
    state.history = [];
    io.emit('kicked');
  });

  socket.on('disconnect', () => {
    updateOnline();
    broadcast();
  });
});

function registerParticipant(deviceId, name) {
  const existing = state.participants.get(deviceId);
  const n = clean(name, MAX_NAME);
  if (!n) return;
  if (existing) {
    if (existing.name !== n) {
      existing.name = n;
      existing.gender = guessGender(n);
    }
    return;
  }
  const p = { id: deviceId, name: n, gender: guessGender(n), online: true, joinedAt: Date.now() };
  state.participants.set(deviceId, p);
  // Se le squadre esistono già, il ritardatario va nella squadra più adatta
  if (state.teams) {
    const idx = bestTeamFor(p.gender, state.teams, (id) => state.participants.get(id)?.gender);
    state.teams[idx].push(deviceId);
  }
}

function archiveRound() {
  if (state.question && state.answers.length) {
    state.history.push({ round: state.round, question: state.question, answers: state.answers });
  }
}

server.listen(PORT, () => {
  console.log(`\n  Server avviato sulla porta ${PORT}`);
  console.log(`  Dashboard:  http://localhost:${PORT}/admin   (PIN: ${process.env.ADMIN_PIN ? '***' : ADMIN_PIN})`);
  console.log(`  Proiettore: http://localhost:${PORT}/display`);
  console.log(`  Telefoni:   http://${lanIp()}:${PORT}/  (stessa rete Wi-Fi)\n`);
});
