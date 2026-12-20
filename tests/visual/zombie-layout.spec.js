import { expect, test } from '@playwright/test';
import { clickTile, pauseSiege, startSiege, startZombie, tilePoint, VIEWPORTS } from '../e2e/helpers.js';

for (const viewport of VIEWPORTS) {
  const size = `${viewport.width}x${viewport.height}`;

  test(`capture Zombie Siege prep and battle at ${size}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await startZombie(page);

    const phaseActions = page.locator('#zombie-phase-actions');
    await expect(phaseActions.getByRole('button', { name: /^Start Siege/ }),
      'HARNESS_PRECONDITION_FAILED: preparation controls are visible').toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`zombie-prep-${size}.png`) });

    await startSiege(page);
    await expect(phaseActions.getByRole('button', { name: /^Pause/ }),
      'HARNESS_PRECONDITION_FAILED: battle controls are visible').toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`zombie-battle-${size}.png`) });
  });
}

test('capture sidebar tabs in preparation and Garrison in battle', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await startZombie(page, { pieces: [['farm', 27, 35], ['house', 35, 31], ['granary', 35, 35]] });
  const farm = await page.evaluate(() => window.__game.state.zombie.structures.find(s => s.type === 'farm').building);
  await page.locator('[data-action="sideTab"][data-value="economy"]').click();
  // A farm's inspector holds its worker override; hold it at 1 for the capture.
  await clickTile(page, 27, 35);
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:1"]`).click();
  await page.screenshot({ path: testInfo.outputPath('zombie-prep-farm-inspector-1366x768.png') });
  await page.keyboard.press('Escape');
  await page.locator('[data-action="sideTab"][data-value="build"]').click();
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await clickTile(page, 27, 32);
  for (const view of ['build', 'economy', 'garrison']) {
    const tab = page.locator(`[data-action="sideTab"][data-value="${view}"]`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: testInfo.outputPath(`zombie-prep-${view}-1366x768.png`) });
  }
  await startSiege(page);
  await pauseSiege(page);
  await expect(page.locator('[data-action="sideTab"][data-value="garrison"]'),
    'HARNESS_PRECONDITION_FAILED: battle Garrison tab is active').toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: testInfo.outputPath('zombie-battle-garrison-1366x768.png') });
});

test('capture trench fill stages and Repair All categories', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const xs = [24, 25, 26, 27, 28, 29];
  await startZombie(page, { siegeIndex: 6, pieces: [...xs.map(x => ['ditch', x, 26]), ['wall', 24, 22], ['wall', 25, 22], ['wall', 26, 22], ['wall', 27, 22]] });
  // Bodies at 0, 25, 50, 75, 100 and 140% of a trench's capacity; one wall
  // damaged, one in ruins and a connector scuttled, as a siege leaves them.
  await page.evaluate(xs => {
    const g = window.__game, z = g.state.zombie;
    xs.forEach((x, i) => { z.corpses[26 * 64 + x] = [0, 2.5, 5, 7.5, 10, 14][i]; });
    g.api.zombie.place('connector', 27, 22);
    const at = (x, y) => z.structures.find(s => s.x === x && s.y === y);
    at(24, 22).hp /= 2; Object.assign(at(25, 22), { hp: 0, destroyed: true });
    Object.assign(at(27, 22), { hp: 0, destroyed: true, rubble: true });
    z.rampRevision++; z.structureRevision++;
    const ui = window.__zombieUi; ui.camera.zoom = 4; ui.camera.x = 27 * 20 - 1280 / 8; ui.camera.y = 24.5 * 20 - 800 / 8; ui.clamp();
  }, xs);
  const repairAll = page.locator('#zombie-management [data-action="repairAll"]');
  await expect(repairAll).toContainText('3 structures');
  await page.locator('#zombie-management summary').click();
  await page.screenshot({ path: testInfo.outputPath('trench-stages-repair-categories.png') });
  const a = await tilePoint(page, 24, 26), b = await tilePoint(page, 29, 26), half = (b.x - a.x) / 10;
  await page.screenshot({ path: testInfo.outputPath('trench-stages-close.png'), clip: { x: a.x - half * 2, y: a.y - half * 4, width: b.x - a.x + half * 4, height: half * 6 } });
});

test('capture a keep walkway with soldiers above and zombies beneath', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const row = [24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38].map(x => ['walkway', x, 28]);
  // Joined to the keep roof by a short spur (31,29), so the roof stair is its access.
  await startZombie(page, { siegeIndex: 3, pieces: [['walkway', 31, 29], ...row, ['wall', 23, 28], ['ditch', 27, 26], ['ditch', 28, 26]],
    posts: [[0, 26, 28, 1], [1, 29, 28, 1], [2, 34, 28, 1], [3, 37, 28, 1]] });
  await startSiege(page);
  await pauseSiege(page);
  const fixture = await page.evaluate(async () => {
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const state = window.__game.state, z = state.zombie;
    for (const [x, y] of [[25, 28], [26, 28], [26, 27], [29, 28], [30, 28], [33, 27], [34, 28], [34, 29], [36, 28], [28, 25], [35, 25]]) {
      const unit = spawnZombie(state, { x, y });
      Object.assign(unit, { x: x + .5, y: y + .5, speed: 0 });
      delete unit.node;
    }
    z.structures.find(s => s.type === 'walkway' && s.x === 33 && s.y === 28).hp = 0;
    const { destroyPiece } = await import('/src/sim/zombie/combat.js');
    destroyPiece(state, z.structures.find(s => s.type === 'walkway' && s.x === 33 && s.y === 28));
    const ui = window.__zombieUi; ui.camera.zoom = 2.2; ui.centerOn({ x: 31, y: 28 });
    return null;
  });
  expect(fixture).toBeNull();
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('walkway-battle-1366x768.png') });
});
