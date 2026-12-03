// Persistenza: MongoDB se è impostata MONGODB_URI, altrimenti solo memoria.
//
// Collezioni:
//   participants  { _id: codice, name, gender, deviceId, joinedAt }
//   answers       { _id: uuid, round, question, n, text }   <- ANONIME: nessun codice/nome/orario
//   meta          { _id: 'state', phase, view, question, round, teams, answered: [codici ordinati] }
//   moderation    { _id, round, question, text, code, name, matches, status: 'pending'|'rejected' }
//                 <- SOLO le risposte segnalate dal filtro: se accettate il record viene cancellato
//                    e la risposta passa in "answers" anonima; se rifiutate resta col nome.
//
// Per l'anonimato: le risposte non contengono riferimenti a chi le ha scritte e usano id casuali
// (non ObjectId, che contiene l'orario). L'elenco di chi ha già risposto è salvato ordinato,
// così non si può incrociare con l'ordine di arrivo delle risposte.

const { MongoClient } = require('mongodb');

function memoryStore() {
  const answers = [];
  const moderation = new Map();
  return {
    kind: 'memoria',
    saveModeration(m) {
      moderation.set(m._id, m);
    },
    deleteModeration(id) {
      moderation.delete(id);
    },
    async clearModeration() {
      moderation.clear();
    },
    async load() {
      return { meta: null, participants: [], answers: [], moderation: [] };
    },
    saveMeta() {},
    async flush() {},
    saveParticipant() {},
    deleteParticipant() {},
    clearParticipants() {},
    insertAnswer(a) {
      answers.push(a);
    },
    deleteAnswer(id) {
      const i = answers.findIndex((a) => a._id === id);
      if (i >= 0) answers.splice(i, 1);
    },
    async archive() {
      return answers.slice();
    },
    async clearArchive() {
      answers.length = 0;
    },
    async ping() {},
  };
}

async function mongoStore(uri) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || 'aclive');
  const participants = db.collection('participants');
  const answers = db.collection('answers');
  const meta = db.collection('meta');
  const moderation = db.collection('moderation');
  await answers.createIndex({ round: 1, n: 1 });

  const log = (what) => (err) => console.error(`[mongo] errore ${what}:`, err.message);
  let metaTimer = null;
  let pendingMeta = null;

  return {
    kind: 'MongoDB',
    async load() {
      const [m, p] = await Promise.all([meta.findOne({ _id: 'state' }), participants.find().toArray()]);
      const round = m ? m.round : 0;
      const current = round ? await answers.find({ round }).sort({ n: 1 }).toArray() : [];
      const mod = await moderation.find().toArray();
      return { meta: m, participants: p, answers: current, moderation: mod };
    },
    saveMeta(doc) {
      // debounce: lo stato cambia spesso, basta salvarlo una volta ogni mezzo secondo
      pendingMeta = doc;
      if (metaTimer) return;
      metaTimer = setTimeout(() => {
        metaTimer = null;
        meta.replaceOne({ _id: 'state' }, pendingMeta, { upsert: true }).catch(log('stato'));
      }, 500);
    },
    async flush() {
      if (metaTimer) {
        clearTimeout(metaTimer);
        metaTimer = null;
        await meta.replaceOne({ _id: 'state' }, pendingMeta, { upsert: true }).catch(log('stato'));
      }
      await client.close().catch(() => {});
    },
    saveParticipant(p) {
      participants
        .replaceOne({ _id: p.code }, { name: p.name, gender: p.gender, lively: !!p.lively, deviceId: p.deviceId, joinedAt: p.joinedAt }, { upsert: true })
        .catch(log('partecipante'));
    },
    deleteParticipant(code) {
      participants.deleteOne({ _id: code }).catch(log('elimina partecipante'));
    },
    clearParticipants() {
      participants.deleteMany({}).catch(log('svuota partecipanti'));
    },
    saveModeration(m) {
      moderation.replaceOne({ _id: m._id }, m, { upsert: true }).catch(log('moderazione'));
    },
    deleteModeration(id) {
      moderation.deleteOne({ _id: id }).catch(log('elimina moderazione'));
    },
    async clearModeration() {
      await moderation.deleteMany({});
    },
    insertAnswer(a) {
      answers.insertOne(a).catch(log('risposta'));
    },
    deleteAnswer(id) {
      answers.deleteOne({ _id: id }).catch(log('elimina risposta'));
    },
    async archive() {
      return answers.find().sort({ round: 1, n: 1 }).toArray();
    },
    async clearArchive() {
      await answers.deleteMany({});
    },
    // usato dal cron-job esterno: tiene "sveglio" anche il database
    async ping() {
      await db.command({ ping: 1 });
      await meta.findOne({ _id: 'state' }, { projection: { _id: 1 } });
    },
  };
}

async function createStore() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return memoryStore();
  return mongoStore(uri);
}

module.exports = { createStore };
