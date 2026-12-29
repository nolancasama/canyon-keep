# Canyon Keep

Standalone 2D Canvas castle-engineering / siege-defense prototype.

- **`SPEC.md` is the authoritative design.** Read it before changing behaviour.
  Record new meaningful decisions in `DESIGN_DECISIONS.md`.
- Run: `npm start` (or `start.bat`) → http://localhost:5180. Tests: `npm test`.
- `src/sim/`, `src/data/`, `src/config.js` are pure and headless (no DOM, no
  `Math.random`, no `Date.now`). Rendering/UI read state and call the api only.
- All balance numbers live in `src/config.js`.
- Not related to `../castlerush`; never read or modify it.

## Testing

- `npm test` runs the headless Node suite in `test/`.
- Playwright starts `serve.js` on port 5180, or 5280 in a Git worktree.
  `PREVIEW_PORT` overrides the port. Use the npm scripts to take the machine-wide
  test lock. The browser defaults to hardware Chromium and one worker.
- `npm run e2e` runs the functional tier. `npm run e2e:visual` captures screenshots
  under `test-results/` for review. `npm run e2e:full` runs both tiers.
  `npm run test:kit` checks the testing kit.

| Change | Functional coverage |
| --- | --- |
| Zombie Siege files in `src/ui/` and `src/render/` | `tests/e2e/zombie-ui.spec.js` |
| Survival Campaign (`src/sim/zombie/player.js`, `survival.js`, `clearance.js`, `city*.js`, `src/render/zombie3d/survival-*.js`, `city-*.js`, `src/render/zombie-city-map.js`, `src/ui/zombie-survival-*.js`) | `tests/e2e/zombie-survival.spec.js`; visuals `tests/visual/zombie-survival.spec.js` |
| Shared UI and layout in `src/ui/zombie-interface.js`, `index.html`, or `styles.css` | Whole functional tier |
