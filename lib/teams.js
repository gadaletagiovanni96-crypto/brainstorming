// Divisione in squadre bilanciate per numero e per sesso.

const TEAMS = [
  { name: 'Squadra Rossa', color: '#e63946' },
  { name: 'Squadra Gialla', color: '#ffc300' },
  { name: 'Squadra Verde', color: '#2a9d4b' },
  { name: 'Squadra Azzurra', color: '#1e90ff' },
  { name: 'Squadra Viola', color: '#8e44ad' },
  { name: 'Squadra Arancione', color: '#f47c20' },
];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * people: array di { id, gender }
 * Ritorna un array di 6 array di id.
 * Le femmine vengono distribuite a giro, poi i maschi ripartono da dove
 * si erano fermate le femmine, poi gli "sconosciuti": così ogni squadra
 * differisce dalle altre al massimo di 1 persona, sia in totale sia per sesso.
 */
function makeTeams(people, nTeams = TEAMS.length) {
  const teams = Array.from({ length: nTeams }, () => []);
  // Ordine casuale delle squadre, così la "prima" a ricevere non è sempre la stessa
  const order = shuffle([...Array(nTeams).keys()]);
  const groups = ['F', 'M', '?'].map((g) => shuffle(people.filter((p) => (p.gender || '?') === g)));
  let i = 0;
  for (const group of groups) {
    for (const p of group) {
      teams[order[i % nTeams]].push(p.id);
      i++;
    }
  }
  return teams;
}

/** Sceglie la squadra migliore per un ritardatario. */
function bestTeamFor(gender, teams, genderOf) {
  let best = 0;
  let bestScore = Infinity;
  teams.forEach((members, idx) => {
    const sameGender = members.filter((id) => genderOf(id) === gender).length;
    const score = sameGender * 1000 + members.length;
    if (score < bestScore) {
      bestScore = score;
      best = idx;
    }
  });
  return best;
}

module.exports = { TEAMS, makeTeams, bestTeamFor };
