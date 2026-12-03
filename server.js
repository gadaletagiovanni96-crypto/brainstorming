const path = require('path');
const fs = require('fs');

// Legge il file .env se esiste (comodo in locale: MONGODB_URI, ADMIN_PIN...)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {}

const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { guessGender } = require('./lib/gender');
const { TEAMS, makeTeams, bestTeamFor } = require('./lib/teams');
const { createStore } = require('./lib/store');
const { codesPdf } = require('./lib/pdf');
const { standsPdf } = require('./lib/standsPdf');
const { checkText } = require('./lib/filter');
const { DEFAULT_ROTATION, sanitizeRotation, teamPlan } = require('./lib/rotation');

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || 'ac2026';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const MAX_NAME = 40;
const MAX_ANSWER = 280;
const MAX_ROSTER = 1000;

const app = express();
const server = http.createServer(app);
// ping più frequenti: il server si accorge in ~15 secondi di un telefono che ha chiuso la pagina
const io = new Server(server, { pingInterval: 8000, pingTimeout: 7000 });
// chi va offline resta sul proiettore ancora per questo tempo (es. schermo bloccato un attimo)
const OFFLINE_GRACE_MS = 30000;

// ---------------------------------------------------------------------------
// Stato. Tenuto in memoria per velocità e salvato su MongoDB (se MONGODB_URI è
// impostata). Senza database, la lista ragazzi ha comunque una copia di sicurezza
// nel browser della dashboard, che la ricarica se il server si riavvia.
// ---------------------------------------------------------------------------
const state = {
  phase: 'lobby', // lobby | question | closed
  view: 'lobby', // lobby | answers | teams
  question: '',
  round: 0,
  roster: new Map(), // code -> { code, name, gender, deviceId, online, joinedAt }
  answers: [], // { id, n, text } — ANONIME: non si salva chi ha scritto cosa
  answered: new Set(), // codici che hanno già risposto al round corrente
  teams: null, // array di array di codici
  teamsOnPhones: false, // se true ogni telefono mostra la propria squadra e i compagni
  rotation: DEFAULT_ROTATION, // per ogni squadra: stand turno per turno
  currentTurn: 0, // 0 = rotazione non iniziata
  // Moderazione: le risposte segnalate dal filtro NON vanno sul proiettore finché un animatore
  // non le accetta. Solo per queste si tiene il collegamento con chi le ha scritte.
  moderation: new Map(), // id -> { _id, round, question, text, code, name, matches, status }
  customWords: [], // parole da bloccare aggiunte dalla dashboard
};
const MAX_CUSTOM_WORDS = 300;
let answerSeq = 0;
let store = null; // inizializzato all'avvio

function persistMeta() {
  store.saveMeta({
    phase: state.phase,
    view: state.view,
    question: state.question,
    round: state.round,
    teams: state.teams,
    teamsOnPhones: state.teamsOnPhones,
    customWords: state.customWords,
    rotation: state.rotation,
    currentTurn: state.currentTurn,
    answered: [...state.answered].sort(), // ordinato: non rivela l'ordine di risposta
  });
}
const saveP = (r) => store.saveParticipant(r);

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
// Formati accettati: "Mario Rossi", "Mario Rossi; M", "Mario Rossi; M; V", "Andrea (F)", "Luca Neri *"
//   M / F = sesso   ·   V, vivace oppure * = ragazzo vivace
function parseLine(line) {
  let rest = String(line || '');
  let gender = null;
  let lively = false;
  for (;;) {
    const m = rest.match(/^(.*?)\s*(?:[;,\t|]\s*\(?(m|f|v|vivace|\*)\)?|\((m|f|v|vivace)\)|\*)\s*$/i);
    if (!m || m[1].trim().length < 2) break;
    const tok = (m[2] || m[3] || '*').toLowerCase();
    if (tok === 'm' || tok === 'f') gender = gender || tok.toUpperCase();
    else lively = true;
    rest = m[1];
  }
  const name = clean(rest, MAX_NAME);
  return name.length >= 2 ? { name, gender: gender || guessGender(name), lively } : null;
}

