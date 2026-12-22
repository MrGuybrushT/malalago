# 0005 · Missioni in YAML validato

Stato: accettata, 2026-12-22. Implementata nella tappa 4: manuale in `docs/missioni.md`.

**Decisione.** Missioni dichiarative, vocabolario chiuso, validazione con file e riga, ricarica a caldo. Gli script conoscono solo i nomi dei luoghi, mai le coordinate.

**Dove si legge.** Il server consegna i testi, il gioco li interpreta con la mappa davanti. Un file rotto esclude solo sé stesso e l'errore compare a schermo. La build non controlla le missioni vere: un errore di battitura non deve impedire al container di partire. Per quello c'è `npm run verifica`.

**Scartate.** TypeScript (ogni virgola è una build), editor a nodi (un secondo progetto).

**Vincolo.** Niente cicli né espressioni libere nello YAML. Se servono, nasce un'azione in TypeScript.
