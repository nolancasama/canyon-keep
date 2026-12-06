import { expect, test } from '@playwright/test';
import { VIEWPORTS, action, canvas, clickTile, dragTiles, pauseSiege, phase, readState, startSiege, startZombie, tilePoint } from './helpers.js';

// Real mouse, keyboard and touch input against the redesigned Zombie Siege UI
// (DESIGN_DECISIONS 2026-12-06, UI/UX redesign). State is read only to check
// what the input did.
const ui = (page, read, arg) => readState(page, read, arg);
const selected = page => ui(page, () => [...window.__zombieUi.selectedIds].sort((a, b) => a - b));
const camera = page => ui(page, () => { const c = window.__zombieUi.camera; return { x: Math.round(c.x), y: Math.round(c.y), zoom: c.zoom }; });
const banner = page => page.locator('#zombie-pending');
const roster = (page, id) => page.locator(`#zombie-side [data-action="archer"][data-value="${id}"]`);
const archerIds = page => ui(page, () => window.__game.state.zombie.archers.filter(a => a.hp > 0).map(a => a.id));

test('preparation: a rail tool shows its card, a drag builds with a cost chip, a refusal is explained, Start Siege starts', async ({ page }) => {
  await startZombie(page);
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await expect(page.locator('#zombie-info')).toContainText(/Wall[\s\S]*10 G per tile[\s\S]*Esc cancels/);
  const before = await ui(page, () => window.__game.state.zombie.structures.length);
  await dragTiles(page, [24, 27], [28, 27], async () => {
    await expect(page.locator('#zombie-status')).toContainText(/5 valid tiles · 50 G/);
  });
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.length)).toBe(before + 5);
  await clickTile(page, 31, 31);
  await expect(banner(page)).toContainText(/keep is permanent/i);
  await page.keyboard.press('Escape');
  await startSiege(page);
});

test('battle: the rail is hidden, the map widens and the camera does not jump', async ({ page }) => {
  await startZombie(page);
  const prepCamera = await camera(page);
  await startSiege(page);
  await expect(page.locator('#zombie-palette')).toBeHidden();
  const width = await canvas(page).evaluate(el => el.getBoundingClientRect().width / innerWidth);
  expect(width).toBeGreaterThanOrEqual(.72);
  expect(await camera(page)).toEqual(prepCamera);
  await expect(page.locator('#zombie-phase-actions').getByRole('button', { name: /^Pause/ })).toBeVisible();
  await page.locator('#zombie-phase-actions [data-action="speed"][data-value="2"]').click();
  await expect.poll(() => ui(page, () => window.__game.state.speed)).toBe(2);
});

test('selection and orders: roster, Shift, box, Move keeps the selection, Escape and right-click cancel, H toggles stance', async ({ page }) => {
  await startZombie(page);
  await startSiege(page);
  await pauseSiege(page);
  const [a, b] = await archerIds(page);
  await roster(page, a).click();
  expect(await selected(page)).toEqual([a]);
  await roster(page, b).click({ modifiers: ['Shift'] });
  expect(await selected(page)).toEqual([a, b].sort((x, y) => x - y));
  await roster(page, b).click({ modifiers: ['Shift'] });
  expect(await selected(page)).toEqual([a]);

  // Box selection over the keep picks up its garrison.
  const from = await tilePoint(page, 27, 27), to = await tilePoint(page, 35, 35);
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 }); await page.mouse.up();
  await expect.poll(async () => (await selected(page)).length).toBeGreaterThan(2);
  await roster(page, a).click();

  await page.keyboard.press('e');
  await expect(banner(page)).toContainText('Move · click a destination · Esc cancels');
  await page.keyboard.press('Escape');
  await expect(banner(page)).not.toContainText('Move · click a destination');
  expect(await ui(page, () => window.__zombieUi.movePending)).toBe(false);

  await action(page, 'move').click();
  await clickTile(page, 31, 38, { button: 'right' });
  expect(await ui(page, () => window.__zombieUi.movePending)).toBe(false);

  await page.keyboard.press('e');
  await clickTile(page, 31, 38);
  await expect.poll(() => ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).route?.length ?? 0, a)).toBeGreaterThan(0);
  expect(await selected(page)).toEqual([a]);

  const stance = () => ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).stance, a);
  const first = await stance();
  await canvas(page).focus();
  await page.keyboard.press('h');
  await expect.poll(stance).not.toBe(first);
  const pressed = page.locator(`#zombie-info [data-action="stance"][data-value="${await stance()}"]`);
  await expect(pressed).toHaveAttribute('aria-pressed', 'true');
  expect(await selected(page)).toEqual([a]);
});

