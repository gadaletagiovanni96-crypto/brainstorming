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
 * people: array di { id, gender, lively }
 * Ritorna un array di 6 array di id.
 *
 * 1) Distribuzione di base: femmine a giro, poi i maschi ripartono da dove si erano fermate
 *    le femmine, poi gli "sconosciuti". Ogni squadra differisce dalle altre al massimo di 1
 *    persona, sia in totale sia per sesso.
 * 2) Ragazzi vivaci: scambi tra squadre (che non cambiano le dimensioni) finché i vivaci
 *    sono distribuiti il più uniformemente possibile, senza peggiorare il bilanciamento
 *    maschi/femmine. Prima di tutto vengono i vivaci, poi il sesso.
 */
function makeTeams(people, nTeams = TEAMS.length) {
  const teams = Array.from({ length: nTeams }, () => []);
  // Ordine casuale delle squadre, così la "prima" a ricevere non è sempre la stessa
  const order = shuffle([...Array(nTeams).keys()]);
  const groups = ['F', 'M', '?'].map((g) => shuffle(people.filter((p) => (p.gender || '?') === g)));
  let i = 0;
  for (const group of groups) {
    for (const p of group) {
      teams[order[i % nTeams]].push(p);
      i++;
    }
  }
  balance(teams);
  return teams.map((t) => t.map((p) => p.id));
}

// Costo di una divisione: somma dei quadrati dei conteggi per squadra (minimo = più uniforme).
// I vivaci pesano molto più del sesso: non devono mai finire concentrati in un gruppo.
const W_LIVELY = 1000;
const W_GENDER = 10;
const sq = (x) => x * x;
function teamCost(team) {
  let l = 0, f = 0, m = 0, l_f = 0, l_m = 0;
  for (const p of team) {
    if (p.lively) l++;
    if (p.gender === 'F') { f++; if (p.lively) l_f++; }
    if (p.gender === 'M') { m++; if (p.lively) l_m++; }
  }
  // anche tra i vivaci, meglio non avere tutti maschi (o tutte femmine) nello stesso gruppo
  return W_LIVELY * sq(l) + W_GENDER * (sq(f) + sq(m)) + sq(l_f) + sq(l_m);
}

function balance(teams) {
  const cost = teams.map(teamCost);
  for (let pass = 0; pass < 50; pass++) {
    let improved = false;
    for (let a = 0; a < teams.length; a++) {
      for (let b = a + 1; b < teams.length; b++) {
        for (let i = 0; i < teams[a].length; i++) {
          for (let j = 0; j < teams[b].length; j++) {
            const pa = teams[a][i], pb = teams[b][j];
            if (!!pa.lively === !!pb.lively && pa.gender === pb.gender) continue; // scambio inutile
            teams[a][i] = pb; teams[b][j] = pa;
            const ca = teamCost(teams[a]), cb = teamCost(teams[b]);
            if (ca + cb < cost[a] + cost[b]) {
              cost[a] = ca; cost[b] = cb; improved = true;
            } else {
              teams[a][i] = pa; teams[b][j] = pb; // annulla
            }
          }
        }
      }
    }
    if (!improved) break;
  }
}

/**
 * Sceglie la squadra migliore per un ritardatario:
 * se è vivace, quella con meno vivaci; poi quella con meno ragazzi del suo sesso; poi la più piccola.
 */
function bestTeamFor(person, teams, infoOf) {
  let best = 0;
  let bestScore = Infinity;
  teams.forEach((members, idx) => {
    const infos = members.map(infoOf).filter(Boolean);
    const lively = person.lively ? infos.filter((p) => p.lively).length : 0;
    const sameGender = infos.filter((p) => p.gender === person.gender).length;
    const score = lively * 1e6 + sameGender * 1000 + members.length;
    if (score < bestScore) {
      bestScore = score;
      best = idx;
    }
  });
  return best;
}

module.exports = { TEAMS, makeTeams, bestTeamFor };
