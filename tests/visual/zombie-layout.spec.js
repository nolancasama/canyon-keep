import { expect, test } from '@playwright/test';
import { clickTile, pauseSiege, startSiege, startZombie, VIEWPORTS } from '../e2e/helpers.js';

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
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:1"]`).click();
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:2"]`).click();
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