test('groups and orders: a group row selects and focuses; an order is built with a wall pick; picks cancel cleanly', async ({ page }) => {
  await startZombie(page, { siegeIndex: 4, pieces: [...Array.from({ length: 9 }, (_, i) => ['wall', 27 + i, 26])] });
  const [a, b, c] = await archerIds(page);
  await roster(page, a).click(); await roster(page, b).click({ modifiers: ['Shift'] }); await roster(page, c).click({ modifiers: ['Shift'] });
  await page.locator('[data-cmd="newGroup"]').click();
  await expect.poll(() => ui(page, () => window.__game.api.zombie.groups().length)).toBe(1);
  await page.evaluate(() => window.__zombieUi.selectedIds.clear());
  const row = page.locator('[data-cmd="selectGroup"]').first();
  await expect(row).toContainText(/3 soldiers/);
  await row.click();
  expect(await selected(page)).toEqual([a, b, c].sort((x, y) => x - y));
  const before = await camera(page);
  await page.evaluate(() => { const ui = window.__zombieUi; ui.camera.x -= 200; ui.clamp(); });
  await row.dblclick();
  await expect.poll(() => camera(page)).not.toEqual({ ...before, x: before.x - 200 });

  if (!(await ui(page, () => window.__zombieUi.command.open))) await page.keyboard.press('o');
  const command = page.locator('#zombie-command');
  const addOrder = async () => {
    await command.locator('[data-cmd="newOrder"]').click();
    const condition = command.locator('select').first();
    const value = await condition.locator('option').filter({ hasText: /mount a wall/i }).first().getAttribute('value');
    await condition.selectOption(value);
  };
  await addOrder();
  // Escape cancels the pick and leaves no order.
  await command.locator('[data-cmd="pickAnchor"]').click();
  await expect(banner(page)).toContainText(/Pick a wall/);
  await page.keyboard.press('d');
  expect(await ui(page, () => !!window.__zombieUi.command.pick)).toBe(true);
  await page.keyboard.press('Escape');
  expect(await ui(page, () => !!window.__zombieUi.command.pick)).toBe(false);
  expect(await ui(page, () => window.__game.api.zombie.groups()[0].orders.length)).toBe(0);

  // A wall click completes the pick; saving gives an IF/THEN card marked Top.
  await command.locator('[data-cmd="pickAnchor"]').click();
  await clickTile(page, 31, 26);
  await expect(command).toContainText(/Watching/);
  await command.getByRole('button', { name: /Save order/ }).click();
  await expect.poll(() => ui(page, () => window.__game.api.zombie.groups()[0].orders.length)).toBe(1);
  await expect(command).toContainText(/IF[\s\S]*THEN/);
  await expect(command).toContainText(/Top/);

  // Closing the panel during a pick cancels it.
  await addOrder();
  await command.locator('[data-cmd="pickAnchor"]').click();
  await page.keyboard.press('o');
  expect(await ui(page, () => !!window.__zombieUi.command.pick)).toBe(false);
  expect(await ui(page, () => window.__game.api.zombie.groups()[0].orders.length)).toBe(1);
});

test('orders can be edited while the battle is paused', async ({ page }) => {
  await startZombie(page, { siegeIndex: 4 });
  const [a] = await archerIds(page);
  await roster(page, a).click();
  await page.locator('[data-cmd="newGroup"]').click();
  await startSiege(page);
  await pauseSiege(page);
  await page.locator('[data-cmd="selectGroup"]').first().click();
  if (!(await ui(page, () => window.__zombieUi.command.open))) await page.keyboard.press('o');
  const command = page.locator('#zombie-command');
  await command.locator('[data-cmd="newOrder"]').click();
  await command.getByRole('button', { name: /Save order/ }).click();
  await expect.poll(() => ui(page, () => window.__game.api.zombie.groups()[0].orders.length)).toBe(1);
  expect(await ui(page, () => window.__game.state.speed)).toBe(0);
});

