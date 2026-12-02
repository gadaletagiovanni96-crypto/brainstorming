# AC Live – domande dal vivo con QR code

Web app per incontri di Azione Cattolica:

- **/display** → schermo del proiettore: QR code, risposte che arrivano in diretta, squadre.
- **/admin** → dashboard (protetta da PIN): carichi la lista dei ragazzi (ognuno riceve un codice numerico di 4 cifre), stampi i bigliettini, imposti la domanda, premi START, generi le 6 squadre.
- **/** → pagina per gli smartphone (ci arrivano dal QR): codice → risposta (una sola per domanda).

Le risposte sono **anonime**: il server non salva chi ha scritto cosa (né sul proiettore, né in dashboard, né nel CSV).

Ogni codice vale su un solo telefono; dalla dashboard si può "scollegare" (🔓) per usarlo su un altro.
Se il server si riavvia, la dashboard ricarica la lista dal proprio browser e i telefoni si ricollegano da soli.

## Avvio in locale

```bash
npm install
npm start
```

Poi apri `http://localhost:3000/admin` (PIN predefinito `ac2026`) e da lì "Apri schermo proiettore".
I telefoni devono essere sulla **stessa Wi-Fi** del computer: il QR punta in automatico all'IP di rete.

Variabili d'ambiente:

| Variabile    | Default  | A cosa serve                                    |
|--------------|----------|-------------------------------------------------|
| `ADMIN_PIN`  | `ac2026` | PIN della dashboard                             |
| `PORT`       | `3000`   | Porta (Render la imposta da solo)              |
| `PUBLIC_URL` | –        | Forza l'indirizzo usato nel QR (di solito inutile) |

Test logica squadre/nomi: `npm test`.

## Pubblicazione su Render

Il file `render.yaml` è già pronto (piano Free, regione Frankfurt): su Render → **New → Blueprint** → scegli il repository → inserisci `ADMIN_PIN` → Deploy.

## Note
- I dati stanno in memoria: un riavvio del server azzera risposte e squadre (i telefoni si ri-registrano da soli col nome salvato).
- Colori modificabili in `public/style.css` (variabili `--ac-*`).
- Elenco nomi per il riconoscimento del sesso in `lib/gender.js`.
