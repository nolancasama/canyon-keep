import { expect, test } from '@playwright/test';
import { readState, startZombie } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

// SPEC §16.31–16.32: the running preparation HUD, civilians at work with one
// selected, and every salvage-building variant revealed for art review.
test('capture active preparation, a selected civilian and the salvage building variants', async ({ page }, testInfo) => {
  await startZombie(page);
  const sites = await page.evaluate(() => {
    const game = window.__game;
    game.api.selectStage('zombie', { settlementSeed: 1 });
    const z = game.state.zombie, k = z.keep;
    game.api.zombie.deploy(z.reserve.map(s => s.id), k.x, k.y, k.x + 2, k.y + 3, 0);
    window.__zombieUi.update(0);
    return z.sites.map(s => ({ id: s.id, variant: s.variant, x: s.x, y: s.y, building: s.building ?? null }));
  });
  // Let preparation run for a few seconds of real time: civilians walk out.
  await page.waitForTimeout(4000);
  const running = await readState(page, () => window.__game.api.zombie.pauseState());
  expect(running.paused, 'HARNESS_PRECONDITION_FAILED: preparation runs with nothing selected').toBe(false);
  expect(running.remaining).toBeLessThan(120);
  await page.screenshot({ path: testInfo.outputPath('prep-running-1366x768.png') });

  // Select a civilian: the panel opens. Preparation no longer auto-pauses
  // (SPEC §16.33), so the manual pause holds the figure still for the capture.
  const picked = await page.evaluate(() => {
    const ui = window.__zombieUi, c = window.__game.state.zombie.civilians.find(p => p.alive !== false && !p.sheltered && Number.isFinite(p.x));
    if (!c) return null;
    window.__game.api.zombie.pause();
    ui.camera.zoom = 2.2; ui.centerOn({ x: c.x, y: c.y });
    ui.selectedCivilianId = c.id; ui.setSideTab('economy'); ui.refresh();
    return c.id;
  });
  expect(picked, 'HARNESS_PRECONDITION_FAILED: a civilian is out in the open').not.toBeNull();
  await expect.poll(() => readState(page, () => window.__game.api.zombie.pauseState().reasons)).toEqual(['manual']);
  await page.screenshot({ path: testInfo.outputPath('prep-civilian-selected-1366x768.png') });

  // Reveal the map and frame each building variant.
  await page.evaluate(() => {
    const ui = window.__zombieUi, z = window.__game.state.zombie;
    ui.selectedCivilianId = null; ui.setSideTab('build');
    z.fog.explored.fill(1); for (const s of z.sites) s.discovered = true; z.fog.revision++; z.fog.signature = null;
    window.__game.api.zombie.prepTick(0.5);
    ui.refresh();
  });
  for (const site of sites.filter(s => s.building != null)) {
    await page.evaluate(s => { const ui = window.__zombieUi; ui.camera.zoom = 2.6; ui.centerOn({ x: s.x + 1.5, y: s.y + 1.5 }); ui.refresh(); }, site);
    await page.waitForTimeout(150);
    await page.screenshot({ path: testInfo.outputPath(`building-${site.variant}-${site.id}-1366x768.png`) });
  }
});
