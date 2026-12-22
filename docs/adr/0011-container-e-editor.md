# 0011 · Un container, in sola lettura

Stato: accettata, 2026-12-22

**Decisione.** Immagine distroless, utente non-root, filesystem in sola lettura, nessuna capability. `content/` montata in sola lettura: si modifica un JSON e si ricarica la pagina.

**Editor.** Spento di default, attivo solo con `EDITOR=1` su localhost; in quel caso, e solo in quello, `content/` diventa scrivibile. Dettagli in ADR 0014.
