# 0009 · Fisica arcade nostra, non Rapier

Stato: accettata, 2026-12-22

**Decisione.** Modello di grip e derapata derivato da un nostro gioco di corse precedente, più collisioni 2D: rettangoli orientati (SAT) contro muri, alberi, arredo e altri veicoli, con impulso e rotazione. Passo fisso a 60 Hz.

**Perché.** Il modello esisteva già e un tick costa pochi microsecondi. Un motore generico andrebbe convinto a comportarsi male nel modo giusto.

**Tappa 3.** Con una quarantina di veicoli attivi il modello regge. Si riapre se i tamponamenti multipli tremano o si incastrano.
