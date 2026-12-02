// Filtro risposte inopportune: gira tutto nel server, nessun servizio esterno (gratis).
// Non è perfetto: segnala le risposte sospette, poi decide l'animatore dalla dashboard.
// Per aggiungere parole senza toccare il codice usa il riquadro "Parole da bloccare" in dashboard.

// Parole intere (devono coincidere con una parola della risposta)
const EXACT = `
culo culi culone culona culoni figa fighe fica fiche tette tetta tettona tettone
suca sucami sucamela sucalo troia troie zoccola zoccole negro negri negra negre
busone seghe segaiolo segaioli scopare scopata scopato scopami trombare trombata
cazo cazi cazone minkia mincia sfigato sfigata sfigati
shit dick pussy bitch bitches slut whore nigga nigger faggot porn porno
`;

// Inizio di parola (es. "stronz" trova stronzo, stronza, stronzata...)
const PREFIX = `
cazz kazz stronz coglion merd puttan putan fott incul vaffancul vafancul fancul bastard
minchi rompicoglion rompipall
mongoloid ritardat handicappat cerebroles
froci frocio ricchion culatton zoccol bocchin pompin
porcodi diocan dioporc diobest diomerd dioboi madonnaputt porcamadonn porcocrist
fuck fuk motherf bullshit
`;

// Bestemmie e insulti che i ragazzi scrivono staccati o storpiati ("dio  cane", "c.a.z.z.o"):
// vengono cercati anche nel testo "incollato", senza spazi né punteggiatura
const JOINED = `
porcodio diocane dioporco diobestia diomerda dioboia diostronzo dioladro
porcamadonna madonnaputtana madonnatroia porcocristo cristoputtano
vaffanculo cazzo stronzo coglione puttana merda bastardo minchia
`;

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '€': 'e', '!': 'i' };

const list = (s) => s.split(/\s+/).filter(Boolean);
const normalize = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[013457@$€!]/g, (c) => LEET[c]);
// 3+ lettere uguali -> 2 ("cazzzzo" -> "cazzo", "merdaaaa" -> "merdaa")
const collapse = (s) => s.replace(/(.)\1{2,}/g, '$1$1');
// tutte le doppie -> singole (solo per la ricerca nel testo incollato)
const squeeze = (s) => s.replace(/(.)\1+/g, '$1');
const onlyLetters = (s) => normalize(s).replace(/[^a-z]/g, '');

const EXACT_SET = new Set(list(EXACT).map(onlyLetters));
const PREFIXES = list(PREFIX).map(onlyLetters);
const JOINED_LIST = list(JOINED).map((w) => squeeze(onlyLetters(w)));

/**
 * Controlla una risposta.
 * @param {string} text
 * @param {string[]} extra parole aggiunte dagli animatori (valgono come "inizio di parola")
 * @returns {{ flagged: boolean, matches: string[] }}
 */
function checkText(text, extra = []) {
  const norm = normalize(text);
  const tokens = norm.split(/[^a-z]+/).filter(Boolean).map(collapse);
  const joined = squeeze(norm.replace(/[^a-z]/g, ''));
  const extraWords = extra.map(onlyLetters).filter((w) => w.length >= 2);
  const found = new Set();

  for (const t of tokens) {
    if (EXACT_SET.has(t)) found.add(t);
    for (const p of PREFIXES) if (t.startsWith(p)) found.add(t);
    for (const p of extraWords) if (t.startsWith(p)) found.add(t);
  }
  // testo incollato: solo parole lunghe, per non creare falsi allarmi
  for (const w of [...JOINED_LIST, ...extraWords.filter((w) => w.length >= 5).map(squeeze)]) {
    if (joined.includes(w)) found.add(w);
  }
  return { flagged: found.size > 0, matches: [...found].slice(0, 5) };
}

module.exports = { checkText };
