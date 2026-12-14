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
const sideTab = (page, name) => page.locator(`[data-action="sideTab"][data-value="${name}"]`);
const resource = (page, name) => page.locator(`[data-action="resource"][data-value="${name}"]`);
const projects = page => ui(page, () => structuredClone(window.__game.state.zombie.projects));
const projectRow = (page, id) => page.locator(`#zombie-economy [data-project="${id}"]`);
async function clickSoldier(page, id) {
  const point = await page.evaluate(async id => {
    const { soldierGeometry, VIEW } = await import('/src/render/zombie-renderer.js');
    const unit = window.__game.state.zombie.archers.find(a => a.id === id && a.hp > 0);
    if (!unit) return null;
    const g = soldierGeometry(window.__game.state, unit), c = window.__zombieUi.camera;
    const canvas = document.getElementById('zombie-canvas'), r = canvas.getBoundingClientRect();
    return { x: r.left + (g.centerX - c.x) * c.zoom * r.width / VIEW.width,
      y: r.top + (g.centerY - c.y) * c.zoom * r.height / VIEW.height };
  }, id);
  expect(point, 'HARNESS_PRECONDITION_FAILED: living soldier exists').not.toBeNull();
  await page.mouse.click(point.x, point.y);
}

test.afterEach(async ({ page }) => {
  if (await page.evaluate(() => !!window.__game)) {
    expect(await page.evaluate(() => window.__frameErrors)).toEqual([]);
  }
});

test('reserve deployment, cancellation, return and siege confirmation', async ({ page }) => {
  await startZombie(page, { deploy: false });
  const counts = () => ui(page, () => ({ reserve: window.__game.state.zombie.reserve.length, deployed: window.__game.state.zombie.archers.length }));
  expect(await counts()).toEqual({ reserve: 12, deployed: 0 });
  await sideTab(page, 'garrison').click();
  await expect(page.locator('#zombie-side')).toContainText('Deployed 0 · Reserve 12');
  expect(await counts()).toEqual({ reserve: 12, deployed: 0 });
  const reserve = page.locator('[data-action="reserve"]');
  await reserve.first().click();
  await clickTile(page, 33, 36);
  await expect.poll(counts).toEqual({ reserve: 11, deployed: 1 });
  await reserve.nth(0).click();
  await reserve.nth(1).click({ modifiers: ['Shift'] });
  await clickTile(page, 34, 36);
  await expect.poll(counts).toEqual({ reserve: 9, deployed: 3 });
  await page.locator('[data-action="reserveAll"]').click();
  await page.keyboard.press('Escape');
  expect(await counts()).toEqual({ reserve: 9, deployed: 3 });
  await page.locator('[data-action="reserveAll"]').click();
  await dragTiles(page, [30, 30], [32, 30]);
  await expect.poll(() => ui(page, () => window.__game.state.zombie.archers.length)).toBeGreaterThan(3);
  await expect.poll(() => ui(page, () => window.__zombieUi.reserveSelection.size)).toBeGreaterThan(0);
  const [id] = await archerIds(page);
  await roster(page, id).click();
  const before = await counts();
  await page.locator('[data-action="returnReserve"]').click();
  await expect.poll(counts).toEqual({ reserve: before.reserve + 1, deployed: before.deployed - 1 });
  const start = action(page, 'start');
  await expect(start, 'HARNESS_PRECONDITION_FAILED: Start Siege is enabled').toBeEnabled();
  await start.click();
  await expect(page.locator('#zombie-modal')).toContainText(/undeployed soldiers?\. Start the siege anyway\?/);
  await action(page, 'continueDeployment').click();
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ui(page, () => window.__zombieUi.reserveSelection.size)).toBeGreaterThan(0);
  await start.click();
  await action(page, 'confirmStart').click();
  await expect.poll(() => phase(page)).toBe('siege');
  await expect(page.locator('#zombie-side')).toContainText('In the keep (noncombatant)');
});

test('reserve recruitment and invalid deployment leave soldiers in the keep', async ({ page }) => {
  await startZombie(page, { deploy: false, pieces: [['wall', 24, 24]] });
  await sideTab(page, 'garrison').click();
  const recruit = page.locator('#zombie-recruitment [data-action="recruit"]').first();
  await expect(recruit, 'HARNESS_PRECONDITION_FAILED: recruitment is available').toBeEnabled();
  await recruit.click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.reserve.length)).toBe(13);
  await expect.poll(() => ui(page, () => window.__zombieUi.reserveSelection.size)).toBe(1);
  const point = await tilePoint(page, 24, 24);
  await page.mouse.move(point.x, point.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.previewCells.some(c => !c.ok))).toBe(true);
  await expect(banner(page)).not.toBeEmpty();
  await page.mouse.click(point.x, point.y);
  expect(await ui(page, () => window.__game.state.zombie.archers.length)).toBe(0);
  expect(await ui(page, () => window.__game.state.zombie.reserve.length)).toBe(13);
});

