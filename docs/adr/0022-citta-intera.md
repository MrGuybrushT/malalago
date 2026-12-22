# 0022 · La città intera

Stato: accettata, 2026-12-22

**Decisione.** `content/maps/malalago.json`, 128×112 celle, è la mappa predefinita. Cinque zone più il cimitero su un'isola: Ville Alte, Centro, Lungolago, Depositi, Dogana. La Roggia taglia la città in due e si passa solo dai ponti. `quartiere-prova` resta e si gioca con `/?mappa=quartiere-prova`.

**Missioni ospiti.** Una missione dichiara la sua mappa. Una mappa può elencare in `missions` altre mappe di cui accetta le missioni, se i luoghi citati esistono. Così le tre missioni già scritte valgono in tutta la città e i loro file non si toccano.

**Insegne.** Un lotto col tetto piano può avere `sign`: il nome va sul tetto e sulla facciata. Un carattere a punti di 3×5 basta: maiuscole senza accenti, numeri, & e apostrofo.

**Zone.** Tre stili nuovi: `lungolago`, `dogana`, `cimitero`. Il nome del quartiere compare quando ci entri. Vince l'ultimo quartiere dell'elenco.

**Mappa consultabile.** Tab, disegnata dal file della città. Il gioco si ferma mentre la guardi: è single player, nessuno si offende.

**Conseguenza.** I salvataggi sono per mappa: in Malalago si riparte da zero. La partita del quartiere di prova resta dov'era.
