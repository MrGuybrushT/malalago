# Malalago

Action criminale dall'alto, nel browser: città di confine su un lago, anni '90, commedia nera.
Tutto procedurale: zero asset esterni. A oggi: guida (tappa 1), editor della città (tappa 2), traffico, gente e polizia (tappa 3), semafori e carrozzerie, missioni, soldi e armi (tappa 4).

## Avvio

```bash
make up        # costruisce e avvia
make down      # spegne
make restart   # spegne, ricostruisce, riavvia
```

Senza `make`: `docker compose up -d --build`.

Poi <http://127.0.0.1:8080>. Se la porta è occupata: `MALALAGO_PORT=9000 docker compose up -d --build`.

## Editor della città

```bash
docker compose -f docker-compose.yml -f docker-compose.editor.yml up -d --build
```

Poi <http://127.0.0.1:8080/editor>. Il gioco resta dov'era. Per spegnere l'editor, rilancia il comando normale.
Solo sul tuo computer: non ha login e scrive in `content/maps`. Su Linux aggiungi `EDITOR_USER="$(id -u):$(id -g)"`.

| Cosa | Come |
|---|---|
| Pennello, linea, rettangolo, secchiello | B, L, R, F |
| Tipo di terreno | 1-9 e 0 |
| Zoom, spostamento | rotella, tasto destro o Spazio e trascina, frecce |
| Annulla, ripeti, salva | Ctrl/Cmd+Z, con Maiusc, Ctrl/Cmd+S |
| Griglia, vista 3D | G, V |
| **Gioca dal punto sotto il cursore** | P |
| Elimina la selezione | Canc |

Si salva solo una mappa valida; nel frattempo la bozza sta nel browser. Le ultime dieci versioni sono in `content/maps/.backup/`.
Una mappa diversa da quella di prova si gioca con `/?mappa=nome-del-file`.

## Missioni

Squilla una cabina, rispondi con `E`, segui la freccia. Le missioni sono file YAML in `content/missioni`: salvi e il gioco le ricarica da solo.
Verbi, esempi e trucchi: [docs/missioni.md](docs/missioni.md).

**Soldi.** I reati pagano, le missioni di più. Lete costa 200 franchetti più 100 a timbro. Quando ti arrestano puoi chiamare un avvocato: costa, ma salva contante e moltiplicatore.
La partita si salva da sola nel browser. Per azzerarla: pannello `T`, "Ricomincia da zero".

## Sviluppo


```bash
npm ci
npm run dev:server   # :8080, serve le mappe
npm run dev:client   # :5173, ricarica a caldo
npm test             # tutto, su copie congelate della mappa e delle missioni
npm run verifica     # controlla le mappe e le missioni vere
```

## Comandi

| Azione | Tastiera | Gamepad |
|---|---|---|
| Guida / cammina | WASD o frecce | stick, RT, LT |
| Freno a mano (derapata); a piedi, sberla o spara | Spazio | A |
| Spara, anche dal finestrino | F | LB |
| Cambia arma, mani nude comprese | Q | croce, destra o sinistra |
| Sali, scendi (anche in corsa), rispondi, compra, chiama l'avvocato | E o Invio | Y |
| Corri | Shift | X |
| Cambia camera | C | RB |
| Pannello regolazioni | T | Start |
| Rimettiti in strada | R | Back |
| Clacson / muto | H / M | B / no |
| Prestazioni / aiuto | F3 / F1 | no |

## La città

Il fascicolo in alto a destra ha cinque timbri. Più timbri, più polizia: dal terzo sparano e chiudono le strade, dal quarto arrivano i dazieri.
Conta solo quello che qualcuno vede. Sparisci dalla vista e la pratica si perde.

**Carrozzeria Lete**: entra e fermati. Ripara, rivernicia a caso e fa sparire la pratica. Le volanti non entrano, e per sette secondi all'uscita sfiorarne una non conta. Dal primo timbro una freccia verde acqua attorno a te indica la più vicina; quella gialla è per le missioni.
Nell'editor: Edifici, un lotto di almeno 2×2 celle, Uso "Carrozzeria", ingresso su una strada.

**Bortolo, Caccia & Pesca**: una coperta sul marciapiede, sotto un luccio di due metri. Una sul lungolago, una ai depositi. Mettiti sulla merce e premi E.

| Arma | Franchetti | Colpi | Dal finestrino | Carattere |
|---|---|---|---|---|
| Zanzara | 300 | 24 | sì | precisa, petulante |
| Macinino | 900 | 90 | sì | raffica, mira a sentimento |
| Doppietta del nonno | 1.200 | 12 | no | da vicino risolve |
| Grappa della zia | 700 | 4 | no | brucia sette secondi, anche te |

La mira è automatica: le staffe rosse dicono a chi tocca, girati per cambiare. I muri fermano i colpi. Sparare si sente: se c'è qualcuno, è un reato anche se sbagli.
Gli agenti stesi lasciano l'arma. L'arresto ti svuota le tasche, a meno di un buon avvocato.
Nell'editor, un luogo che inizia per `armeria` diventa un banco: lascia nove metri liberi.

**Parcheggi**: li mette il gioco lungo i marciapiedi liberi, lontano da incroci e lampioni. Meno della metà sono occupati, sempre dalle stesse auto. Se ne rubi una, il posto resta vuoto per tre minuti.

**Semafori**: li mette il gioco sugli incroci grandi. Il rosso davanti a una pattuglia vale un timbro. Se nessuno guarda, è arredo urbano.

Nell'editor, i luoghi `ospedale` e `caserma` decidono dove ti risvegli. Se mancano, si riparte dalla partenza. Un luogo che inizia per `telefono` diventa una cabina.
Il pannello `T` regola guida, camera e quantità di traffico, gente e polizia. "Copia i valori" li mette negli appunti.

## Struttura

```
content/maps   mappe JSON: terreno, quartieri, lotti, luoghi, veicoli
content/missioni   missioni YAML
src/shared     simulazione pura e deterministica, formato mappa e validatore
src/client     gioco ed editor: Three.js, camere, comandi, audio sintetizzato, pannello
src/server     file statici, /healthz, API dell'editor
scripts        test
docs/adr       decisioni
```

Codici del terreno nella mappa: `#` strada, `=` passeggiata, `~` acqua, `B` edificabile, `p` parco, `o` piazza,
`a` piazzale, `w` pontile, `f` bosco, `x` sbarramento. L'editor scrive questo formato; a mano funziona ancora, per chi ama soffrire.

## Limiti noti

- Due auto incastrate muso contro muso, dopo 7 secondi, si attraversano. Meglio di un ingorgo eterno.
- Gli oggetti dell'arredo si scontrano con i muri, non fra loro.
- Rinominare un luogo usato da una missione la rompe. Il gioco lo dice a schermo, non lo ripara.
- Le auto in acqua o esplose ricompaiono al parcheggio. Miracolo assicurativo.

## Licenza

[AGPL-3.0](LICENSE): puoi usarlo, modificarlo e pubblicarlo. Se fai giocare altri a una versione modificata, anche solo via rete, devi dargli i sorgenti: cambia il link nella schermata iniziale (`src/client/index.html`) perché punti ai tuoi.
