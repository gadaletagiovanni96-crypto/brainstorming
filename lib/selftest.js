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
console.log('OK', { sizes, fs, ms });
