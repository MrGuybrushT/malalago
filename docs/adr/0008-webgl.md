# 0008 · WebGLRenderer, non WebGPU

Stato: accettata, 2026-12-22

**Contesto.** Il manuale di Three.js definisce ancora sperimentale `WebGPURenderer`, che non supporta `ShaderMaterial`.

**Decisione.** `WebGLRenderer`. Colori nei vertici, un solo materiale per tutto il dipinto e uno per tutti i contorni, così la città si fonde in blocchi da 16×16 celle.

**Misura.** Circa 90-110 draw call dall'alto, 175 nella vista alle spalle. I fps si misurano sul portatile vero con F3.

**Si riapre se** la CPU soffoca sulle draw call.