// Pubblica una risposta anonima (sul proiettore se è del round in corso, e nell'archivio)
function publishAnswer(text, round, question) {
  const a = { id: crypto.randomUUID(), n: ++answerSeq, text };
  if (round === state.round) state.answers.push(a);
  store.insertAnswer({ _id: a.id, round, question, n: a.n, text });
}

function teamIndexOf(code) {
  if (!state.teams) return -1;
  return state.teams.findIndex((t) => t.includes(code));
}

// withPrivate = dati solo per la dashboard (es. ragazzi vivaci): mai su proiettore o telefoni
function teamsPayload(withPrivate = false) {
  if (!state.teams) return null;
  return state.teams.map((members, i) => ({
    ...TEAMS[i],
    members: members
      .map((c) => state.roster.get(c))
      .filter(Boolean)
      .map((p) => ({ code: p.code, name: p.name, gender: p.gender, ...(withPrivate ? { lively: !!p.lively } : {}) })),
    plan: planFor(i),
  }));
}

// Percorso di una squadra, con nome e colore delle squadre che stanno nello stesso stand
function planFor(teamIdx) {
  return teamPlan(state.rotation, teamIdx).map((p) => ({
    turn: p.turn,
    where: p.where,
    with: p.with.map((j) => ({ name: TEAMS[j].name, color: TEAMS[j].color })),
  }));
}

function publicState() {
  return {
    currentTurn: state.currentTurn,
    phase: state.phase,
    view: state.view,
    question: state.question,
    round: state.round,
    participants: visibleOnDisplay().map((p) => ({ id: p.code, name: p.name })),
    // denominatore "risposte / presenti": chi è collegato + chi ha già risposto (solo un numero, resta anonimo)
    expected: new Set([...visibleOnDisplay().map((p) => p.code), ...state.answered]).size,
    answers: state.answers.map((a) => ({ id: a.id, text: a.text })),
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
      lively: !!r.lively,
      joined: !!r.deviceId,
      online: r.online,
      team: teamIndexOf(r.code),
    })),
    answeredCount: state.answered.size,
    storage: store.kind,
    teams: teamsPayload(true),
    teamsOnPhones: state.teamsOnPhones,
    customWords: state.customWords,
    rotation: state.rotation,
    // in attesa: SENZA nome (si vede solo se la risposta viene rifiutata)
    pending: [...state.moderation.values()]
      .filter((m) => m.status === 'pending')
      .map((m) => ({ id: m._id, text: m.text, matches: m.matches, round: m.round, question: m.question })),
    rejected: [...state.moderation.values()]
      .filter((m) => m.status === 'rejected')
      .sort((a, b) => b.decidedAt - a.decidedAt)
      .map((m) => ({ id: m._id, text: m.text, name: m.name, round: m.round, question: m.question })),
  };
}

function participantState(deviceId) {
  const code = codeOfDevice(deviceId);
  const r = code && state.roster.get(code);
  const t = code ? teamIndexOf(code) : -1;
  return {
    currentTurn: state.currentTurn,
    registered: !!r,
    name: r ? r.name : null,
    code: r ? r.code : null,
    phase: state.phase,
    question: state.question,
    round: state.round,
    answered: !!r && state.answered.has(r.code),
    team:
      t >= 0 && (state.teamsOnPhones || state.view === 'teams')
        ? {
            ...TEAMS[t],
            members: state.teams[t]
              .filter((c) => c !== code)
              .map((c) => state.roster.get(c)?.name)
              .filter(Boolean)
              .sort((a, b) => a.localeCompare(b, 'it')),
            plan: planFor(t),
          }
        : null,
  };
}

let broadcastTimer = null;
function broadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    persistMeta();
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
  const now = Date.now();
  for (const r of state.roster.values()) {
    const isOn = !!r.deviceId && online.has(r.deviceId);
    if (r.online && !isOn) r.offlineSince = now;
    r.online = isOn;
  }
}

