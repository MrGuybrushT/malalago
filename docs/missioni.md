# Scrivere una missione

Un file `content/missioni/nome-della-missione.yaml`. Salvi, e il gioco aperto su localhost la ricarica entro due secondi. Niente build.
Se sbagli, il gioco mostra file e riga dell'errore e continua con le altre. `npm run verifica` controlla tutto da terminale.

Per provarne una senza rifare la gavetta: `/?missione=nome-della-missione`, e `&tappa=3` per partire dalla terza. In questa modalità non si salva niente.

## Esempio completo

```yaml
titolo: Pane e semafori
mappa: malalago                # le missioni di quartiere-prova valgono anche qui
da: telefono_ville              # un luogo della mappa; se inizia per "telefono" c'è una cabina
richiede: quattordici-vecchiette  # facoltativo, anche una lista
premio: 1500

parla:                          # al telefono
  - Fornaio: I semafori rallentano le consegne. Capisci a me.

tappe:
  - prendi: carretta
    metti: { nome: carretta, veicolo: furgone, dove: piazzale_depositi, colore: "#f0b429" }
  - distruggi: 6 semafori
    tempo: "2:30"
    polizia: distratta
  - consegna: carretta
    a: molo_vecchio
    testo: Riporta il furgone al molo, possibilmente intero
    timbri: 2

riuscita:
  - Fornaio: Il pane è ancora caldo. Il furgone pure.
fallita:                        # una a caso
  - Fornaio: Tornerò ai cavalli.
```

## Verbi, uno per tappa

| Verbo | Esempio | Finisce quando |
|---|---|---|
| `vai` | `vai: belvedere` | arrivi, a piedi o in auto. Con `con: nome` solo su quell'auto |
| `prendi` | `prendi: carretta` | sei al volante |
| `consegna` | `consegna: carretta` e `a: molo_vecchio` | sei fermo lì con quell'auto |
| `raccogli` | `raccogli: [belvedere, molo_merci]` | hai preso tutte le casse, in qualsiasi ordine. Vale `con` |
| `investi` | `investi: 14 vecchiette` | anche `passanti` (tutti i civili) e `agenti`. Ognuno conta una volta |
| `elimina` | `elimina: 3 agenti` | come `investi`, ma vale qualsiasi mezzo |
| `distruggi` | `distruggi: carretta` | l'auto è esplosa o nel lago |
| `distruggi` | `distruggi: 6 semafori` | anche `lampioni`, `panchine`, `idranti`, `telefoni`, `lapidi`, `arredi` |
| `semina` | `semina:` | zero timbri |
| `resisti` | `resisti: 45` | passano i secondi e sei ancora in giro. Con `timbri`, se li semini tornano |
| `vernicia` | `vernicia:` | sei passato da Lete. Paga il committente |
| `guadagna` | `guadagna: 2000` | hai incassato quella cifra dai reati |
| `aspetta` | `aspetta: 10` | passano i secondi |
| `stacca` | `stacca: [cugino, notaio]` | sono tutti a più di 90 metri, o distrutti. Vale `con` |
| `scegli` | vedi sotto | sei fermo in uno dei posti. Solo come ultima tappa. Vale `con` |

## Aggiunte, facoltative

| Campo | Effetto |
|---|---|
| `testo` | cosa si legge nel riquadro. Se manca, ne mette uno il gioco |
| `parla` | battute a inizio tappa, `- Nome: testo`. Senza nome è il narratore |
| `tempo` | secondi, o `"2:30"` fra virgolette. Parte quando hanno finito di parlare |
| `timbri` | da 1 a 5: a inizio tappa la polizia ti cerca almeno così |
| `polizia` | `attenta` (normale), `distratta` (i reati pesano un decimo), `assente` (non pesano) |
| `arma` | `zanzara`, `macinino`, `nonno` o `grappa`: una confezione in mano a inizio tappa |
| `integra` | percentuale. Se l'auto della tappa scende sotto, missione saltata |
| `metti` | un'auto, o una lista. `guida: true` e gira nel traffico, scappando se la insegui |

Un'auto di `metti` può avere ordini, con `velocita` in km/h:

- `verso: cimitero` ci va, piano, senza badare ai semafori. Poi aspetta.
- `segue: carro` si mette in coda a un'altra auto della missione. Se quell'auto la guidi tu, la insegue.

```yaml
metti:
  - { nome: carro, veicolo: carro, dove: viale_requie, colore: "#2b2733", verso: cimitero, velocita: 18 }
  - { nome: cugino, veicolo: berlina, dove: viale_requie, segue: carro, velocita: 80 }
```

Un bivio:

```yaml
- scegli:
    - { nome: onesto, a: caserma, testo: "Costituisciti", premio: 0 }
    - nome: furbo
      a: confine
      testo: "Scappa"
      premio: 5000
      riuscita:
        - Doganiere: Buon viaggio. Non l'ho vista.
  con: carro
```

Veicoli: `utilitaria`, `sportiva`, `furgone`, `berlina`, `carro` (funebre, con bara sul tetto).

Una missione fallisce se ti arrestano, se finisci in ospedale, se scade il tempo o se perdi un'auto che serve ancora. Il telefono squilla di nuovo e si ricomincia.
Con `ripetibile: true` squilla anche dopo averla finita.

I due punti dentro una battuta vogliono le virgolette: `- Fornaio: "Regola uno: niente domande"`.

## La storia

`content/storie/malalago.yaml` lega le missioni di una mappa. Una storia per mappa; senza, si gioca lo stesso.

| Campo | Effetto |
|---|---|
| `titolo`, `capitolo` | il cartello d'inizio partita |
| `debito` | quanto devi all'inizio |
| `apertura` | battute della prima partita |
| `rate` | dopo ogni `missione`: il nuovo `debito` e chi `parla` |
| `finali` | per ogni `scelta` di una `missione`: `debito`, `cartolina` e `firma` |

Il debito non si salva: si ricava dalle missioni fatte. Se cambi una cifra, vale anche per le partite in corso.
