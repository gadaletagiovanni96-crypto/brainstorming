// Stima del sesso a partire dal nome (pensato per nomi italiani).
// Restituisce 'M', 'F' oppure '?' (sconosciuto). Dalla dashboard si può sempre correggere a mano.

const MALE = `
andrea luca nicola mattia elia tobia enea gianluca andrea giosuè giosue noah noa
alessandro alessio alberto aldo alfredo amedeo angelo antonio arturo augusto
bruno carlo cesare christian cristian claudio cosimo damiano daniele dario davide
diego domenico edoardo emanuele emilio enrico enzo ettore fabio fabrizio federico
filippo flavio francesco franco gabriele gaetano giacomo giampaolo gianmarco
gianni giorgio giovanni giulio giuseppe gregorio guido ivan jacopo iacopo
kevin leonardo lorenzo luigi manuel marcello marco mario martino massimo matteo
maurizio michele mirko nathan niccolò niccolo nicolò nicolo omar oscar paolo pasquale
pietro raffaele riccardo roberto rocco salvatore samuele sebastiano sergio simone
stefano thomas tommaso ugo umberto valerio vincenzo vittorio walter
cristiano denis elio ernesto ezio fausto gino giordano ignazio leone lucio
mattias michael mohamed nicholas patrick pier pierluigi piero renato rosario
sandro saverio silvio tiziano ulisse vito zeno gioele gabriel joele daniel
samuel elias isacco ismaele mosè mose abramo natan ruben raul alex max liam
francesco_paolo gianpiero giampiero pierpaolo emiliano adriano luciano mariano
fabiano cristiano giuliano feliciano massimiliano gianfranco carmine sabatino
`;

const FEMALE = `
alice adele agnese alessandra alessia alba anna annalisa arianna asia aurora
barbara beatrice benedetta bianca camilla carla carlotta caterina catia cecilia
chiara cinzia clara claudia cristina daniela debora desirée desiree diana elena
eleonora elisa elisabetta emma erica erika ester eva federica francesca gaia
giada gianna ginevra gioia giorgia giovanna giulia greta ilaria irene isabella
lara laura letizia lisa lucia ludovica luisa maddalena margherita maria marta
martina matilde melissa michela miriam monica nadia noemi nicole ottavia paola
patrizia rachele rebecca roberta rosa sabrina sara serena silvia simona sofia
stefania teresa valentina valeria vanessa veronica viola virginia vittoria
yasmine jasmine yasmin jasmin sharon karin carmen beatrix agata ambra amelia
angela angelica antonella azzurra bea bice camila celeste cloe chloe consuelo
costanza delia denise dorotea elsa emily emilia fabiola fiamma flavia flora
gemma grazia ines ingrid iris isotta jessica lavinia lea leila lidia linda
livia loredana lucrezia mara marina mia micol nina nora olga petra priscilla
raffaella regina rita rossella ruth samanta samantha selene sonia stella susanna
tamara tecla tiziana ursula vera viviana zoe zoé maya maia mya giuditta
annamaria mariangela mariagrazia mariachiara mariasole marisa mariella
`;

const toSet = (s) =>
  new Set(
    s
      .split(/\s+/)
      .map((x) => x.trim())
      .filter(Boolean)
  );

const MALE_SET = toSet(MALE);
const FEMALE_SET = toSet(FEMALE);

function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // toglie gli accenti
    .replace(/[^a-z\s'-]/g, '')
    .trim();
}

function guessGender(fullName) {
  const raw = String(fullName || '').toLowerCase().trim();
  if (!raw) return '?';
  const first = raw.split(/[\s.-]+/)[0];
  const firstNorm = normalize(first);

  // Nomi composti tipo "Maria Chiara", "Gian Marco": guardo il primo nome.
  for (const candidate of [first, firstNorm]) {
    if (FEMALE_SET.has(candidate)) return 'F';
    if (MALE_SET.has(candidate)) return 'M';
  }

  // Euristica sulla desinenza (italiano)
  if (firstNorm.length < 2) return '?';
  if (firstNorm.endsWith('a')) return 'F';
  if (firstNorm.endsWith('o')) return 'M';
  if (firstNorm.endsWith('ina') || firstNorm.endsWith('etta')) return 'F';
  return '?';
}

module.exports = { guessGender };
