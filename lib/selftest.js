// Test veloce: node lib/selftest.js
const assert = require('assert');
const { guessGender } = require('./gender');
const { makeTeams } = require('./teams');

const cases = { Andrea: 'M', Luca: 'M', Giulia: 'F', 'Maria Chiara': 'F', Beatrice: 'F', Daniele: 'M',
  Simone: 'M', Noemi: 'F', Niccolò: 'M', Mattia: 'M', Francesca: 'F', Paolo: 'M', Xyz: '?' };
for (const [n, g] of Object.entries(cases)) assert.strictEqual(guessGender(n), g, n);

const people = [];
for (let i = 0; i < 23; i++) people.push({ id: 'f' + i, gender: 'F' });
for (let i = 0; i < 17; i++) people.push({ id: 'm' + i, gender: 'M' });
const teams = makeTeams(people);
const sizes = teams.map((t) => t.length);
const fs = teams.map((t) => t.filter((x) => x[0] === 'f').length);
const ms = teams.map((t) => t.filter((x) => x[0] === 'm').length);
assert(Math.max(...sizes) - Math.min(...sizes) <= 1, 'totali bilanciati');
assert(Math.max(...fs) - Math.min(...fs) <= 1, 'femmine bilanciate');
assert(Math.max(...ms) - Math.min(...ms) <= 1, 'maschi bilanciati');
// vivaci: mai concentrati, sempre distribuiti (scarto max 1) senza perdere il bilanciamento M/F
{
  const ppl = [];
  for (let i = 0; i < 30; i++) ppl.push({ id: 'f' + i, gender: 'F', lively: i < 4 });
  for (let i = 0; i < 28; i++) ppl.push({ id: 'm' + i, gender: 'M', lively: i < 9 });
  const by = Object.fromEntries(ppl.map((p) => [p.id, p]));
  for (let r = 0; r < 30; r++) {
    const t = makeTeams(ppl).map((x) => x.map((id) => by[id]));
    const spread = (f) => { const v = t.map((x) => x.filter(f).length); return Math.max(...v) - Math.min(...v); };
    assert(spread(() => true) <= 1, 'totali');
    assert(spread((p) => p.lively) <= 1, 'vivaci');
    assert(spread((p) => p.gender === 'F') <= 1, 'femmine con vivaci');
    assert(spread((p) => p.gender === 'M') <= 1, 'maschi con vivaci');
  }
}

const { checkText } = require('./filter');
for (const t of ['sei uno stronzo', 'CAZZZZO', 'c a z z o', 'd1o c4ne', 'porco dio', 'vaffanculo', 'm.e.r.d.a', 'porca madonna'])
  assert(checkText(t).flagged, 'deve segnalare: ' + t);
for (const t of ['La comunità è famiglia', 'una foto ricordo', 'Lo scopo della vita', 'Dio ci vuole bene', 'la Madonna è nostra madre', 'il sacerdote della diocesi', 'fucsia'])
  assert(!checkText(t).flagged, 'non deve segnalare: ' + t);
assert(checkText('che noia', ['noia']).flagged, 'parole aggiunte');

console.log('OK', { sizes, fs, ms });