// Sul proiettore: solo chi è collegato (o è offline da meno di OFFLINE_GRACE_MS)
function visibleOnDisplay() {
  const now = Date.now();
  return joined().filter((r) => r.online || (r.offlineSince && now - r.offlineSince < OFFLINE_GRACE_MS));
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
    saveP(r);
    if (state.teams && teamIndexOf(code) < 0) {
      const idx = bestTeamFor(r, state.teams, (c) => state.roster.get(c));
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

// Per il cron-job esterno (es. cron-job.org ogni 10 minuti): tiene attivi server e database
app.get('/ping', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const t = Date.now();
    await store.ping();
    res.json({ ok: true, db: store.kind, ms: Date.now() - t });
  } catch (err) {
    console.error('[ping] database non raggiungibile:', err.message);
    res.status(503).json({ ok: false, db: store.kind, error: 'database non raggiungibile' });
  }
});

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

app.get('/api/export.csv', async (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  const rows = [['round', 'domanda', 'risposta']];
  for (const a of await store.archive()) rows.push([a.round, a.question, a.text]);
  csv(res, 'risposte.csv', rows);
});

app.get('/api/archive', async (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  const rounds = [];
  for (const a of await store.archive()) {
    let r = rounds[rounds.length - 1];
    if (!r || r.round !== a.round) rounds.push((r = { round: a.round, question: a.question, answers: [] }));
    r.answers.push(a.text);
  }
  res.json(rounds.reverse());
});

