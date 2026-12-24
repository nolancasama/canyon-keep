// Evidence for keep garrison defence (SPEC §16.46): defenders at the keep's
// firing positions, their arrows, the KEEP label and the Garrison panel.
// Screenshots only.
import { expect, test } from '@playwright/test';
import { readState } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

test('capture keep firing positions in action and the Garrison panel', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__game && window.__zombieUi, null, { timeout: 10_000 });
  await page.evaluate(async () => {
    const game = window.__game;
    game.api.selectStage('zombie', { settlementSeed: 20261224 });
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const st = game.state, z = st.zombie;
    // Two soldiers out on the field; the other ten are the keep garrison.
    game.api.zombie.deploy(z.reserve.slice(0, 2).map(a => a.id), 36, 33);
    z.fog.explored.fill(1); z.fog.revision++;
    if (z.fog.visible) z.fog.visible.fill(1);
    // Slow zombies standing round the keep, inside bow range of each face.
    for (const [x, y] of [[26, 31], [27, 33], [36, 31], [35, 29], [31, 26], [29, 27], [31, 36], [33, 37]]) {
      spawnZombie(st, { x, y });
      Object.assign(z.zombies.at(-1), { x: x + .5, y: y + .5, layer: 0, speed: 0, hp: 1e6, maxHp: 1e6 });
      delete z.zombies.at(-1).node;
    }
    z.totalZombies = z.spawned;
    const ui = window.__zombieUi; ui.notify(null);
    ui.setSideTab('garrison'); ui.camera.zoom = 2.2; ui.centerOn({ x: 31, y: 31 }); ui.update(0); ui.refresh();
  });
  // Let the defenders fire: capture with arrows in flight.
  await expect.poll(() => readState(page, () => window.__game.state.zombie.reserve.filter(a => (a.shots ?? 0) > 0).length), { timeout: 15_000 }).toBeGreaterThan(2);
  await page.evaluate(() => { const ui = window.__zombieUi; ui.toast = null; ui.centerOn({ x: 31, y: 31 }); });
  // Just after a volley, so arrows are in flight.
  await page.waitForFunction(() => window.__game.state.zombie.reserve.some(a => a.loophole !== undefined && a.cooldown > 0.9), null, { timeout: 5_000 });
  await page.waitForTimeout(40);
  await page.screenshot({ path: testInfo.outputPath('keep-garrison-close-1366x768.png') });
  await page.locator('#zombie-side').screenshot({ path: testInfo.outputPath('keep-garrison-panel.png') });
  await expect(page.locator('#zombie-side [data-keep-garrison]')).toContainText('Active defenders 4 / 4');
});
