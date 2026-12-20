import { expect, test } from '@playwright/test';
import { canvas, clickTile, pauseSiege, readState, startSiege, startZombie } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

async function seededSettlement(page) {
  await startZombie(page);
  await page.evaluate(() => {
    const game = window.__game;
    game.api.selectStage('zombie', { settlementSeed: 20261220 });
    const z = game.state.zombie, k = z.keep;
    game.api.zombie.deploy(z.reserve.map(s => s.id), k.x, k.y, k.x, k.y, 1);
    window.__zombieUi.update(0);
    window.__zombieUi.notify(null);
  });
  await expect.poll(() => readState(page, () => window.__game.state.zombie.structures.filter(s => s.type === 'farm').length)).toBe(16);
}

test('capture starting settlement, rubble and near salvage site with the sidebar expanded and collapsed', async ({ page }, testInfo) => {
  await seededSettlement(page);
  const site = await readState(page, () => {
    const ui = window.__zombieUi, z = window.__game.state.zombie;
    const site = z.sites.find(s => s.discovered);
    ui.camera.zoom = 1.2;
    ui.centerOn({ x: (z.keep.x + site.x) / 2, y: (z.keep.y + site.y) / 2 });
    ui.setSideTab('economy');
    return site;
  });
  expect(site, 'HARNESS_PRECONDITION_FAILED: near site exists and starts discovered').toBeTruthy();
  await expect(canvas(page)).toHaveAttribute('data-fog-enabled', 'true');
  await page.screenshot({ path: testInfo.outputPath('wasteland-settlement-near-site-1366x768.png') });
  await page.locator('[data-action="sideTab"][data-value="economy"]').click();
  await expect(page.locator('[data-action="sideTab"][data-value="economy"]')).toHaveAttribute('aria-expanded', 'false');
  await page.screenshot({ path: testInfo.outputPath('wasteland-settlement-collapsed-1366x768.png') });
});

test('capture a designated rectangle with real work progress during the siege', async ({ page }, testInfo) => {
  await startZombie(page);
  const fixture = await page.evaluate(() => {
    const api = window.__game.api.zombie;
    api.debugEnter();
    for (let y = 36; y <= 38; y++) for (let x = 27; x <= 30; x++) if (!api.rubbleInfo(x, y).rubble) api.toggleRubble(x, y);
    api.setClearCrew(2);
    const result = api.designateClearance({ mode: 'rect', from: { x: 27, y: 36 }, to: { x: 30, y: 38 } });
    const ui = window.__zombieUi; ui.update(0); ui.setSideTab('economy');
    return result;
  });
  expect(fixture.ok).toBe(true);
  expect(fixture.tiles).toHaveLength(12);
  await startSiege(page);
  await pauseSiege(page);
  const progress = await page.evaluate(() => {
    const game = window.__game;
    for (let i = 0; i < 900; i++) {
      game.api.zombie.step(1 / 30);
      if (Object.values(game.state.zombie.clearance).some(progress => progress >= .35 && progress < .9)) break;
    }
    const ui = window.__zombieUi; ui.camera.zoom = 2.1; ui.centerOn({ x: 29, y: 34 }); ui.setSideTab('economy'); ui.refresh();
    return Object.values(game.state.zombie.clearance);
  });
  expect(progress.some(p => p > 0 && p < 1), 'HARNESS_PRECONDITION_FAILED: workers made partial clearance progress').toBe(true);
  await page.screenshot({ path: testInfo.outputPath('wasteland-clearance-progress-siege-1366x768.png') });
});

test('capture visible, explored and unexplored fog with zombies approaching from outside vision', async ({ page }, testInfo) => {
  await startZombie(page, { posts: [[0, 16, 31, 0]] });
  const returned = await page.evaluate(() => {
    const game = window.__game;
    // Back beside the keep: the scouted strip stays explored but is no longer visible.
    return game.api.zombie.post(game.state.zombie.archers[0].id, 28, 33, 0);
  });
  expect(returned.ok).toBe(true);
  await startSiege(page);
  await pauseSiege(page);
  const fixture = await page.evaluate(async () => {
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { visibility, visibleZombies } = await import('/src/sim/zombie/fog.js');
    const state = window.__game.state;
    for (const x of [16, 17, 18, 19, 21]) {
      const zombie = spawnZombie(state, { x, y: 31 });
      Object.assign(zombie, { x: x + .5, y: 31.5, speed: 0 });
    }
    const ui = window.__zombieUi; ui.camera.zoom = 1.3; ui.centerOn({ x: 24, y: 31 }); ui.refresh();
    return { states: [...new Set([visibility(state, 3, 15), visibility(state, 12, 31), visibility(state, 31, 31)])], visible: visibleZombies(state).length, total: state.zombie.zombies.length };
  });
  expect(fixture.states.sort()).toEqual([0, 1, 2]);
  expect(fixture.visible).toBeGreaterThan(0);
  expect(fixture.visible).toBeLessThan(fixture.total);
  await page.screenshot({ path: testInfo.outputPath('wasteland-fog-approach-1366x768.png') });
});

test('capture the complete 4x4 farm and worker inspector', async ({ page }, testInfo) => {
  await seededSettlement(page);
  const farm = await readState(page, () => {
    const ui = window.__zombieUi;
    const farm = window.__game.state.zombie.structures.find(s => s.type === 'farm');
    ui.camera.zoom = 2.5; ui.centerOn({ x: farm.x, y: farm.y, w: 4, h: 4 }); ui.setSideTab('economy');
    return farm;
  });
  await clickTile(page, farm.x, farm.y);
  await expect(page.locator('#zombie-info')).toContainText('Farm');
  await page.screenshot({ path: testInfo.outputPath('wasteland-farm-4x4-1366x768.png') });
});
