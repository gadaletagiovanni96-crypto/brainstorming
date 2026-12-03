// Rotazione degli stand: per ogni squadra (nell'ordine di lib/teams.js) l'elenco degli stand, turno per turno.
// Due o più squadre con lo stesso stand nello stesso turno stanno insieme (es. "Stand C").
// Predefinita: "Rotazione stand – schede per squadra" (Squadra 1 = Rossa ... Squadra 6 = Arancione).
const DEFAULT_ROTATION = [
  ['Stand C', 'Stand B1', 'Stand A1'], // Squadra 1 - Rossa
  ['Stand C', 'Stand B2', 'Stand A2'], // Squadra 2 - Gialla
  ['Stand A1', 'Stand C', 'Stand B1'], // Squadra 3 - Verde
  ['Stand A2', 'Stand C', 'Stand B2'], // Squadra 4 - Azzurra
  ['Stand B1', 'Stand A1', 'Stand C'], // Squadra 5 - Viola
  ['Stand B2', 'Stand A2', 'Stand C'], // Squadra 6 - Arancione
];
const MAX_TURNS = 10;
const MAX_LEN = 30;

const key = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Valida/ripulisce una rotazione arrivata dalla dashboard. */
function sanitizeRotation(rot, nTeams) {
  if (!Array.isArray(rot) || rot.length !== nTeams) return null;
  const turns = Math.min(MAX_TURNS, Math.max(...rot.map((r) => (Array.isArray(r) ? r.length : 0))));
  if (turns < 1) return null;
  return rot.map((r) =>
    Array.from({ length: turns }, (_, i) =>
      String((Array.isArray(r) && r[i]) || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_LEN)
    )
  );
}

/** Percorso di una squadra: [{ turn, where, with: [indici squadre che sono nello stesso stand] }] */
function teamPlan(rotation, teamIdx) {
  if (!rotation || !rotation[teamIdx]) return [];
  return rotation[teamIdx].map((where, i) => ({
    turn: i + 1,
    where,
    with: where
      ? rotation.map((r, j) => (j !== teamIdx && key(r[i]) === key(where) ? j : -1)).filter((j) => j >= 0)
      : [],
  }));
}

module.exports = { DEFAULT_ROTATION, MAX_TURNS, sanitizeRotation, teamPlan };
