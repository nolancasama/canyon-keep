// Evidence for direct civilian control (SPEC §16.45): selection rings and
// route, the hover action glyph, and the keep action menu. Screenshots only.
import { expect, test } from '@playwright/test';
import { startZombie, readState, tilePoint } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

test('capture civilian selection, hover feedback and the keep menu', async ({ page }, testInfo) => {
  await startZombie(page);
  const setup = await readState(page, () => {
    const game = window.__game, api = game.api.zombie, z = game.state.zombie, ui = window.__zombieUi;
    api.step(1 / 60); api.pause();
    const k = z.keep, people = z.civilians.filter(c => c.alive !== false && c.work && !c.sheltered).slice(0, 3);
    const spots = [[k.x - 3, k.y + k.h + 5], [k.x + 1, k.y + k.h + 5], [k.x + 5, k.y + k.h + 5]];
    people.forEach((c, i) => { Object.assign(c, { x: spots[i][0] + .5, y: spots[i][1] + .5, layer: 0, node: spots[i][1] * 64 + spots[i][0] }); c.work.path = null; c.work.state = 'idle'; });
    ui.selectCivilian(people[0].id); ui.selectCivilian(people[1].id, true); ui.selectCivilian(people[2].id, true);
    api.orderCivilian(people[0].id, { kind: 'move', x: k.x - 3, y: k.y + k.h + 9, layer: 0 });
    people[0].work.path = null; api.step(1 / 60);
    ui.camera.zoom = 1.8; ui.centerOn({ x: k.x + 1, y: k.y + k.h + 4 }); ui.setSideTab('economy'); ui.update(0); ui.refresh();
    return { k: { x: k.x, y: k.y, h: k.h } };
  });
  let p = await tilePoint(page, setup.k.x + 2, setup.k.y + setup.k.h + 8);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(150);
  await page.screenshot({ path: testInfo.outputPath('civilian-selection-hover-1366x768.png') });
  p = await tilePoint(page, setup.k.x + 1, setup.k.y + 1);
  await readState(page, () => { const z = window.__game.state.zombie; const id = window.__zombieUi.selectedCivilianId; z.civilians.find(c => c.id === id).work.load = 3; window.__zombieUi.civilianActionCheck = null; });
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#zombie-civilian-menu')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('civilian-keep-menu-1366x768.png') });
});
