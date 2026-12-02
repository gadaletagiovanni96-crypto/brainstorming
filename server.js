const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { guessGender } = require('./lib/gender');
const { TEAMS, makeTeams, bestTeamFor } = require('./lib/teams');

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || 'ac2026';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const MAX_NAME = 40;
const MAX_ANSWER = 280;
const MAX_ROSTER = 1000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ---------------------------------------------------------------------------
// Stato (in memoria). La lista ragazzi ha una copia di sicurezza nel browser
// della dashboard, che la ricarica da sola se il server si riavvia.
// ---------------------------------------------------------------------------
const state = {
  phase: 'lobby', // lobby | question | closed
  view: 'lobby', // lobby | answers | teams
  question: '',
  round: 0,
  showNames: true,
  roster: new Map(), // code -> { code, name, gender, deviceId, online, joinedAt }
  answers: [], // { id, code, name, text, ts }
  answered: new Set(), // codici che hanno già risposto al round corrente
  teams: null, // array di array di codici
  history: [],
};
let answerSeq = 0;

const clean = (s, max) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(id);
const normCode = (c) => String(c || '').replace(/\D/g, '').slice(0, 8);

const joined = () => [...state.roster.values()].filter((r) => r.deviceId);
const codeOfDevice = (deviceId) => {
  for (const r of state.roster.values()) if (r.deviceId === deviceId) return r.code;
  return null;
};

function newCode() {
  for (let i = 0; i < 10000; i++) {
    const c = String(crypto.randomInt(1000, 10000));
    if (!state.roster.has(c)) return c;
  }
  throw new Error('Codici esauriti');
}

// Formati accettati: "Mario Rossi", "Mario Rossi; M", "Andrea Bianchi, F", "Andrea (F)", "Andrea<TAB>F"
function parseLine(line) {
  const m = line.match(/^(.*?)\s*(?:[;,\t|]\s*\(?([MFmf])\)?|\(([MFmf])\))\s*$/);
  const name = clean(m ? m[1] : line, MAX_NAME);
  const g = m ? (m[2] || m[3]).toUpperCase() : null;
  return name.length >= 2 ? { name, gender: g || guessGender(name) } : null;
}

function teamIndexOf(code) {
  if (!state.teams) return -1;
  return state.teams.findIndex((t) => t.includes(code));
}

function teamsPayload() {
  if (!state.teams) return null;
  return state.teams.map((members, i) => ({
    ...TEAMS[i],
    members: members
      .map((c) => state.roster.get(c))
      .filter(Boolean)
      .map((p) => ({ code: p.code, name: p.name, gender: p.gender })),
  }));
}

function publicState() {
  return {
    phase: state.phase,
    view: state.view,
    question: state.question,
    round: state.round,
    showNames: state.showNames,
    participants: joined().map((p) => ({ id: p.code, name: p.name })),
    answers: state.answers.map((a) => ({ id: a.id, text: a.text, name: state.showNames ? a.name : null })),
    teams: state.view === 'teams' ? teamsPayload() : null,
  };
}

function adminState() {
  return {
    ...publicState(),
    roster: [...state.roster.values()].map((r) => ({
      code: r.code,
      name: r.name,
      gender: r.gender,
      joined: !!r.deviceId,
      online: r.online,
      answered: state.answered.has(r.code),
      team: teamIndexOf(r.code),
    })),
    answers: state.answers,
    teams: teamsPayload(),
  };
}

function participantState(deviceId) {
  const code = codeOfDevice(deviceId);
  const r = code && state.roster.get(code);
  const t = code ? teamIndexOf(code) : -1;
  return {
    registered: !!r,
    name: r ? r.name : null,
    code: r ? r.code : null,
    phase: state.phase,
    question: state.question,
    round: state.round,
    answered: !!r && state.answered.has(r.code),
    team: t >= 0 && state.view === 'teams' ? TEAMS[t] : null,
  };
}

let broadcastTimer = null;
function broadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    updateOnline();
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
  for (const r of state.roster.values()) r.online = !!r.deviceId && online.has(r.deviceId);
}

function kickDevice(deviceId, reason) {
  for (const [, s] of io.of('/').sockets) if (s.data.deviceId === deviceId) s.emit('kicked', reason || '');
}

// Collega un dispositivo a un codice. Ritorna { ok } o { ok:false, error }.
function claim(deviceId, rawCode) {
  const code = normCode(rawCode);
  const r = state.roster.get(code);
  if (!r) return { ok: false, error: 'Codice non valido. Controlla il numero che ti hanno dato.' };
  if (r.deviceId && r.deviceId !== deviceId) return { ok: false, error: 'Questo codice è già stato usato su un altro telefono. Chiedi agli animatori.' };
  const prev = codeOfDevice(deviceId);
  if (prev && prev !== code) return { ok: false, error: 'Questo telefono è già collegato a un altro codice.' };
  if (!r.deviceId) {
    r.deviceId = deviceId;
    r.joinedAt = Date.now();
    if (state.teams && teamIndexOf(code) < 0) {
      const idx = bestTeamFor(r.gender, state.teams, (c) => state.roster.get(c)?.gender);
      state.teams[idx].push(code);
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) return i.address;
  }
  return 'localhost';
}