test('reserve wall drag leaves a partial selection in reserve', async ({ page }) => {
  await startZombie(page, { deploy: false, pieces: [['wall', 25, 24], ['stairs', 25, 24], ['wall', 26, 24], ['wall', 27, 24], ['wall', 28, 24], ['wall', 29, 24], ['wall', 30, 24]] });
  await sideTab(page, 'garrison').click();
  await page.locator('[data-action="reserveAll"]').click();
  await dragTiles(page, [26, 24], [30, 24], async () => {
    await expect.poll(() => ui(page, () => window.__zombieUi.groupPlan?.reserve && window.__zombieUi.groupPlan.ok)).toBe(true);
  });
  await expect.poll(() => ui(page, () => window.__game.state.zombie.archers.length)).toBeGreaterThan(0);
  const remaining = await ui(page, () => window.__game.state.zombie.reserve.length);
  expect(remaining).toBeGreaterThan(0);
  expect(await ui(page, () => window.__zombieUi.reserveSelection.size)).toBe(remaining);
});

test('tabs retain selection and exit build tools before map selection', async ({ page }) => {
  await startZombie(page);
  const [id] = await archerIds(page);
  expect(id, 'HARNESS_PRECONDITION_FAILED: a living soldier exists').toBeDefined();
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await sideTab(page, 'garrison').click();
  await clickSoldier(page, id);
  await expect.poll(() => selected(page)).toEqual([id]);
  expect(await ui(page, () => window.__zombieUi.tool)).toBe('select');
  expect(await projects(page)).toHaveLength(0);
  for (const tab of ['economy', 'build']) {
    await sideTab(page, tab).click();
    expect(await selected(page)).toEqual([id]);
    await clickSoldier(page, id);
    await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => selected(page)).toEqual([id]);
  }
  await sideTab(page, 'economy').click();
  await sideTab(page, 'garrison').click();
  expect(await selected(page)).toEqual([id]);
  await page.evaluate(() => { window.__zombieUi.camera.x -= 200; window.__zombieUi.clamp(); });
  const before = await camera(page);
  await roster(page, id).dblclick();
  await expect.poll(() => camera(page)).not.toEqual(before);
});

test('start preserves selection and camera while battle advances and map selection works', async ({ page }) => {
  await startZombie(page);
  const [id] = await archerIds(page);
  await clickSoldier(page, id);
  await expect.poll(() => selected(page)).toEqual([id]);
  const before = await camera(page);
  await startSiege(page);
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
  expect(await selected(page)).toEqual([id]);
  expect(await camera(page)).toEqual(before);
  const time = await ui(page, () => window.__game.state.time);
  await expect.poll(() => ui(page, () => window.__game.state.time), { timeout: 5000 }).toBeGreaterThan(time + 1);
  await clickSoldier(page, id);
  await expect.poll(() => selected(page)).toEqual([id]);
});

