# Wind Sudoku

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)

A **single-file** sudoku game for the browser. Double-click the HTML and play — no server, no network, no external assets: the styles, icons and scripts are all inlined.

Difficulty is driven by the highest solving technique a puzzle actually requires, not by how many givens it has. Candidates and immediately-placeable cells are maintained automatically, hints come in a free tier and a paid tier, and progress is stored locally.

<p align="center">
  <img src="docs/images/screenshot-light.png" width="280" alt="Light theme, 390×844">
  <img src="docs/images/screenshot-dark.png" width="280" alt="Dark theme, 390×844">
</p>

> The UI and documentation are in Chinese. This file is a short orientation for English readers.

## Features

- **Technique-graded difficulty** — every puzzle is verified to have a unique solution and to be solvable by pure logic, with its level (L1–L4) matching the selected difficulty.
- **No candidate bookkeeping** — candidates are derived and cleaned automatically; cells that a basic technique can fill right now are ringed in four colors, and one click places the digit.
- **Two-tier hints** — basic techniques are free and unlimited; advanced techniques (X-Wing, XY-Wing, triples, unique rectangle, swordfish) cost a 1:00 time penalty and only mark the cell plus the reasoning — you still place the digit yourself.
- **One file, zero dependencies** — the build output is a single HTML file that works offline and from any static host.
- **Mobile first** — no scrollbars from 320×568 up to 1920×1080; landscape switches to board-left / keypad-right.
- **Tested** — 84 in-page assertions, engine consistency checks, a stress suite with per-technique auditing, and a real-pointer end-to-end run across 8 viewports.

## Quick start

```bash
npm run build     # writes dist/; no npm install needed, there are no dependencies
```

Open `dist/Wind数独v1.0.html` (the filename is Chinese: `Wind Sudoku v1.0`) in any modern browser. `dist/test-runner.html` opens the in-page test report.

## Development

Requires Node 22+ (built-in `fetch`, `WebSocket` and `node --test` are used).

| Command | Purpose |
|---------|---------|
| `npm run build` | Assemble `dist/`; the version comes from `package.json` |
| `npm test` | Build + engine validation + smoke tests |
| `npm run stress -- 40 15` | Randomised generation, full-hint playthroughs, technique auditing |
| `npm run bench -- 30` | Generation benchmark per difficulty |
| `npm run e2e` | Real-pointer regression in headless Edge/Chrome |
| `npm run serve` | Local preview on <http://localhost:4173> |

## Layout

```text
src/        shell.html (markup + CSS), engine.mjs (pure logic), ui.js (UI + autotests)
scripts/    build.mjs, e2e.mjs, serve.mjs
tests/      smoke / validate / stress / bench / pointer + CDP helpers
dist/       committed build output (single-file game)
docs/       gameplay and implementation notes, plus the generator spec (Chinese)
generator/  standalone Python puzzle generator
research/   generator experiments and reports
```

## Documentation

- [Gameplay and systems](docs/GAMEPLAY.md) (Chinese)
- [Implementation notes](docs/IMPLEMENTATION.md) (Chinese)
- [Puzzle generator spec](docs/数独难度可控出题器：技术规范与实现指南.md) (Chinese)

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Please run `npm test` before opening a PR.

## License

[MIT](LICENSE) © 2026 Morrowind