import { expect, test } from '@playwright/test';
import { startSiege, startZombie, VIEWPORTS } from '../e2e/helpers.js';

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