test('building and tactical structure clicks choose their contextual tabs', async ({ page }) => {
  await startZombie(page, { pieces: [['farm', 27, 35], ['wall', 30, 26], ['wall', 31, 26], ['wall', 32, 26], ['gate', 31, 26]] });
  await clickTile(page, 27, 35);
  await expect(sideTab(page, 'economy')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#zombie-info')).toContainText(/farm/i);
  await clickTile(page, 30, 26);
  await expect(sideTab(page, 'build')).toHaveAttribute('aria-pressed', 'true');
  await startSiege(page);
  await pauseSiege(page);
  await clickTile(page, 31, 26);
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#zombie-info [data-action="gateMode"][data-value="open"]').click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.find(s => s.type === 'gate').mode)).toBe('open');
});

test('preparation posting: a roster pick arms Post in Garrison, leaving Garrison drops it, a map click posts', async ({ page }) => {
  await startZombie(page);
  const [id] = await archerIds(page);
  await sideTab(page, 'garrison').click();
  await roster(page, id).click();
  await expect.poll(() => ui(page, () => window.__zombieUi.tool)).toBe('post');
  await sideTab(page, 'economy').click();
  await expect.poll(() => ui(page, () => window.__zombieUi.tool)).toBe('select');
  expect(await selected(page)).toEqual([id]);
  await sideTab(page, 'garrison').click();
  await roster(page, id).click();
  await expect.poll(() => ui(page, () => window.__zombieUi.tool)).toBe('post');
  await clickTile(page, 33, 36);
  await expect.poll(() => ui(page, id => { const p = window.__game.state.zombie.archers.find(a => a.id === id).post; return [Math.floor(p.x), Math.floor(p.y)]; }, id)).toEqual([33, 36]);
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
});

test('a build gesture does not context switch during a drag', async ({ page }) => {
  await startZombie(page);
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await dragTiles(page, [24, 27], [28, 27], async () => {
    await expect(sideTab(page, 'build')).toHaveAttribute('aria-pressed', 'true');
    expect(await ui(page, () => window.__zombieUi.tool)).toBe('wall');
  });
  await expect.poll(async () => (await projects(page)).length).toBe(1);
});

test('preparation: a wall drag plans for free, approval charges salvage and completes reachable tiles', async ({ page }) => {
  await startZombie(page);
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await expect(page.locator('#zombie-info')).toContainText(/Steel Wall[\s\S]*10 salvage per tile/);
  const before = await ui(page, () => ({ count: window.__game.state.zombie.structures.length, salvage: window.__game.state.salvage }));
  await dragTiles(page, [24, 27], [28, 27], async () => {
    await expect(page.locator('#zombie-status')).toContainText(/5 valid tiles.*50 salvage/);
  });
  await expect.poll(async () => (await projects(page)).length).toBe(1);
  const [project] = await projects(page);
  expect(project.tiles).toHaveLength(5);
  expect(await ui(page, () => window.__game.state.salvage)).toBe(before.salvage);
  expect(await ui(page, () => window.__game.state.zombie.structures.length)).toBe(before.count);
  await page.locator(`[data-action="approveProject"][data-value="${project.id}"]`).first().click();
  await expect.poll(() => ui(page, () => window.__game.state.salvage)).toBe(before.salvage - 50);
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.length)).toBe(before.count + 5);
  await sideTab(page, 'build').click();
  const queue = page.locator('#zombie-economy details.economy-queue');
  if (!(await queue.evaluate(el => el.open))) await queue.locator('summary').click();
  await expect(projectRow(page, project.id)).toContainText(/10.*10/);
  await expect(projectRow(page, project.id)).toContainText(/complete|finishes this preparation/i);
  await sideTab(page, 'build').click();
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await clickTile(page, 31, 31);
  await expect(banner(page)).toContainText(/keep is permanent/i);
  await page.keyboard.press('Escape');
  await startSiege(page);
});

test('construction: priority and queue order persist, unfinished work warns, cancellation refunds only unfinished tiles', async ({ page }) => {
  await startZombie(page);
  await canvas(page).focus();
  await page.keyboard.press('v');
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await dragTiles(page, [20, 12], [43, 12]);
  await dragTiles(page, [20, 50], [43, 50]);
  const [first, second] = await projects(page);
  expect(first.tiles).toHaveLength(24);
  expect(second.tiles).toHaveLength(24);
  await sideTab(page, 'build').click();
  await page.locator(`#zombie-economy [data-project-priority="${second.id}"]`).selectOption('high');
  await expect.poll(async () => (await projects(page)).find(p => p.id === second.id).priority).toBe('high');
  await page.locator(`#zombie-economy [data-action="moveProject"][data-value="${second.id}:up"]`).click();
  await expect.poll(async () => (await projects(page)).map(p => p.id)).toEqual([second.id, first.id]);
  await page.locator(`#zombie-economy [data-action="moveProject"][data-value="${second.id}:down"]`).click();
  await expect.poll(async () => (await projects(page)).map(p => p.id)).toEqual([first.id, second.id]);
  await sideTab(page, 'build').click();
  await page.locator('[data-action="approveAll"]').click();
  await sideTab(page, 'build').click();
  await expect(projectRow(page, first.id)).toContainText(/unfinished at siege/i);
  await expect(page.locator('#zombie-phase-actions')).toContainText(/unfinished/i);
  const pending = (await projects(page)).find(p => p.id === first.id);
  expect(pending.tiles.some(t => t.done)).toBe(true);
  expect(pending.tiles.some(t => !t.done)).toBe(true);
  const refund = pending.tiles.filter(t => !t.done).reduce((sum, tile) => sum + tile.cost, 0);
  const salvage = await ui(page, () => window.__game.state.salvage);
  const built = await ui(page, () => window.__game.state.zombie.structures.length);
  await projectRow(page, first.id).locator('[data-action="cancelProject"]').click();
  await expect.poll(async () => (await projects(page)).some(p => p.id === first.id)).toBe(false);
  expect(await ui(page, () => window.__game.state.salvage)).toBe(salvage + refund);
  expect(await ui(page, () => window.__game.state.zombie.structures.length)).toBe(built);
});

