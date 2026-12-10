# Token Launch Radar — entry 3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/koejanvok-oss/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/koejanvok-oss/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's token-radar-01 bounty. `main.ts` (Node 22, standard
library only) reads the sealed snapshot at `/input/snapshot.json`, fits a comps model on
the snapshot's 128 tokened protocols, ranks 248 pre-token protocols by implied value
(all 40 watchlist protocols plus 208 earlier ones), and writes `board.json`, `data.js`,
the dashboard, the screenshots and `dossier.json` to `/output`.

## Model

Implied value is fitted at runtime from the snapshot's own figures — nothing is hardcoded
per protocol. The model is an ensemble of eight Huber-ridge regressions of log(market cap)
on log(TVL + K), 7d growth, age, chains and shrunk category-family offsets, selected by
inner cross-validation on the tokened comps; each row's value is the ensemble median, with
a 10–90% band from the comps' residual quantiles. The program validates itself on every
run: held-out median log error 1.11 and walk-forward 1.03 on the comps (R² 0.29), stated
on the dashboard.

## Run

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

The dashboard is a static page (no network): sortable, filterable by family and chain,
with a log-log scatter, a per-protocol detail drawer, and a seven-step farm plan per row
stating cost and duration for every step.
