// Direct civilian control (SPEC §16.45) through the real mouse: select by
// click, order by the next click, Shift adds, the keep opens a menu, the
// right button cancels without the browser's context menu.
import { expect, test } from '@playwright/test';
import { startZombie, readState, tilePoint, precondition } from './helpers.js';

test('civilians: click selects, the next click orders, Shift groups, the keep offers a menu', async ({ page }) => {
  await startZombie(page);
  // Pause, give civilians bodies and stand three apart south of the keep.
  const setup = await readState(page, () => {
    const game = window.__game, api = game.api.zombie, z = game.state.zombie, ui = window.__zombieUi;
    api.step(z.dt ?? 1 / 60); api.pause();
    const k = z.keep, people = z.civilians.filter(c => c.alive !== false && c.work && !c.sheltered).slice(0, 3);
    const spots = [[k.x - 3, k.y + k.h + 5], [k.x + 1, k.y + k.h + 5], [k.x + 5, k.y + k.h + 5]];
    people.forEach((c, i) => { Object.assign(c, { x: spots[i][0] + .5, y: spots[i][1] + .5, layer: 0, node: spots[i][1] * 64 + spots[i][0] }); c.work.path = null; c.work.state = 'idle'; });
    ui.camera.zoom = 1.6; ui.centerOn({ x: k.x + 1, y: k.y + k.h + 4 }); ui.update(0); ui.refresh();
    return { ids: people.map(c => c.id), spots, keep: { x: k.x, y: k.y } };
  });
  precondition(setup.ids.length, 'three civilians stand on the map').toBe(3);
  const [a, b] = setup.ids, [sa, sb] = setup.spots;
  const at = async (x, y) => { const p = await tilePoint(page, x, y); return { x: p.x, y: p.y - 4 }; };
  let p = await at(...sa); await page.mouse.click(p.x, p.y);
  await expect.poll(() => readState(page, () => window.__zombieUi.selectedCivilianId)).toBe(a);
  await expect(page.locator('#zombie-info')).toContainText('Civilian #');
  const goal = [sa[0] + 1, sa[1] + 4];
  p = await tilePoint(page, ...goal); await page.mouse.move(p.x, p.y);
  await expect(page.locator('#zombie-pending')).toContainText('Move here');
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => readState(page, id => window.__game.state.zombie.civilians.find(c => c.id === id).order?.kind, a)).toBe('move');
  p = await at(...sb); await page.keyboard.down('Shift'); await page.mouse.click(p.x, p.y); await page.keyboard.up('Shift');
  await expect.poll(() => readState(page, () => window.__zombieUi.civilianSelection().length)).toBe(2);
  await expect(page.locator('#zombie-info')).toContainText('2 civilians');
  // A carrier clicking the keep gets a choice.
  await readState(page, id => { window.__game.state.zombie.civilians.find(c => c.id === id).work.load = 2; window.__zombieUi.civilianActionCheck = null; }, b);
  p = await tilePoint(page, setup.keep.x + 1, setup.keep.y + 1); await page.mouse.click(p.x, p.y);
  const menu = page.locator('#zombie-civilian-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Take shelter');
  await expect(menu).toContainText('Deliver salvage');
  // Right button: closes the menu, keeps the selection, no browser menu.
  let browserMenu = false;
  await page.exposeFunction('__ctx', () => { browserMenu = true; });
  await page.evaluate(() => window.addEventListener('contextmenu', e => { if (!e.defaultPrevented) window.__ctx(); }));
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await expect(menu).toBeHidden();
  expect(await readState(page, () => window.__zombieUi.civilianSelection().length)).toBe(2);
  await page.mouse.click(p.x, p.y);
  await menu.getByRole('button', { name: /Take shelter/ }).click();
  await expect(menu).toBeHidden();
  await expect.poll(() => readState(page, ids => ids.map(id => window.__game.state.zombie.civilians.find(c => c.id === id).order?.kind), [a, b])).toEqual(['shelter', 'shelter']);
  await page.keyboard.press('Escape');
  await expect.poll(() => readState(page, () => window.__zombieUi.civilianSelection().length)).toBe(0);
  expect(browserMenu, 'the browser context menu never opens on the map').toBe(false);
});