test('settlement: farm, house and granary plans, Economy worker steppers, view persistence and Logistics overlay', async ({ page }) => {
  await startZombie(page);
  const before = await ui(page, () => window.__game.state.salvage);
  for (const [tool, x, y] of [['farm', 27, 35], ['house', 35, 31], ['granary', 35, 35]]) {
    await page.locator(`#zombie-palette [data-tool="${tool}"]`).click();
    await clickTile(page, x, y);
  }
  expect((await projects(page)).map(p => p.type)).toEqual(['farm', 'house', 'granary']);
  expect(await ui(page, () => window.__game.state.salvage)).toBe(before);
  await page.locator('[data-action="approveAll"]').click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.filter(s => s.building != null).length)).toBe(12);
  await page.locator('#zombie-palette [data-tool="select"]').click();
  const [soldier] = await archerIds(page);
  await sideTab(page, 'garrison').click();
  await roster(page, soldier).click();
  const cam = await camera(page);
  await sideTab(page, 'economy').click();
  expect(await camera(page)).toEqual(cam);
  expect(await selected(page)).toEqual([soldier]);
  const farm = await ui(page, () => window.__game.state.zombie.structures.find(s => s.type === 'farm').building);
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:1"]`).click();
  await expect.poll(() => ui(page, site => window.__game.state.zombie.civilians.filter(c => c.job === 'farm' && c.site === site).length, farm)).toBe(1);
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:2"]`).click();
  await expect.poll(() => ui(page, site => window.__game.state.zombie.civilians.filter(c => c.job === 'farm' && c.site === site).length, farm)).toBe(2);
  await page.locator('[data-action="workers"][data-value="construction:keep:3"]').click();
  await expect.poll(() => ui(page, () => window.__game.api.zombie.workerCounts().idle)).toBe(1);
  const overlay = page.locator('[data-action="economyOverlay"][data-value="logistics"]');
  await overlay.click();
  await expect(overlay).toHaveAttribute('aria-pressed', 'true');
  await overlay.click();
  await expect(overlay).toHaveAttribute('aria-pressed', 'false');
  await sideTab(page, 'build').click();
  expect(await camera(page)).toEqual(cam);
  expect(await selected(page)).toEqual([soldier]);
  await page.locator('#zombie-palette [data-tool="farm"]').click();
  await page.keyboard.press('Escape');
  await clickTile(page, 27, 35);
  const fewer = page.locator('#zombie-info').getByRole('button', { name: `Fewer farm ${farm} workers` });
  await fewer.click();
  await expect.poll(() => ui(page, site => window.__game.state.zombie.civilians.filter(c => c.job === 'farm' && c.site === site).length, farm)).toBe(1);
  await fewer.click();
  await expect.poll(() => ui(page, site => window.__game.state.zombie.civilians.filter(c => c.job === 'farm' && c.site === site).length, farm)).toBe(0);
});

test('resource details open with pointer and keyboard without issuing canvas commands', async ({ page }) => {
  await startZombie(page);
  for (const name of ['salvage', 'food', 'population', 'work']) {
    const chip = resource(page, name);
    await expect(chip).toHaveAttribute('title', /.+/);
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#zombie-resource-details')).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#zombie-resource-details')).toContainText(name === 'food' ? /harvest|stores/i : name === 'population' ? /civilians|housing/i : name === 'work' ? /builders|labour/i : /salvage/i);
    await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
  }
  expect(await projects(page)).toHaveLength(0);
});

