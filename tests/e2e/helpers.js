import { expect } from '@playwright/test';

export const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

export const canvas = page => page.locator('#zombie-canvas');
export const action = (page, name) => page.locator(`[data-action="${name}"]`);
export const readState = (page, read, arg) => page.evaluate(read, arg);
export const precondition = (actual, description) => expect(actual, `HARNESS_PRECONDITION_FAILED: ${description}`);
export const pollPrecondition = (read, description) =>
  expect.poll(read, { message: `HARNESS_PRECONDITION_FAILED: ${description}` });

export async function startZombie(page, { siegeIndex = 1, pieces = [], posts = [], deploy = true } = {}) {
  await page.goto('/');
  await page.waitForFunction(() => window.__game && window.__zombieUi, null, { timeout: 10_000 })
    .catch(error => { throw new Error('HARNESS_PRECONDITION_FAILED: the game did not initialize', { cause: error }); });
  const fixture = await page.evaluate(async ({ siegeIndex, pieces, posts, deploy }) => {
    const { encounterAt } = await import('/src/sim/zombie/encounters.js');
    const game = window.__game;
    if (!game.api.selectStage('zombie')) return 'selectStage did not start Zombie Siege';
    const state = game.state;
    // Construction tests here predate worker construction (stage D); the
    // blueprint flow has its own headless tests.
    (await import('/src/sim/zombie/zombie.js')).setInstantConstruction(state);
    const z = state.zombie;
    if (siegeIndex !== 1) {
      const { entries, count, announcement } = encounterAt(siegeIndex, z.encounterSeed);
      state.siegeIndex = siegeIndex;
      Object.assign(z, { survived: siegeIndex - 1, entries, totalZombies: count, announcement });
      // Technology follows the keep level (2026-12-23): complete every keep
      // upgrade this siege allows, as the headless fixtures do.
      const { CONFIG } = await import('/src/config.js');
      const level = CONFIG.zombie.keepLevels.findLastIndex(l => l.siege <= siegeIndex) + 1;
      if (level > 1) (await import('/src/sim/zombie/blueprints.js')).applyKeepLevel(state, level);
    }
    for (const [type, x, y] of pieces) {
      const result = game.api.zombie.place(type, x, y);
      if (!result.ok) return `could not place ${type} at ${x},${y}: ${result.reason}`;
    }
    if (deploy) {
      const ids = z.reserve.map(a => a.id), k = z.keep;
      const result = game.api.zombie.deploy(ids, k.x, k.y, k.x, k.y, 1);
      if (!result.ok || result.remaining.length) {
        const remaining = result.remaining ?? ids;
        for (const id of remaining) {
          const ground = game.api.zombie.deploy([id], k.x, k.y + k.h, k.x, k.y + k.h, 0);
          if (!ground.ok) return `could not deploy soldier ${id}: ${ground.reason}`;
        }
      }
    }
    for (const [index, x, y, layer = 0] of posts) {
      const archer = z.archers[index];
      if (!archer) return `missing soldier at roster index ${index}`;
      const result = game.api.zombie.post(archer.id, x, y, layer);
      if (!result.ok) return `could not post soldier ${archer.id} at ${x},${y}: ${result.reason}`;
    }
    return null;
  }, { siegeIndex, pieces, posts, deploy });
  precondition(fixture, 'Zombie Siege fixture setup').toBeNull();
  await pollPrecondition(() => readState(page, () => {
    const { __game: game, __zombieUi: ui } = window;
    return ui.lastState === game.state && ui.lastPhase === 'live' ? game.state.siegeIndex : null;
  }), 'the UI entered the live campaign for the requested siege').toBe(siegeIndex);
  await precondition(canvas(page), 'the Zombie Siege canvas is visible').toBeVisible();
}

// The campaign is continuous (DESIGN_DECISIONS 2026-12-21): a major horde
// arrives on its countdown. Tests call it at once through the api, which is
// what the countdown reaching zero does; there is no Start Siege button.
export async function startSiege(page) {
  const result = await readState(page, () => window.__game.api.zombie.callHordeNow());
  precondition(result?.ok, `the next horde can be called now (${result?.reason ?? ''})`).toBe(true);
  await pollPrecondition(() => hordeActive(page), 'the horde is attacking').toBe(true);
}

export async function pauseSiege(page) {
  const pause = action(page, 'pause');
  await precondition(pause, 'the HUD offers Pause while the campaign runs').toHaveText(/Pause/);
  await pause.click();
  await pollPrecondition(() => readState(page, () => window.__game.api.zombie.pauseState().manual), 'the campaign is paused').toBe(true);
}

export const hordeActive = page => readState(page, () => !!window.__game.state.zombie.horde?.active);

export const phase = page => readState(page, () => window.__game.state.phase);

export async function tilePoint(page, x, y) {
  const point = await canvas(page).evaluate((element, { x, y }) => {
    const { camera } = window.__zombieUi;
    const rect = element.getBoundingClientRect();
    const px = rect.left + ((x + .5) * 20 - camera.x) * camera.zoom * rect.width / element.width;
    const py = rect.top + ((y + .5) * 20 - camera.y) * camera.zoom * rect.height / element.height;
    return { x: px, y: py, onCanvas: document.elementFromPoint(px, py) === element };
  }, { x, y });
  precondition(point.onCanvas, `tile (${x}, ${y}) maps to an unobstructed point on the canvas`).toBe(true);
  return { x: point.x, y: point.y };
}

export async function clickTile(page, x, y, options) {
  const point = await tilePoint(page, x, y);
  await page.mouse.click(point.x, point.y, options);
}

export async function dragTiles(page, start, end, duringDrag) {
  const from = await tilePoint(page, ...start);
  const to = await tilePoint(page, ...end);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await duringDrag?.();
  } finally {
    await page.mouse.up();
  }
}