function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = req.get('host') || `localhost:${PORT}`;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0];
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)) return `http://${lanIp()}:${PORT}`;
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

const csv = (res, filename, rows) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('﻿' + rows.map((r) => r.map(esc).join(';')).join('\n'));
};

app.get('/api/export.csv', (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  const rounds = [...state.history];
  if (state.answers.length) rounds.push({ round: state.round, question: state.question, answers: state.answers });
  const rows = [['round', 'domanda', 'nome', 'risposta', 'ora']];
  for (const r of rounds)
    for (const a of r.answers) rows.push([r.round, r.question, a.name, a.text, new Date(a.ts).toLocaleTimeString('it-IT')]);
  csv(res, 'risposte.csv', rows);
});

app.get('/api/codes.csv', (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  const rows = [['nome', 'codice', 'sesso']];
  [...state.roster.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'it'))
    .forEach((r) => rows.push([r.name, r.code, r.gender]));
  csv(res, 'codici-ragazzi.csv', rows);
});

// ---------------------------------------------------------------------------
// Socket.io
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  socket.on('display:hello', () => {
    socket.join('display');
    socket.emit('state', publicState());
  });

  // --- Telefoni ---
  socket.on('join:hello', ({ deviceId, code } = {}) => {
    if (!validId(deviceId)) return;
    socket.data.deviceId = deviceId;
    // dopo un riavvio del server il telefono si ricollega da solo col codice salvato
    if (code && !codeOfDevice(deviceId)) claim(deviceId, code);
    socket.emit('me', participantState(deviceId));
    broadcast();
  });

  socket.on('join:code', ({ deviceId, code } = {}, ack) => {
    if (!validId(deviceId)) return ack && ack({ ok: false, error: 'Dispositivo non valido' });
    socket.data.deviceId = deviceId;
    const r = claim(deviceId, code);
    ack && ack(r.ok ? { ok: true, code: normCode(code) } : r);
    broadcast();
  });

  socket.on('join:answer', ({ deviceId, text } = {}, ack) => {
    const reply = (r) => ack && ack(r);
    if (!validId(deviceId) || deviceId !== socket.data.deviceId) return reply({ ok: false, error: 'Dispositivo non valido' });
    const code = codeOfDevice(deviceId);
    const r = code && state.roster.get(code);
    if (!r) return reply({ ok: false, error: 'Prima inserisci il tuo codice' });
    if (state.phase !== 'question') return reply({ ok: false, error: 'Le risposte non sono aperte' });
    if (state.answered.has(code)) return reply({ ok: false, error: 'Hai già risposto' });
    const t = clean(text, MAX_ANSWER);
    if (!t) return reply({ ok: false, error: 'La risposta è vuota' });
    state.answered.add(code);
    state.answers.push({ id: ++answerSeq, code, name: r.name, text: t, ts: Date.now() });
    reply({ ok: true });
    broadcast();
  });

  // --- Dashboard ---
  socket.on('admin:auth', ({ pin } = {}, ack) => {
    if (pin !== ADMIN_PIN) return ack && ack({ ok: false });
    socket.join('admin');
    socket.data.admin = true;
    ack && ack({ ok: true, rosterEmpty: state.roster.size === 0 });
    updateOnline();
    socket.emit('state', adminState());
  });

  const adminOn = (event, fn) =>
    socket.on(event, (payload = {}, ack) => {
      if (!socket.data.admin) return ack && ack({ ok: false, error: 'Non autorizzato' });
      const res = fn(payload || {}) || { ok: true };
      ack && ack(res);
      broadcast();
    });

  adminOn('admin:addRoster', ({ text }) => {
    const existing = new Set([...state.roster.values()].map((r) => r.name.toLowerCase()));
    let added = 0;
    let skipped = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const p = parseLine(line);
      if (!p || existing.has(p.name.toLowerCase())) { skipped++; continue; }
      if (state.roster.size >= MAX_ROSTER) return { ok: false, error: `Massimo ${MAX_ROSTER} ragazzi` };
      const code = newCode();
      state.roster.set(code, { code, name: p.name, gender: p.gender, deviceId: null, online: false, joinedAt: null });
      existing.add(p.name.toLowerCase());
      added++;
    }
    return { ok: true, added, skipped };
  });

  // Ripristino dopo riavvio del server (copia salvata nel browser della dashboard)
  adminOn('admin:restoreRoster', ({ roster }) => {
    if (state.roster.size > 0 || !Array.isArray(roster)) return { ok: false };
    for (const r of roster.slice(0, MAX_ROSTER)) {
      const code = normCode(r.code);
      const name = clean(r.name, MAX_NAME);
      if (code.length < 4 || name.length < 2 || state.roster.has(code)) continue;
      const gender = ['M', 'F', '?'].includes(r.gender) ? r.gender : guessGender(name);
      state.roster.set(code, { code, name, gender, deviceId: null, online: false, joinedAt: null });
    }
    io.emit('rehello'); // i telefoni rimandano il loro codice
    return { ok: true, restored: state.roster.size };
  });

  adminOn('admin:rename', ({ code, name }) => {
    const r = state.roster.get(code);
    const n = clean(name, MAX_NAME);
    if (r && n.length >= 2) r.name = n;
  });

  adminOn('admin:release', ({ code }) => {
    // scollega il telefono dal codice (es. ragazzo che ha cambiato telefono)
    const r = state.roster.get(code);
    if (!r || !r.deviceId) return;
    kickDevice(r.deviceId, 'Il tuo codice è stato scollegato. Reinseriscilo.');
    r.deviceId = null;
  });

  adminOn('admin:removeRoster', ({ code }) => {
    const r = state.roster.get(code);
    if (!r) return;
    if (r.deviceId) kickDevice(r.deviceId, 'Sei stato rimosso dalla lista.');
    state.roster.delete(code);
    state.answered.delete(code);
    state.answers = state.answers.filter((a) => a.code !== code);
    if (state.teams) state.teams = state.teams.map((t) => t.filter((c) => c !== code));
  });

  adminOn('admin:start', ({ question }) => {
    const q = clean(question, 300);
    if (!q) return { ok: false, error: 'Scrivi una domanda' };
    if (state.question && state.answers.length)
      state.history.push({ round: state.round, question: state.question, answers: state.answers });
    state.round++;
    state.question = q;
    state.answers = [];
    state.answered = new Set();
    state.phase = 'question';
    state.view = 'answers';
  });

  adminOn('admin:stop', () => { if (state.phase === 'question') state.phase = 'closed'; });
  adminOn('admin:reopen', () => { if (state.question) state.phase = 'question'; });
  adminOn('admin:view', ({ view }) => { if (['lobby', 'answers', 'teams'].includes(view)) state.view = view; });
  adminOn('admin:showNames', ({ value }) => { state.showNames = !!value; });
  adminOn('admin:deleteAnswer', ({ id }) => { state.answers = state.answers.filter((x) => x.id !== id); });
  adminOn('admin:allowAgain', ({ code }) => {
    state.answered.delete(code);
    state.answers = state.answers.filter((x) => x.code !== code);
  });

  adminOn('admin:makeTeams', ({ includeAbsent }) => {
    const people = (includeAbsent ? [...state.roster.values()] : joined()).map((r) => ({ id: r.code, gender: r.gender }));
    if (!people.length) return { ok: false, error: includeAbsent ? 'La lista è vuota' : 'Nessun ragazzo è ancora entrato' };
    state.teams = makeTeams(people);
  });
  adminOn('admin:clearTeams', () => { state.teams = null; if (state.view === 'teams') state.view = 'lobby'; });
  adminOn('admin:setGender', ({ code, gender }) => {
    const r = state.roster.get(code);
    if (r && ['M', 'F', '?'].includes(gender)) r.gender = gender;
  });
  adminOn('admin:moveTeam', ({ code, team }) => {
    if (!state.teams || !state.roster.has(code)) return;
    state.teams = state.teams.map((t) => t.filter((c) => c !== code));
    if (team >= 0 && team < state.teams.length) state.teams[team].push(code);
  });

  // Nuova sessione: tiene la lista ragazzi e i codici, azzera il resto
  adminOn('admin:resetSession', () => {
    Object.assign(state, { phase: 'lobby', view: 'lobby', question: '', round: 0, answers: [], answered: new Set(), teams: null, history: [] });
  });

  // Cancella anche la lista e i codici
  adminOn('admin:resetAll', () => {
    Object.assign(state, { phase: 'lobby', view: 'lobby', question: '', round: 0, answers: [], answered: new Set(), teams: null, history: [] });
    state.roster.clear();
    io.emit('kicked', '');
  });

  socket.on('disconnect', () => broadcast());
});

server.listen(PORT, () => {
  console.log(`\n  Server avviato sulla porta ${PORT}`);
  console.log(`  Dashboard:  http://localhost:${PORT}/admin   (PIN: ${process.env.ADMIN_PIN ? '***' : ADMIN_PIN})`);
  console.log(`  Proiettore: http://localhost:${PORT}/display`);
  console.log(`  Telefoni:   http://${lanIp()}:${PORT}/  (stessa rete Wi-Fi)\n`);
});