const sortedRoster = () => [...state.roster.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'));

// Cartelli A4 "dietroporta" degli stand, dalla rotazione salvata
app.get('/api/stands.pdf', (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  standsPdf(res, state.rotation);
});

app.get('/api/codes.pdf', async (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  if (!state.roster.size) return res.status(400).send('La lista ragazzi è vuota');
  await codesPdf(res, sortedRoster(), baseUrl(req) + '/');
});

app.get('/api/codes.csv', (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.status(403).send('PIN errato');
  const rows = [['nome', 'codice', 'sesso']];
  sortedRoster().forEach((r) => rows.push([r.name, r.code, r.gender]));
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
    const check = checkText(t, state.customWords);
    if (check.flagged) {
      // risposta sospetta: va in attesa, non sul proiettore
      const m = {
        _id: crypto.randomUUID(),
        round: state.round,
        question: state.question,
        text: t,
        code,
        name: r.name,
        matches: check.matches,
        status: 'pending',
      };
      state.moderation.set(m._id, m);
      store.saveModeration(m);
    } else {
      publishAnswer(t, state.round, state.question);
    }
    reply({ ok: true });
    broadcast();
  });

  // --- Dashboard ---
  socket.on('admin:auth', ({ pin } = {}, ack) => {
    if (pin !== ADMIN_PIN) return ack && ack({ ok: false });
    socket.join('admin');
    socket.data.admin = true;
    ack && ack({ ok: true, rosterEmpty: state.roster.size === 0, storage: store.kind });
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
      const r = { code, name: p.name, gender: p.gender, lively: p.lively, deviceId: null, online: false, joinedAt: null };
      state.roster.set(code, r);
      saveP(r);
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
      const p = { code, name, gender, lively: !!r.lively, deviceId: null, online: false, joinedAt: null };
      state.roster.set(code, p);
      saveP(p);
    }
    io.emit('rehello'); // i telefoni rimandano il loro codice
    return { ok: true, restored: state.roster.size };
  });

  adminOn('admin:rename', ({ code, name }) => {
    const r = state.roster.get(code);
    const n = clean(name, MAX_NAME);
    if (r && n.length >= 2) { r.name = n; saveP(r); }
  });

  // Permette a un ragazzo di inviare un'altra risposta alla domanda in corso.
  // La risposta già data resta (è anonima, non si sa quale sia): si toglie a mano con il cestino.
  adminOn('admin:allowAgain', ({ code }) => {
    const r = state.roster.get(code);
    if (!r) return { ok: false, error: 'Ragazzo non trovato' };
    if (!state.question) return { ok: false, error: 'Non c\'è nessuna domanda avviata' };
    state.answered.delete(code);
    return { ok: true, name: r.name, open: state.phase === 'question' };
  });

  adminOn('admin:release', ({ code }) => {
    // scollega il telefono dal codice (es. ragazzo che ha cambiato telefono)
    const r = state.roster.get(code);
    if (!r || !r.deviceId) return;
    kickDevice(r.deviceId, 'Il tuo codice è stato scollegato. Reinseriscilo.');
    r.deviceId = null;
    saveP(r);
  });

  adminOn('admin:removeRoster', ({ code }) => {
    const r = state.roster.get(code);
    if (!r) return;
    if (r.deviceId) kickDevice(r.deviceId, 'Sei stato rimosso dalla lista.');
    state.roster.delete(code);
    store.deleteParticipant(code);
    state.answered.delete(code);
    if (state.teams) state.teams = state.teams.map((t) => t.filter((c) => c !== code));
  });

  // --- Moderazione ---
  adminOn('admin:accept', ({ id }) => {
    const m = state.moderation.get(id);
    if (!m || m.status !== 'pending') return;
    // diventa una risposta normale e ANONIMA: il collegamento col ragazzo viene cancellato
    publishAnswer(m.text, m.round, m.question);
    state.moderation.delete(id);
    store.deleteModeration(id);
  });

  adminOn('admin:reject', ({ id }) => {
    const m = state.moderation.get(id);
    if (!m || m.status !== 'pending') return;
    m.status = 'rejected';
    m.decidedAt = Date.now();
    store.saveModeration(m);
  });

  adminOn('admin:forgetRejected', ({ id }) => {
    const m = state.moderation.get(id);
    if (!m || m.status !== 'rejected') return;
    state.moderation.delete(id);
    store.deleteModeration(id);
  });

  adminOn('admin:setWords', ({ text }) => {
    const words = [...new Set(String(text || '').split(/[\n,;]+/).map((w) => clean(w, 40).toLowerCase()).filter((w) => w.length >= 2))];
    state.customWords = words.slice(0, MAX_CUSTOM_WORDS);
    return { ok: true, count: state.customWords.length };
  });

  adminOn('admin:start', ({ question }) => {
    const q = clean(question, 300);
    if (!q) return { ok: false, error: 'Scrivi una domanda' };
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
  adminOn('admin:deleteAnswer', ({ id }) => {
    state.answers = state.answers.filter((x) => x.id !== id);
    store.deleteAnswer(id);
  });

  adminOn('admin:makeTeams', ({ includeAbsent }) => {
    const people = (includeAbsent ? [...state.roster.values()] : joined()).map((r) => ({ id: r.code, gender: r.gender, lively: !!r.lively }));
    if (!people.length) return { ok: false, error: includeAbsent ? 'La lista è vuota' : 'Nessun ragazzo è ancora entrato' };
    state.teams = makeTeams(people);
  });
  adminOn('admin:clearTeams', () => {
    state.teams = null;
    state.teamsOnPhones = false;
    if (state.view === 'teams') state.view = 'lobby';
  });
  adminOn('admin:setRotation', ({ rotation }) => {
    const r = sanitizeRotation(rotation, TEAMS.length);
    if (!r) return { ok: false, error: 'Rotazione non valida' };
    state.rotation = r;
    state.currentTurn = Math.min(state.currentTurn, r[0].length);
  });
  adminOn('admin:resetRotation', () => {
    state.rotation = DEFAULT_ROTATION;
    state.currentTurn = Math.min(state.currentTurn, DEFAULT_ROTATION[0].length);
  });
  adminOn('admin:setTurn', ({ turn }) => {
    const n = Number(turn);
    if (Number.isInteger(n) && n >= 0 && n <= state.rotation[0].length) state.currentTurn = n;
  });

  adminOn('admin:teamsOnPhones', ({ value }) => {
    if (value && !state.teams) return { ok: false, error: 'Prima genera le squadre' };
    state.teamsOnPhones = !!value;
  });
  adminOn('admin:setLively', ({ code, value }) => {
    const r = state.roster.get(code);
    if (r) { r.lively = !!value; saveP(r); }
  });

  adminOn('admin:setGender', ({ code, gender }) => {
    const r = state.roster.get(code);
    if (r && ['M', 'F', '?'].includes(gender)) { r.gender = gender; saveP(r); }
  });
  adminOn('admin:moveTeam', ({ code, team }) => {
    if (!state.teams || !state.roster.has(code)) return;
    state.teams = state.teams.map((t) => t.filter((c) => c !== code));
    if (team >= 0 && team < state.teams.length) state.teams[team].push(code);
  });

  // Nuovo incontro: tiene lista e codici, scollega i telefoni, azzera domanda e squadre.
  // Le risposte già date restano nell'archivio.
  adminOn('admin:resetSession', () => {
    Object.assign(state, { phase: 'lobby', view: 'lobby', question: '', answers: [], answered: new Set(), teams: null, teamsOnPhones: false, currentTurn: 0 });
    for (const r of state.roster.values()) {
      if (r.deviceId) kickDevice(r.deviceId, '');
      r.deviceId = null;
      r.joinedAt = null;
      saveP(r);
    }
  });

  // Cancella lista e codici (l'archivio risposte resta)
  adminOn('admin:resetAll', () => {
    Object.assign(state, { phase: 'lobby', view: 'lobby', question: '', answers: [], answered: new Set(), teams: null, teamsOnPhones: false, currentTurn: 0 });
    state.roster.clear();
    store.clearParticipants();
    io.emit('kicked', '');
  });

  socket.on('admin:clearArchive', async (payload, ack) => {
    if (!socket.data.admin) return ack && ack({ ok: false, error: 'Non autorizzato' });
    await store.clearArchive();
    await store.clearModeration();
    state.moderation.clear();
    state.answers = [];
    ack && ack({ ok: true });
    broadcast();
  });

  socket.on('disconnect', () => {
    broadcast();
    // allo scadere dell'attesa il nome sparisce dal proiettore
    setTimeout(broadcast, OFFLINE_GRACE_MS + 500);
  });
});