test('gate ghost describes the real route and efficiency change through a wall line', async ({ page }) => {
  const pieces = [...Array.from({ length: 13 }, (_, i) => ['wall', 25 + i, 36]), ['farm', 31, 41]];
  await startZombie(page, { pieces });
  await page.locator('#zombie-palette [data-tool="gate"]').click();
  const point = await tilePoint(page, 31, 36);
  await page.mouse.move(point.x, point.y);
  const change = await ui(page, () => {
    const preview = window.__game.api.zombie.logisticsPreview({ type: 'gate', x: 31, y: 36 });
    return { ok: preview.ok, before: preview.before[0], after: preview.after[0] };
  });
  expect(change.ok).toBe(true);
  expect(change.after.steps).toBeLessThan(change.before.steps);
  expect(change.after.factor).toBeGreaterThan(change.before.factor);
  await expect(page.locator('#zombie-info')).toContainText(new RegExp(`${change.before.steps}\\s*→\\s*${change.after.steps}`));
  await expect(page.locator('#zombie-info')).toContainText(new RegExp(`${change.before.factor * 100}%\\s*→\\s*${change.after.factor * 100}%`));
  await expect(page.locator('#zombie-info')).toContainText(/creates another entrance/i);
});

// Regression: a gate finished by construction left its wall on the same tile
// and the battle's gate strain marks threw every frame (pressureStatus on a wall).
test('battle: a constructed gate with walls, farm, house and granary keeps rendering and soldiers take orders', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await startZombie(page, { pieces: Array.from({ length: 13 }, (_, i) => ['wall', 25 + i, 36]) });
  for (const [tool, x, y] of [['gate', 31, 36], ['farm', 27, 40], ['house', 34, 40], ['granary', 30, 40]]) {
    await page.locator(`#zombie-palette [data-tool="${tool}"]`).click();
    await clickTile(page, x, y);
  }
  expect((await projects(page)).map(p => p.type)).toEqual(['gate', 'farm', 'house', 'granary']);
  await page.locator('[data-action="approveAll"]').click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.projects.every(p => p.tiles.every(t => t.done)))).toBe(true);
  const onGate = await ui(page, () => window.__game.state.zombie.structures.filter(s => s.x === 31 && s.y === 36).map(s => s.type));
  expect(onGate).toEqual(['gate']);
  await startSiege(page);
  const t0 = await ui(page, () => window.__game.state.time);
  await expect.poll(() => ui(page, () => window.__game.state.time), { timeout: 10_000 }).toBeGreaterThan(t0 + 3);
  // The frame loop now survives a thrown frame, so the battle clock alone
  // cannot show a render failure: read the reported frame errors too.
  expect(await page.evaluate(() => window.__frameErrors.map(e => e.message))).toEqual([]);
  await expect(page.locator('#frame-error')).toHaveCount(0);
  expect(errors).toEqual([]);
  await pauseSiege(page);
  const [soldier] = await archerIds(page);
  await roster(page, soldier).click();
  expect(await selected(page)).toEqual([soldier]);
  await page.keyboard.press('e');
  await clickTile(page, 31, 38);
  await expect.poll(() => ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).route?.length ?? 0, soldier)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('battle: the rail is hidden, the map widens and the camera does not jump', async ({ page }) => {
  await startZombie(page);
  const prepCamera = await camera(page);
  await startSiege(page);
  await expect(page.locator('#zombie-palette')).toBeHidden();
  const width = await canvas(page).evaluate(el => el.getBoundingClientRect().width / innerWidth);
  expect(width).toBeGreaterThanOrEqual(.77);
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
  await sideTab(page, 'garrison').click();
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
  await sideTab(page, 'garrison').click();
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
  test('a touch tap places a free blueprint', async ({ page }) => {
    await startZombie(page);
    const salvage = await ui(page, () => window.__game.state.salvage);
    await page.locator('#zombie-palette [data-tool="wall"]').tap();
    const point = await tilePoint(page, 27, 36);
    await page.touchscreen.tap(point.x, point.y);
    await expect.poll(async () => (await projects(page)).length).toBe(1);
    const [project] = await projects(page);
    expect(project.status).toBe('planned');
    expect(project.tiles.map(t => [t.x, t.y])).toEqual([[27, 36]]);
    expect(await ui(page, () => window.__game.state.salvage)).toBe(salvage);
    expect(await ui(page, () => window.__game.state.zombie.structures.length)).toBe(0);
  });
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
      if (viewport.width === 1366 && step === 'prep') {
        const width = await canvas(page).evaluate(el => el.getBoundingClientRect().width / innerWidth);
        expect(width).toBeGreaterThanOrEqual(.76);
        expect(width).toBeLessThanOrEqual(.80);
      }
      const point = await tilePoint(page, 33, 36);
      await page.mouse.move(point.x, point.y);
      await expect.poll(() => ui(page, () => window.__zombieUi.hover), `${step}: hover tile`).toEqual({ x: 33, y: 36 });
    }
    expect(await phase(page)).toBe('siege');
  });
}
