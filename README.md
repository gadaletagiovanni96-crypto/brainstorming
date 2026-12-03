# ACR Sant'Achille – domande dal vivo con QR code

Web app per gli incontri dell'ACR Sant'Achille:

- **/display** → schermo del proiettore: QR code, risposte che arrivano in diretta, squadre.
- **/admin** → dashboard (protetta da PIN): carichi la lista dei ragazzi (ognuno riceve un codice di 4 cifre),
  scarichi il **PDF dei bigliettini** da ritagliare, imposti la domanda, premi START, generi le 6 squadre,
  consulti l'archivio delle risposte.
- **/** → pagina per gli smartphone (ci arrivano dal QR): codice → risposta (una sola per domanda).

Le risposte sono **anonime**: il server non salva chi ha scritto cosa (né sul proiettore, né in dashboard,
né nel database, né nel CSV).

**Ragazzi vivaci** (⚡ in dashboard, oppure `; V` nella lista incollata): la divisione in 6 squadre li
distribuisce in modo uniforme (scarto massimo 1 tra le squadre) mantenendo il bilanciamento maschi/femmine.
L'informazione resta solo in dashboard: non arriva mai al proiettore né ai telefoni.

**Filtro risposte inopportune** (`lib/filter.js`, gratuito, nessun servizio esterno): le risposte con
parolacce, bestemmie o insulti (anche storpiati: `str0nzo`, `c a z z o`, `d1o c4ne`) non vanno sul proiettore
ma nel riquadro "Da controllare" della dashboard, senza nome. Se l'animatore le **accetta** diventano anonime
come le altre; se le **rifiuta** compare il nome di chi le ha scritte. Altre parole si aggiungono dalla dashboard.

Ogni codice vale su un solo telefono; dalla dashboard si può "scollegare" (🔓) per usarlo su un altro.

## Database (MongoDB)

Se è impostata la variabile `MONGODB_URI`, lista ragazzi, codici, stato e risposte vengono salvati su MongoDB
e sopravvivono ai riavvii: la lista si può preparare da casa giorni prima.
Senza `MONGODB_URI` l'app funziona lo stesso, ma tutto resta in memoria.

Collezioni (database `aclive`, modificabile con `MONGODB_DB`):

| Collezione     | Contenuto                                                        |
|----------------|------------------------------------------------------------------|
| `participants` | codice, nome, sesso, telefono collegato                          |
| `answers`      | round, domanda, testo — **nessun riferimento a chi ha risposto** |
| `meta`         | stato corrente (domanda, fase, squadre, chi ha già risposto)     |

## Avvio in locale

```bash
npm install
cp .env.example .env    # poi metti il tuo ADMIN_PIN e MONGODB_URI (facoltativo)
npm start
```

Apri `http://localhost:3000/admin` e da lì "Apri schermo proiettore".
I telefoni devono essere sulla **stessa Wi-Fi** del computer: il QR punta in automatico all'IP di rete.

| Variabile     | Default  | A cosa serve                                   |
|---------------|----------|------------------------------------------------|
| `ADMIN_PIN`   | `ac2026` | PIN della dashboard (**cambialo!**)            |
| `MONGODB_URI` | –        | Connessione MongoDB (es. Atlas)                |
| `MONGODB_DB`  | `aclive` | Nome del database                              |
| `PORT`        | `3000`   | Porta (Render la imposta da solo)              |
| `PUBLIC_URL`  | –        | Forza l'indirizzo usato nel QR                 |

Test logica squadre/nomi: `npm test`.

## Pubblicazione su Render

`render.yaml` è già pronto (piano Free, regione Frankfurt): su Render → **New → Blueprint** → scegli il
repository → inserisci `ADMIN_PIN` e `MONGODB_URI` → Deploy.

## Note
- Colori modificabili in `public/style.css` (variabili `--ac-*`).
- Elenco nomi per il riconoscimento del sesso in `lib/gender.js`.

## Tenere sempre attivi server e database

Il piano Free di Render spegne il servizio dopo 15 minuti senza visite. L'endpoint **`/ping`** risponde
`{"ok":true}` e fa anche una piccola lettura su MongoDB, così restano attivi entrambi.
Basta un cron-job esterno gratuito (es. **cron-job.org**) che apre `https://<tuo-servizio>.onrender.com/ping`
ogni 10 minuti.
