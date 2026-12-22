# 0014 · L'editor è una pagina del gioco

Stato: accettata, 2026-12-22

**Contesto.** La città si disegna a mano, gli edifici li genera il seed (ADR 0004). Serve uno strumento che non costringa nessuno a contare caratteri in un JSON.

**Decisione.** `/editor` usa lo stesso generatore e gli stessi modelli del gioco: quello che vedi è quello in cui ti schianti. Lo stato è il file della mappa, senza formati intermedi.

- **Ridisegno a blocchi.** La città è divisa in blocchi da 16×16 celle e si rifanno solo quelli cambiati. Il caso è per cella: un albero nuovo non rimescola il quartiere accanto.
- **Bozza nel browser.** Ogni modifica finisce in localStorage. "Gioca da qui" apre la bozza senza salvarla, e un riavvio non perde niente.
- **Il validatore blocca il salvataggio, non il disegno.** Si può passare da uno stato rotto, non scriverlo su disco. Il server rivalida per conto suo.
- **Scritture prudenti.** File temporaneo e rename, ultime dieci versioni in `content/maps/.backup/`, rifiuto (409) se il file è cambiato sotto il naso. Un'entità per riga, così i diff si leggono.
- **Nessun login.** Risponde solo su host locale, pretende un header che un form di un altro sito non può mandare e su una VPS resta spento.

**Conseguenze.** Un solo utente alla volta: due schede sulla stessa mappa condividono la bozza e la seconda a salvare prende un 409. Edifici disegnati liberamente, strade curve e dislivelli restano fuori.
