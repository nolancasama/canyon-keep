// Evidence for the 2026-12-23 plan: buried streets, the reclaimed starting
// settlement, wrecks and street furniture, a keep upgrade under construction
// and locked technology in the Build palette. Screenshots only.
import { expect, test } from '@playwright/test';
import { readState } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

async function urban(page, seed = 20261223) {
  await page.goto('/');
  await page.waitForFunction(() => window.__game && window.__zombieUi, null, { timeout: 10_000 });
  await page.evaluate(seed => {
    const game = window.__game;
    game.api.selectStage('zombie', { settlementSeed: seed });
    const z = game.state.zombie, k = z.keep;
    game.api.zombie.deploy(z.reserve.map(s => s.id), k.x, k.y, k.x, k.y, 1);
    // Reveal the map for the capture only (render state, not simulation).
    z.fog.explored.fill(1); z.fog.revision++;
    if (z.fog.visible) z.fog.visible.fill(1);
    window.__zombieUi.update(0); window.__zombieUi.notify(null);
  }, seed);
  await expect.poll(() => readState(page, () => window.__game.state.zombie.urbanVersion)).toBe(2);
}
const frame = (page, x, y, zoom) => page.evaluate(({ x, y, zoom }) => {
  const ui = window.__zombieUi; ui.camera.zoom = zoom; ui.centerOn({ x, y }); ui.update(0); ui.refresh();
}, { x, y, zoom });

test('capture buried streets, the reclaimed settlement edge and street furniture', async ({ page }, testInfo) => {
  await urban(page);
  await frame(page, 32, 32, 0.62);
  await page.screenshot({ path: testInfo.outputPath('keep-wasteland-overview-1366x768.png') });
  // The settlement edge where a former street enters the reclaimed ground.
  const edge = await readState(page, async () => {
    const { reclaimedDepth } = await import('/src/sim/zombie/urban.js');
    const st = window.__game.state, z = st.zombie;
    for (let t = 0; t < 64 * 64; t++) {
      const x = t % 64, y = Math.floor(t / 64), d = reclaimedDepth(st, x, y);
      if (z.roads[t] >= 2 && d > 0 && d < .2) return { x, y };
    }
    return null;
  });
  expect(edge, 'HARNESS_PRECONDITION_FAILED: a street meets the settlement edge').toBeTruthy();
  await frame(page, edge.x, edge.y, 1.7);
  await page.screenshot({ path: testInfo.outputPath('keep-wasteland-settlement-edge-1366x768.png') });
  // A junction outside the settlement: traffic lights, crossings, wrecks.
  const junction = await readState(page, async () => {
    const { reclaimedDepth } = await import('/src/sim/zombie/urban.js');
    const st = window.__game.state, z = st.zombie;
    let best = null;
    for (let t = 0; t < 64 * 64; t++) {
      const x = t % 64, y = Math.floor(t / 64);
      if (z.roads[t] !== 4 || reclaimedDepth(st, x, y) > 0 || x < 8 || y < 8 || x > 56 || y > 56) continue;
      const d = Math.hypot(x - 32, y - 32);
      if (!best || d > best.d) best = { x, y, d };
    }
    return best;
  });
  await frame(page, junction.x, junction.y, 1.8);
  await page.screenshot({ path: testInfo.outputPath('keep-wasteland-junction-1366x768.png') });
});

test('capture a keep upgrade under construction and the locked Build palette', async ({ page }, testInfo) => {
  await urban(page, 20261220);
  const started = await page.evaluate(() => {
    const game = window.__game, api = game.api.zombie, z = game.state.zombie;
    game.state.siegeIndex = 3; z.survived = 2; game.state.salvage = 2000;
    const r = api.upgradeKeep();
    for (let i = 0; i < 400 && !(z.blueprints.find(b => b.kind === 'keep')?.progress > .35); i++) api.step(1 / 10);
    const ui = window.__zombieUi; ui.action('selectKeep'); ui.update(0); ui.refresh();
    return { ok: r.ok, progress: z.blueprints.find(b => b.kind === 'keep')?.progress ?? null, level: z.keep.level };
  });
  expect(started.ok).toBe(true);
  expect(started.level).toBe(1);
  await frame(page, 31, 31, 2.1);
  await page.evaluate(() => window.__zombieUi.action('selectKeep'));
  await page.screenshot({ path: testInfo.outputPath('keep-upgrade-construction-1366x768.png') });
  await page.evaluate(() => { const ui = window.__zombieUi; ui.setSideTab('build'); ui.refresh(); });
  await page.screenshot({ path: testInfo.outputPath('keep-locked-palette-1366x768.png') });
});