test('alerts: a critical keep alert appears and a click selects the keep', async ({ page }) => {
  await startZombie(page);
  await startSiege(page);
  await page.evaluate(() => { const k = window.__game.state.zombie.keep; k.hp = k.maxHp * .3; });
  const alert = page.locator('#zombie-alerts [data-action="alert"]').filter({ hasText: /Keep health below 35%/ });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/critical/i);
  await alert.click();
  await expect.poll(() => ui(page, () => window.__zombieUi.keepSelected)).toBe(true);
  await expect(page.locator('#zombie-info')).toContainText(/Keep/);
});

test('gates: the card mode buttons change the gate mode', async ({ page }) => {
  await startZombie(page, { pieces: [['wall', 30, 26], ['wall', 31, 26], ['wall', 32, 26], ['gate', 31, 26]] });
  await page.locator('#zombie-palette [data-tool="select"]').click();
  await clickTile(page, 31, 26);
  const mode = () => ui(page, () => window.__game.state.zombie.structures.find(s => s.type === 'gate').mode);
  for (const next of ['open', 'locked', 'auto']) {
    await page.locator(`#zombie-info [data-action="gateMode"][data-value="${next}"]`).click();
    await expect.poll(mode).toBe(next);
    await expect(page.locator(`#zombie-info [data-action="gateMode"][data-value="${next}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
});

test('debug: I opens the drawer and closes it again without leaving space', async ({ page }) => {
  await startZombie(page);
  const width = await canvas(page).evaluate(el => el.getBoundingClientRect().width);
  await canvas(page).focus();
  await page.keyboard.press('i');
  await expect(page.locator('#zombie-debug')).toBeVisible();
  await page.keyboard.press('i');
  await expect(page.locator('#zombie-debug')).toBeHidden();
  expect(await canvas(page).evaluate(el => getComputedStyle(document.getElementById('zombie-debug')).display)).toBe('none');
  expect(await canvas(page).evaluate(el => el.getBoundingClientRect().width)).toBe(width);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('a tap selects a soldier and a pinch zooms without issuing an order', async ({ page }) => {
    await startZombie(page);
    await startSiege(page);
    await pauseSiege(page);
    const [a] = await archerIds(page);
    await roster(page, a).tap();
    expect(await selected(page)).toEqual([a]);
    const zoom = (await camera(page)).zoom;
    const rect = await canvas(page).boundingBox();
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
    // Two real touch points spread apart (browser-generated pointer events).
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
    await touch('touchStart', 30);
    for (let d = 45; d <= 120; d += 15) await touch('touchMove', d);
    await touch('touchEnd', 120);
    await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(zoom);
    expect(await ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).route ?? null, a)).toBeNull();
    expect(await selected(page)).toEqual([a]);
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('interface transitions are off', async ({ page }) => {
    await startZombie(page);
    const duration = await page.locator('#zombie-phase-actions [data-action="start"]').evaluate(el => getComputedStyle(el).transitionDuration);
    expect(duration.split(',').every(d => parseFloat(d) === 0)).toBe(true);
  });
});

for (const viewport of VIEWPORTS) {
  test(`layout at ${viewport.width}x${viewport.height}: no page scroll, HUD visible, pointer aligned`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await startZombie(page);
    for (const step of ['prep', 'battle']) {
      if (step === 'battle') await startSiege(page);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), `${step}: page scroll`).toBeLessThanOrEqual(0);
      await expect(page.locator('#zombie-phase-actions')).toBeInViewport();
      await expect(page.locator('#zombie-resources')).toBeInViewport();
      const point = await tilePoint(page, 33, 36);
      await page.mouse.move(point.x, point.y);
      await expect.poll(() => ui(page, () => window.__zombieUi.hover), `${step}: hover tile`).toEqual({ x: 33, y: 36 });
    }
    expect(await phase(page)).toBe('siege');
  });
}