async function main() {
  store = await createStore();
  const saved = await store.load();
  for (const p of saved.participants) {
    state.roster.set(p._id, { code: p._id, name: p.name, gender: p.gender, lively: !!p.lively, deviceId: p.deviceId || null, online: false, joinedAt: p.joinedAt || null });
  }
  if (saved.meta) {
    const m = saved.meta;
    Object.assign(state, {
      phase: m.phase || 'lobby',
      view: m.view || 'lobby',
      question: m.question || '',
      round: m.round || 0,
      teams: Array.isArray(m.teams) ? m.teams : null,
      teamsOnPhones: !!m.teamsOnPhones && Array.isArray(m.teams),
      customWords: Array.isArray(m.customWords) ? m.customWords : [],
      rotation: sanitizeRotation(m.rotation, TEAMS.length) || DEFAULT_ROTATION,
      currentTurn: Number.isInteger(m.currentTurn) ? m.currentTurn : 0,
      answered: new Set(m.answered || []),
    });
  }
  state.answers = saved.answers.map((a) => ({ id: a._id, n: a.n, text: a.text }));
  for (const m of saved.moderation || []) state.moderation.set(m._id, m);
  answerSeq = state.answers.reduce((mx, a) => Math.max(mx, a.n || 0), 0);
  server.listen(PORT, () => {
    console.log(`\n  Archivio: ${store.kind}  (${state.roster.size} ragazzi in lista)`);
    console.log(`  Server avviato sulla porta ${PORT}`);
    console.log(`  Dashboard:  http://localhost:${PORT}/admin   (PIN: ${process.env.ADMIN_PIN ? '***' : ADMIN_PIN})`);
    console.log(`  Proiettore: http://localhost:${PORT}/display`);
    console.log(`  Telefoni:   http://${lanIp()}:${PORT}/  (stessa rete Wi-Fi)\n`);
  });
}

// Render (e Ctrl+C) mandano un segnale prima di spegnere: salvo lo stato e chiudo
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (store) {
      persistMeta();
      await store.flush();
    }
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Avvio fallito:', err.message);
  process.exit(1);
});
