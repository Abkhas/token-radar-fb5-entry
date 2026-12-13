# Token Radar

A pre-token radar built for the token-radar-01 bounty. `main.ts` reads the snapshot, fits a value model on live-token protocols, and writes a 200-row board, the dashboard's data, and the dossier.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Abkhas/token-radar-fb5-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Abkhas/token-radar-fb5-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

## Run

Node 22.18 or later.

```sh
node main.ts --input <snapshot.json>
```

Output goes to `out/` (or `$MAKEFUN_OUTPUT_DIR`): `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json`.

Built for [make.fun](https://make.fun).
