# 0002 · Single player

Stato: accettata, 2026-12-22

**Decisione.** Un giocatore solo, simulazione nel browser. Il server distribuisce file.

**Perché.** Il multiplayer vorrebbe dire sincronizzare traffico, pedoni, polizia e missioni.

**Conseguenze.** Niente WebSocket, niente anti-cheat. La simulazione resta comunque pura, deterministica e separata dal rendering (`src/shared`): serve ai test oggi, e non mura la porta al multiplayer domani.
