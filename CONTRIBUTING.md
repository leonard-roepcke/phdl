# Contributing

Bug reports, ideas and pull requests are welcome. For anything larger than a small fix, open an issue first so we can agree on the direction.

## Setup

You need Rust with the `wasm32-unknown-unknown` target, and Node 22 or newer.

```bash
rustup target add wasm32-unknown-unknown
bash scripts/build-wasm.sh
cd web && npm install && npm run dev
```

## Tests

```bash
cargo test                       # engine
cd web && npm test               # app logic, and every puzzle on the real engine
npx playwright install           # once
npm run build && npm run e2e     # the app in Chromium, Firefox, WebKit and two phone sizes
```

Every pull request runs all of them. A bug fix needs a test that fails without the fix.

## Where things are

| Folder | What |
|---|---|
| `engine/` | Rust: language, translation to HDL and VHDL, simulator |
| `web/src/path/` | the puzzles from NAND to computer |
| `web/src/schematic/`, `web/src/visual/` | drawing and editing the schematic |
| `web/src/app/experience.ts` | what beginners, normal users and pros see |
| `examples/` | example designs |

## Adding a puzzle

Add an entry to `LEVELS` in `web/src/path/levels.ts`: the goal in one sentence, the parts the player gets, the table to match and a reference solution. `npm test` proves it can be solved. Keep text short; the player should find out by trying. Then add its solution to `web/e2e/path.spec.ts`.

## Style

- Small pure functions, early returns, no comments in code.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).
- The interface uses the [Moss & Night](https://github.com/leonard-roepcke/website-style-library) components.
- phdl only allows what Nand2Tetris HDL can express, so every design can be translated.
