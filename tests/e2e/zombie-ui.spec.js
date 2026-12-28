import { expect, test } from '@playwright/test';
import { VIEWPORTS, action, canvas, clickTile, dragTiles, hordeActive, pauseSiege, phase, readState, startSiege, startZombie, tilePoint } from './helpers.js';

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
const structures = page => ui(page, () => structuredClone(window.__game.state.zombie.structures));
test('sidebar rail and pause menu preserve cancellation and battle speed', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // A missing favicon is the browser's request, not an interface error; any
  // other failed resource is still reported by URL.
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()); });
  page.on('response', response => { if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) errors.push(`${response.status()} ${response.url()}`); });
  const menu = page.locator('#zombie-menu');
  await startZombie(page, { pieces: [['wall', 24, 24]] });
  // An active build tool is cancelled first; only the next Esc opens the menu.
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(await ui(page, () => window.__zombieUi.tool)).toBe('select');
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  // Right-click cancels but never opens the menu, even when idle.
  await canvas(page).click({ button: 'right', position: { x: 200, y: 200 } });
  await expect(menu).toBeHidden();
  const width = await canvas(page).evaluate(el => el.getBoundingClientRect().width);
  for (const tab of ['build', 'economy', 'garrison']) {
    if (await sideTab(page, tab).getAttribute('aria-pressed') !== 'true') await sideTab(page, tab).click();
    await sideTab(page, tab).click();
    await expect(sideTab(page, tab)).toHaveAttribute('aria-expanded', 'false');
    await sideTab(page, tab).click();
    await expect(sideTab(page, tab)).toHaveAttribute('aria-expanded', 'true');
  }
  await sideTab(page, 'garrison').click();
  await expect.poll(() => canvas(page).evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(width + 150);
  await clickSoldier(page, (await archerIds(page))[0]);
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('#zombie-menu')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#zombie-menu')).toBeVisible();
  await expect(action(page, 'resume')).toBeFocused();
  await page.locator('#zombie-menu [data-action="mute"]').click();
  await expect(page.locator('#zombie-menu [data-action="mute"]')).toHaveText('Sound off');
  await page.keyboard.press('Escape');
  await startSiege(page);
  for (const speed of [4, 2, 0]) {
    if (speed) await action(page, 'speed').filter({ hasText: `${speed}×` }).click();
    else await action(page, 'pause').click();
    // The menu holds the clock; resuming keeps the chosen speed, and a manual
    // pause survives the menu (DESIGN_DECISIONS 2026-12-21).
    await page.keyboard.press('Escape');
    await expect.poll(() => ui(page, () => window.__game.api.zombie.pauseState().paused)).toBe(true);
    await action(page, 'resume').click();
    await expect.poll(() => ui(page, () => window.__game.api.zombie.pauseState().paused)).toBe(speed === 0);
    if (speed) expect(await ui(page, () => window.__game.state.speed)).toBe(speed);
  }
  // A pending move destination, then the selection, are cancelled before the menu opens.
  await clickSoldier(page, (await archerIds(page))[0]);
  await page.keyboard.press('e');
  expect(await ui(page, () => window.__zombieUi.movePending)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(await ui(page, () => [window.__zombieUi.movePending, window.__zombieUi.selectedIds.size])).toEqual([false, 1]);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(await selected(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('#zombie-menu [data-action="debug"]').click();
  await expect(page.locator('#zombie-debug')).toBeVisible();
  await page.keyboard.press('i');
  await expect(page.locator('#zombie-debug')).toBeHidden();
  page.once('dialog', dialog => dialog.accept());
  await page.keyboard.press('Escape');
  await page.locator('#zombie-menu [data-action="title"]').click();
  await expect.poll(() => phase(page)).toBe('title');
  expect(errors).toEqual([]);
});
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

test('preparation management and recruitment stay available in their contextual tabs', async ({ page }) => {
  await startZombie(page);
  const toolbar = page.locator('#zombie-management');
  await expect(sideTab(page, 'build')).toContainText('Defenses');
  await expect(page.locator('#zombie-app').locator('[data-tool="select"], [data-tool="post"], [data-tool="replant"]')).toHaveCount(0);
  for (const tab of ['build', 'economy', 'garrison']) {
    if (await sideTab(page, tab).getAttribute('aria-pressed') !== 'true') await sideTab(page, tab).click();
    await expect(toolbar).toBeVisible();
    for (const name of ['undo', 'redo', 'repairAll']) await expect(toolbar.locator(`[data-action="${name}"]`)).toBeVisible();
    await expect(toolbar.locator('[data-tool="repair"]')).toBeVisible();
    await expect(toolbar.locator('[data-tool="demolish"]')).toBeVisible();
    await page.locator('#zombie-tab-content').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(toolbar).toBeInViewport();
  }
  await toolbar.locator('[data-tool="repair"]').click();
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
  await toolbar.locator('[data-tool="demolish"]').click();
  await expect(sideTab(page, 'garrison')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  for (const kind of ['archer', 'sniper', 'flamer']) {
    const quote = await ui(page, kind => window.__game.api.zombie.recruitQuote(kind), kind);
    const button = page.locator(`#zombie-recruitment [data-action="recruit"][data-value="${kind}"]`);
    if (quote.salvage) await expect(button).toContainText(`${quote.salvage} salvage`);
    else await expect(button).not.toContainText('salvage');
    await expect(button).toContainText(`${quote.food} food`);
    // Soldiers use the keep's military capacity, not housing (2026-12-21).
    await expect(button).toContainText(/Soldiers \d+ \/ \d+/);
    await expect(button).not.toContainText('housing');
    if (!quote.unlocked) {
      await expect(button).toBeDisabled();
      await expect(button).toContainText(new RegExp(`requires Keep Level ${quote.unlockKeep}`, 'i'));
    }
  }
  await sideTab(page, 'economy').click();
  const civilian = page.locator('[data-action="survivor"]');
  const quote = await ui(page, () => window.__game.api.zombie.recruitQuote('survivor'));
  await expect(civilian).toContainText('Recruit Civilian');
  if (quote.salvage) await expect(civilian).toContainText(`${quote.salvage} salvage`);
  else await expect(civilian).not.toContainText('salvage');
  await expect(civilian).toContainText(`${quote.food} food`);
  await expect(civilian).toContainText(/Civilian housing \d+ \/ \d+/);
  // Construction and repair stay available while a horde attacks.
  await startSiege(page);
  await expect(toolbar).toBeVisible();
});

test('an unselected Keep opens Economy and repair previews name farm replanting', async ({ page }) => {
  await startZombie(page, { pieces: [['farm', 27, 35]] });
  await clickTile(page, 31, 31);
  await expect(sideTab(page, 'economy')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#zombie-info')).toContainText(/keep/i);
  await page.evaluate(() => {
    const z = window.__game.state.zombie;
    for (const piece of z.structures.filter(s => s.type === 'farm')) piece.crop = .4;
    z.structureRevision++;
  });
  const quote = await ui(page, () => window.__game.api.zombie.repairQuote(27, 35));
  expect(quote.action).toBe('replant');
  await page.locator('#zombie-management [data-tool="repair"]').click();
  const point = await tilePoint(page, 27, 35);
  await page.mouse.move(point.x, point.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toBe(`Replant Farm · ${quote.cost} salvage`);
  await expect(page.locator('#zombie-management [data-action="repairAll"]')).toContainText('1 structure');
});

test('reserve deployment, cancellation, return and siege confirmation', async ({ page }) => {
  await startZombie(page, { deploy: false });
  const counts = () => ui(page, () => ({ reserve: window.__game.state.zombie.reserve.length, deployed: window.__game.state.zombie.archers.length }));
  expect(await counts()).toEqual({ reserve: 12, deployed: 0 });
  await sideTab(page, 'garrison').click();
  await expect(page.locator('#zombie-side')).toContainText('Keep Garrison: 12 soldiers');
  await expect(page.locator('#zombie-side [data-keep-garrison]')).toContainText('Deployed elsewhere 0');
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
  // The soldier walks back to the keep and joins its garrison on arrival (SPEC §16.46).
  await expect.poll(counts, { timeout: 20000 }).toEqual({ reserve: before.reserve + 1, deployed: before.deployed - 1 });
  // A horde arrives on its countdown with no confirmation (DESIGN_DECISIONS
  // 2026-12-21); undeployed soldiers simply wait in the keep.
  await startSiege(page);
  await expect(page.locator('#zombie-modal')).toBeHidden();
  await expect(page.locator('#zombie-side [data-keep-garrison]')).toContainText(/Active defenders \d+ \/ 4/);
  await expect(page.locator('#zombie-side [data-action="recallGarrison"]')).toBeVisible();
});

test('reserve recruitment and invalid deployment leave soldiers in the keep', async ({ page }) => {
  await startZombie(page, { deploy: false, pieces: [['wall', 24, 24]] });
  // A new game starts at the level-1 military cap (12 of 12): free two places.
  const freed = await ui(page, () => window.__game.api.zombie.dismiss(window.__game.state.zombie.reserve.slice(0, 2).map(a => a.id)));
  expect(freed.ok, 'HARNESS_PRECONDITION_FAILED: two soldiers dismissed').toBe(true);
  await sideTab(page, 'garrison').click();
  const recruit = page.locator('#zombie-recruitment [data-action="recruit"]').first();
  await expect(recruit, 'HARNESS_PRECONDITION_FAILED: recruitment is available').toBeEnabled();
  await recruit.click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.reserve.length)).toBe(11);
  await expect.poll(() => ui(page, () => window.__zombieUi.reserveSelection.size)).toBe(1);
  await recruit.click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.reserve.length)).toBe(12);
  await expect.poll(() => ui(page, () => window.__zombieUi.reserveSelection.size)).toBe(2);
  const point = await tilePoint(page, 24, 24);
  await page.mouse.move(point.x, point.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.previewCells.some(c => !c.ok))).toBe(true);
  await expect(banner(page)).not.toBeEmpty();
  await page.mouse.click(point.x, point.y);
  expect(await ui(page, () => window.__game.state.zombie.archers.length)).toBe(0);
  expect(await ui(page, () => window.__game.state.zombie.reserve.length)).toBe(12);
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
  // Tools and tabs no longer pause preparation (SPEC §16.33); hold the
  // soldier still for repeated clicks on its figure.
  await page.evaluate(() => window.__game.api.zombie.pause());
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await sideTab(page, 'garrison').click();
  await clickSoldier(page, id);
  await expect.poll(() => selected(page)).toEqual([id]);
  expect(await ui(page, () => window.__zombieUi.tool)).toBe('select');
  expect(await structures(page)).toHaveLength(0);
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

test('preparation posting follows the selection across tabs without a Post tool', async ({ page }) => {
  await startZombie(page);
  const [id] = await archerIds(page);
  await sideTab(page, 'garrison').click();
  await roster(page, id).click();
  await expect.poll(() => ui(page, () => window.__zombieUi.tool)).toBe('select');
  await sideTab(page, 'economy').click();
  await expect.poll(() => ui(page, () => window.__zombieUi.tool)).toBe('select');
  expect(await selected(page)).toEqual([id]);
  await clickTile(page, 33, 36);
  await expect.poll(() => ui(page, id => { const p = window.__game.state.zombie.archers.find(a => a.id === id).post; return [Math.floor(p.x), Math.floor(p.y)]; }, id)).toEqual([33, 36]);
  await expect(sideTab(page, 'economy')).toHaveAttribute('aria-pressed', 'true');
});

test('a build gesture does not context switch during a drag', async ({ page }) => {
  await startZombie(page);
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await dragTiles(page, [24, 27], [28, 27], async () => {
    await expect(sideTab(page, 'build')).toHaveAttribute('aria-pressed', 'true');
    expect(await ui(page, () => window.__zombieUi.tool)).toBe('wall');
  });
  await expect.poll(async () => (await structures(page)).length).toBe(5);
});

test('preparation: a wall drag builds instantly and charges salvage', async ({ page }) => {
  await startZombie(page);
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await expect(page.locator('#zombie-info')).toContainText(/Steel Wall[\s\S]*10 salvage per tile/);
  const before = await ui(page, () => ({ count: window.__game.state.zombie.structures.length, salvage: window.__game.state.salvage }));
  await dragTiles(page, [24, 27], [28, 27], async () => {
    await expect(page.locator('#zombie-status')).toContainText(/5 valid tiles.*50 salvage/);
  });
  await expect.poll(() => ui(page, () => window.__game.state.salvage)).toBe(before.salvage - 50);
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.length)).toBe(before.count + 5);
  await clickTile(page, 31, 31);
  await expect(banner(page)).toContainText(/keep is permanent/i);
  await page.keyboard.press('Escape');
  await startSiege(page);
});

test('construction: undo and redo cover a gesture and history clears at siege', async ({ page }) => {
  await startZombie(page);
  const undo = page.locator('[data-action="undo"]');
  const redo = page.locator('[data-action="redo"]');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await dragTiles(page, [24, 27], [28, 27]);
  await expect(undo).toContainText(/Undo: Build 5 Steel Walls/i);
  await undo.click();
  await expect.poll(async () => (await structures(page)).length).toBe(0);
  await expect(redo).toContainText(/Redo: Build 5 Steel Walls/i);
  await redo.click();
  await expect.poll(async () => (await structures(page)).length).toBe(5);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await structures(page)).length).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await structures(page)).length).toBe(5);
  await startSiege(page);
  expect(await ui(page, () => window.__game.api.zombie.history())).toEqual({ undo: null, redo: null });
});

test('repair all: price, hover highlight, partial repair, one undo', async ({ page }) => {
  await startZombie(page);
  const repairAll = page.locator('#zombie-management [data-action="repairAll"]');
  await expect(repairAll).toBeDisabled();
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await dragTiles(page, [24, 27], [28, 27]);
  await page.keyboard.press('Escape');
  // Test setup: damage three walls and the keep, as a siege would.
  await page.evaluate(() => {
    const z = window.__game.state.zombie;
    for (const s of z.structures.slice(0, 3)) s.hp = s.maxHp / 2;
    z.keep.hp = z.keep.maxHp - 100; z.structureRevision++;
  });
  const quote = await ui(page, () => window.__game.api.zombie.repairAllQuote());
  expect(quote.count).toBe(4);
  await expect(repairAll).toContainText(`Repair All · ${Math.ceil(quote.cost - 1e-9)} salvage`);
  await expect(repairAll).toContainText('4 structures');
  await repairAll.hover();
  await expect.poll(() => ui(page, () => window.__zombieUi.repairHighlight?.tiles.length)).toBe(3);
  // Short of salvage: the button explicitly offers an affordable partial repair.
  await page.evaluate(() => { window.__game.state.salvage = 21; });
  await expect(repairAll).toContainText('Repair Affordable');
  await repairAll.click();
  await expect.poll(() => ui(page, () => window.__zombieUi.message)).toBe('1 of 4 structures repaired · Insufficient salvage.');
  await expect.poll(() => ui(page, () => window.__game.state.zombie.keep.hp === window.__game.state.zombie.keep.maxHp)).toBe(true);
  expect(await ui(page, () => window.__game.state.salvage)).toBeGreaterThanOrEqual(0);
  await page.evaluate(() => { window.__game.state.salvage = 2000; });
  await expect(repairAll).toContainText('Repair All ·');
  await repairAll.click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.every(s => s.hp === s.maxHp))).toBe(true);
  await expect.poll(() => ui(page, () => window.__zombieUi.message)).toMatch(/^3 structures repaired · \d+ salvage spent\.$/);
  await expect(repairAll).toBeDisabled();
  const undo = page.locator('[data-action="undo"]');
  await expect(undo).toContainText(/Undo: Repair \d Structures?/);
  await undo.click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.filter(s => s.hp < s.maxHp).length)).toBeGreaterThan(0);
});

test('repair all: categories show counts and prices, can be excluded, and rebuild ruins in one undo', async ({ page }) => {
  await startZombie(page);
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  await dragTiles(page, [24, 27], [28, 27]);
  await page.keyboard.press('Escape');
  // Test setup: one damaged wall, one ruin and a corpse heap, as a siege leaves them.
  await page.evaluate(() => {
    const z = window.__game.state.zombie, [a, b] = z.structures.filter(s => s.type === 'wall');
    a.hp = a.maxHp / 2; Object.assign(b, { hp: 0, destroyed: true });
    z.corpses[28 * 64 + 25] = 9; z.structureRevision++;
  });
  await page.locator('#zombie-management summary').click();
  const cats = page.locator('#zombie-management [data-action="repairCategory"]');
  await expect(cats).toHaveCount(3);
  await expect(cats.nth(0)).toContainText('Damaged');
  await expect(cats.nth(0)).toHaveAttribute('title', /Repair damaged structures/);
  await expect(cats.nth(1)).toContainText('Ruins');
  await expect(cats.nth(1)).toHaveAttribute('title', /Rebuild destroyed structures/);
  await expect(cats.nth(2)).toContainText('Scuttled');
  await expect(cats.nth(2)).toHaveAttribute('title', /Restore scuttled connectors/);
  await expect(cats.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(cats.nth(1)).toContainText('1 · 10');
  const repairAll = page.locator('#zombie-management [data-action="repairAll"]');
  await expect(repairAll).toContainText('2 structures');
  await page.screenshot({ path: test.info().outputPath('repair-categories.png') });
  await cats.nth(1).click();
  await expect(cats.nth(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(repairAll).toContainText('1 structure');
  await cats.nth(1).click();
  await repairAll.click();
  await expect.poll(() => ui(page, () => window.__zombieUi.message)).toMatch(/^1 repaired, 1 rebuilt · \d+ salvage spent\.$/);
  expect(await ui(page, () => window.__game.state.zombie.structures.every(s => !s.destroyed && s.hp === s.maxHp))).toBe(true);
  expect(await ui(page, () => window.__game.state.zombie.corpses[28 * 64 + 25])).toBe(9);
  await page.locator('[data-action="undo"]').click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.filter(s => s.destroyed).length)).toBe(1);
});

test('trenches: depth shrinks as they fill and inspection shows mass, fill and penalties', async ({ page }) => {
  const xs = [24, 25, 26, 27, 28, 29];
  await startZombie(page, { siegeIndex: 6, pieces: xs.map(x => ['ditch', x, 26]) });
  // Test setup: bodies at 0, 25, 50, 75, 100 and 140% of capacity.
  await page.evaluate(xs => {
    const z = window.__game.state.zombie;
    xs.forEach((x, i) => { z.corpses[26 * 64 + x] = [0, 2.5, 5, 7.5, 10, 14][i]; });
    z.rampRevision++;
  }, xs);
  await page.evaluate(() => { const ui = window.__zombieUi; ui.camera.zoom = 2.2; ui.camera.x = 26.5 * 20 - 1280 / 4.4; ui.camera.y = 26.5 * 20 - 800 / 4.4; ui.clamp(); });
  await clickTile(page, 26, 26);
  await expect(page.locator('#zombie-info')).toContainText('Corpse mass 5 / 10 · fill 50%');
  await expect(page.locator('#zombie-info')).toContainText('entry +0.30 s · exit +1.10 s · inside 80% speed');
  await page.screenshot({ path: test.info().outputPath('trench-fill.png') });
  await clickTile(page, 29, 26);
  await expect(page.locator('#zombie-info')).toContainText('4 heaped above');
  await expect(page.locator('#zombie-info')).toContainText('Filled level: crossed like open ground');
});

test('personnel: convert and dismiss ask first and update the roster and population', async ({ page }) => {
  await startZombie(page, { deploy: false });
  const counts = () => ui(page, () => ({ reserve: window.__game.state.zombie.reserve.length, deployed: window.__game.state.zombie.archers.length, civilians: window.__game.state.zombie.civilians.length }));
  const start = await counts();
  await sideTab(page, 'garrison').click();
  const reserve = page.locator('[data-action="reserve"]');
  await reserve.nth(0).click();
  await reserve.nth(1).click({ modifiers: ['Shift'] });
  await page.locator('#zombie-side [data-action="personnel"][data-value="convert"]').click();
  await expect(page.locator('#zombie-modal')).toContainText('Convert 2 soldiers to civilians?');
  await expect(page.locator('#zombie-modal')).toContainText('2 riflemen');
  await page.keyboard.press('Escape');
  await expect(page.locator('#zombie-modal')).toBeHidden();
  expect(await counts()).toEqual(start);
  await page.locator('#zombie-side [data-action="personnel"][data-value="convert"]').click();
  await action(page, 'personnelConfirm').click();
  await expect.poll(counts).toEqual({ ...start, reserve: start.reserve - 2, civilians: start.civilians + 2 });
  // A deployed soldier, dismissed from its selection card.
  await reserve.first().click();
  await clickTile(page, 33, 36);
  await expect.poll(() => ui(page, () => window.__game.state.zombie.archers.length)).toBe(1);
  const [id] = await archerIds(page);
  await roster(page, id).click();
  await page.locator('#zombie-info [data-action="personnel"][data-value="dismiss"]').click();
  await expect(page.locator('#zombie-modal')).toContainText('Dismiss 1 soldier?');
  await action(page, 'personnelConfirm').click();
  await expect.poll(counts).toEqual({ reserve: start.reserve - 3, deployed: 0, civilians: start.civilians + 2 });
  await expect(roster(page, id)).toHaveCount(0);
  await expect(page.locator('#zombie-side')).toContainText(`Keep Garrison: ${start.reserve - 3} soldiers`);
});

test('demolition drag follows turns, previews refund and cancels on right click', async ({ page }) => {
  await startZombie(page, { pieces: [['wall', 24, 27], ['wall', 25, 27], ['wall', 26, 27], ['wall', 26, 28], ['wall', 26, 29]] });
  await page.locator('#zombie-management [data-tool="demolish"]').click();
  const a = await tilePoint(page, 24, 27), b = await tilePoint(page, 26, 27), c = await tilePoint(page, 26, 29);
  const salvage = await ui(page, () => window.__game.state.salvage);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.move(c.x, c.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toMatch(/5 pieces.*\+35 salvage/);
  expect(await ui(page, () => window.__zombieUi.previewCells.filter(p => p.ok).length)).toBe(5);
  await page.mouse.click(c.x, c.y, { button: 'right' });
  await page.mouse.up();
  expect(await ui(page, () => window.__game.state.salvage)).toBe(salvage);
  expect(await structures(page)).toHaveLength(5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.move(c.x, c.y);
  await page.mouse.up();
  await expect.poll(async () => (await structures(page)).length).toBe(0);
  expect(await ui(page, () => window.__game.state.salvage)).toBe(salvage + 35);
});

test('an unaffordable build preview is distinct and does not spend salvage', async ({ page }) => {
  await startZombie(page);
  // A low-salvage preparation fixture exercises the otherwise expensive edge case.
  await page.evaluate(() => { window.__game.state.salvage = 0; });
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  const point = await tilePoint(page, 24, 27);
  await page.mouse.move(point.x, point.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.previewCells.some(p => p.unaffordable))).toBe(true);
  await page.mouse.click(point.x, point.y);
  expect(await ui(page, () => window.__game.state.salvage)).toBe(0);
  expect(await structures(page)).toHaveLength(0);
});

test('settlement: instant buildings, Economy worker steppers, view persistence and Logistics overlay', async ({ page }) => {
  await startZombie(page);
  await sideTab(page, 'economy').click();
  const before = await ui(page, () => window.__game.state.salvage);
  for (const [tool, x, y] of [['farm', 27, 35], ['house', 35, 31], ['granary', 35, 35]]) {
    await page.locator(`#zombie-palette [data-tool="${tool}"]`).click();
    await clickTile(page, x, y);
  }
  expect(await ui(page, () => window.__game.state.salvage)).toBe(before - 125);
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.filter(s => s.building != null).length)).toBe(24);
  await page.keyboard.press('Escape');
  const [soldier] = await archerIds(page);
  await sideTab(page, 'garrison').click();
  await roster(page, soldier).click();
  const cam = await camera(page);
  await sideTab(page, 'economy').click();
  expect(await camera(page)).toEqual(cam);
  expect(await selected(page)).toEqual([soldier]);
  const farm = await ui(page, () => window.__game.state.zombie.structures.find(s => s.type === 'farm').building);
  // Worker overrides live in the farm's inspector; with no soldier selected a click inspects it.
  await page.keyboard.press('Escape');
  await clickTile(page, 27, 35);
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:1"]`).click();
  await expect.poll(() => ui(page, site => window.__game.state.zombie.civilians.filter(c => c.job === 'farm' && c.site === site).length, farm)).toBe(1);
  await page.locator(`[data-action="workers"][data-value="farm:${farm}:2"]`).click();
  await expect.poll(() => ui(page, site => window.__game.state.zombie.civilians.filter(c => c.job === 'farm' && c.site === site).length, farm)).toBe(2);
  const overlay = page.locator('[data-action="economyOverlay"][data-value="logistics"]');
  await overlay.click();
  await expect(overlay).toHaveAttribute('aria-pressed', 'true');
  await overlay.click();
  await expect(overlay).toHaveAttribute('aria-pressed', 'false');
  await sideTab(page, 'build').click();
  expect(await camera(page)).toEqual(cam);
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
  for (const name of ['salvage', 'food', 'population']) {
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
    await expect(page.locator('#zombie-resource-details')).toContainText(name === 'food' ? /harvest|stores/i : name === 'population' ? /civilians|housing/i : /salvage/i);
    await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
  }
  expect(await structures(page)).toHaveLength(0);
  await expect(page.locator('[data-value="work"], [data-action="approveAll"], [data-action="approveProject"], [data-value="construction"]')).toHaveCount(0);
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
  for (const [tool, x, y] of [['gate', 31, 36], ['farm', 27, 40], ['house', 34, 40], ['granary', 32, 40]]) {
    if (tool === 'farm') await sideTab(page, 'economy').click();
    await page.locator(`#zombie-palette [data-tool="${tool}"]`).click();
    await clickTile(page, x, y);
  }
  // Construction is instant (DESIGN_DECISIONS 2026-12-16): each click builds.
  const built = await ui(page, () => [...new Set(window.__game.state.zombie.structures.filter(s => s.type !== 'wall').map(s => s.type))]);
  expect(built).toEqual(['gate', 'farm', 'house', 'granary']);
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
  // A build tool was still active, so the horde did not switch tabs.
  await page.keyboard.press('Escape');
  await sideTab(page, 'garrison').click();
  const [soldier] = await archerIds(page);
  await roster(page, soldier).click();
  expect(await selected(page)).toEqual([soldier]);
  await page.keyboard.press('e');
  await clickTile(page, 31, 38);
  await expect.poll(() => ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).route?.length ?? 0, soldier)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('horde arrival: the layout and camera do not move and the controls stay', async ({ page }) => {
  await startZombie(page);
  const prepCamera = await camera(page);
  const box = () => canvas(page).evaluate(el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
  const before = await box();
  await startSiege(page);
  await expect.poll(box).toEqual(before);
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
    // Target priority is a basic command now, so its select can come first.
    const condition = command.locator('#zombie-condition-type select');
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
  expect(await ui(page, () => window.__game.api.zombie.pauseState().manual)).toBe(true);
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

test('scuttle connector: one tool converts standard and high walls by drag, labels the result, and detonates', async ({ page }) => {
  const pieces = [[24, 36], [25, 36], [26, 36]].map(([x, y]) => ['wall', x, y])
    .concat([[27, 36], [28, 36], [29, 36]].map(([x, y]) => ['highwall', x, y]));
  await startZombie(page, { siegeIndex: 6, pieces });
  await page.locator('#zombie-palette [data-tool="connector"]').click();
  const tile = await tilePoint(page, 28, 36);
  await page.mouse.move(tile.x, tile.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toBe('High connector · height 3 · converts high wall · 20 salvage');
  await page.screenshot({ path: test.info().outputPath('connector-hover.png') });
  const salvage = await ui(page, () => window.__game.state.salvage);
  await dragTiles(page, [25, 36], [30, 36], async () => {
    await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toBe('3 connectors + 3 high · 130 salvage');
    await page.screenshot({ path: test.info().outputPath('connector-drag.png') });
  });
  await expect.poll(() => ui(page, () => window.__game.state.salvage)).toBe(salvage - 130);
  const row = (await structures(page)).filter(s => s.y === 36).sort((a, b) => a.x - b.x).map(s => s.type);
  expect(row).toEqual(['wall', 'connector', 'connector', 'highconnector', 'highconnector', 'highconnector', 'connector']);
  await page.screenshot({ path: test.info().outputPath('connector-built.png') });
  await startSiege(page); await pauseSiege(page);
  // The build tool stays active through a horde's arrival: drop it to inspect.
  await page.keyboard.press('Escape');
  await clickTile(page, 28, 36);
  await expect(page.locator('#zombie-info')).toContainText('High scuttle connector');
  await page.keyboard.press('x');
  await expect.poll(() => ui(page, () => window.__game.state.zombie.structures.find(s => s.x === 28 && s.y === 36).fuse)).not.toBeUndefined();
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('a touch tap builds and charges salvage', async ({ page }) => {
    await startZombie(page);
    const salvage = await ui(page, () => window.__game.state.salvage);
    await page.locator('#zombie-palette [data-tool="wall"]').tap();
    const point = await tilePoint(page, 27, 36);
    await page.touchscreen.tap(point.x, point.y);
    await expect.poll(async () => (await structures(page)).length).toBe(1);
    const [wall] = await structures(page);
    expect([wall.x, wall.y]).toEqual([27, 36]);
    expect(await ui(page, () => window.__game.state.salvage)).toBe(salvage - 10);
  });
  test('a tap selects a soldier and a pinch zooms without issuing an order', async ({ page }) => {
    await startZombie(page);
    await startSiege(page);
    await pauseSiege(page);
    const [a] = await archerIds(page);
    await roster(page, a).tap();
    expect(await selected(page)).toEqual([a]);
    const zoom = (await camera(page)).zoom;
    const routeBefore = await ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).route ?? null, a);
    const rect = await canvas(page).boundingBox();
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
    // Two real touch points spread apart (browser-generated pointer events).
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
    await touch('touchStart', 30);
    for (let d = 45; d <= 120; d += 15) await touch('touchMove', d);
    await touch('touchEnd', 120);
    await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(zoom);
    // Soldiers may still be walking to their posts (SPEC §16.31): the pinch must not change their route.
    expect(await ui(page, id => window.__game.state.zombie.archers.find(x => x.id === id).route ?? null, a)).toEqual(routeBefore);
    expect(await selected(page)).toEqual([a]);
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('interface transitions are off', async ({ page }) => {
    await startZombie(page);
    const duration = await page.locator('#zombie-phase-actions [data-action="pause"]').evaluate(el => getComputedStyle(el).transitionDuration);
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
    expect(await hordeActive(page)).toBe(true);
  });
}

test('new game: the title New button starts with one House and one Farm, placed differently each game', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()); });
  await page.goto('/');
  await page.waitForFunction(() => window.__game && window.__zombieUi, null, { timeout: 10_000 });
  const settlement = () => ui(page, () => {
    const { state } = window.__game, z = state.zombie, groups = new Map();
    for (const s of z.structures) if (s.building != null && s.type !== 'salvagebuilding') groups.set(s.building, [...(groups.get(s.building) ?? []), s]);
    return { salvage: state.salvage, total: z.structures.filter(s => s.type !== 'salvagebuilding').length,
      buildings: [...groups.values()].map(p => ({ type: p[0].type, x: Math.min(...p.map(s => s.x)), y: Math.min(...p.map(s => s.y)), whole: p.length === (p[0].type === 'farm' ? 16 : 4) && p.every(s => s.hp === s.maxHp) })) };
  });
  const layouts = [];
  for (let i = 0; i < 3; i++) {
    if (i) await ui(page, () => { window.__game.api.returnToTitle(); window.__zombieUi.refresh?.(); });
    await page.locator('[data-action="stageZombie"]').click();
    await expect.poll(() => ui(page, () => window.__game.state.stageId)).toBe('zombie');
    const s = await settlement();
    expect(s.salvage).toBe(1500);
    expect(s.total).toBe(20);
    expect(s.buildings.map(b => b.type).sort()).toEqual(['farm', 'house']);
    expect(s.buildings.every(b => b.whole)).toBe(true);
    layouts.push(JSON.stringify(s.buildings));
  }
  expect(new Set(layouts).size, 'three New games, three settlements').toBeGreaterThan(1);
  await expect(canvas(page)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('new-game-settlement.png') });
  expect(errors).toEqual([]);
});

test('walkway: the palette tool drags a raised deck that leaves the ground open, and battle renders it', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await startZombie(page, { siegeIndex: 3 });
  await page.locator('#zombie-palette [data-tool="walkway"]').click();
  await expect(page.locator('#zombie-info')).toContainText(/Walkway[\s\S]*6 salvage per tile/);
  const before = await ui(page, () => window.__game.state.salvage);
  await dragTiles(page, [24, 27], [28, 27], async () => {
    await expect(page.locator('#zombie-status')).toContainText(/5 valid tiles.*30 salvage/);
  });
  await expect.poll(() => ui(page, () => window.__game.state.salvage)).toBe(before - 30);
  const built = await ui(page, async () => {
    const { graph } = await import('/src/sim/zombie/graph.js');
    const nav = graph(window.__game.state);
    return window.__game.state.zombie.structures.filter(s => s.type === 'walkway').map(s => ({ x: s.x, walk: nav.walk[s.y * 64 + s.x], deck: nav.deckHeight[s.y * 64 + s.x] }));
  });
  expect(built).toEqual([24, 25, 26, 27, 28].map(x => ({ x, walk: 1, deck: 2 })));
  await page.keyboard.press('Escape');
  await clickTile(page, 26, 27);
  await expect(page.locator('#zombie-info')).toContainText(/Walkway[\s\S]*Raised deck/);
  await page.keyboard.press('Escape');
  await startSiege(page);
  await expect.poll(() => hordeActive(page)).toBe(true);
  expect(errors).toEqual([]);
});

test('clearance: real Shift line and rectangle gestures designate rubble, and the crew stepper changes its target', async ({ page }) => {
  await startZombie(page);
  const fixture = await page.evaluate(() => {
    const api = window.__game.api.zombie;
    const entered = api.debugEnter();
    if (!entered.ok) return entered.reason;
    for (let y = 36; y <= 38; y++) for (let x = 27; x <= 30; x++) if (!api.rubbleInfo(x, y).rubble) api.toggleRubble(x, y);
    window.__zombieUi.update(0);
    return null;
  });
  expect(fixture, 'HARNESS_PRECONDITION_FAILED: clearance fixture').toBeNull();
  await sideTab(page, 'economy').click();
  await page.locator('[data-tool="clearance"]').click();
  // SPEC §16.31: Shift+drag marks a line, a plain drag a rectangle.
  await page.keyboard.down('Shift');
  try {
    await dragTiles(page, [27, 36], [30, 36], async () => {
      await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toContain('Clear 4 tiles');
    });
  } finally { await page.keyboard.up('Shift'); }
  const designated = () => ui(page, () => Object.keys(window.__game.state.zombie.clearance).map(Number).sort((a, b) => a - b));
  const line = [27, 28, 29, 30].map(x => 36 * 64 + x);
  await expect.poll(designated).toEqual(line);
  await dragTiles(page, [27, 37], [29, 38], async () => {
    await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toContain('+12 salvage');
  });
  const rectangle = [37, 38].flatMap(y => [27, 28, 29].map(x => y * 64 + x));
  await expect.poll(designated).toEqual([...line, ...rectangle]);
  const before = await ui(page, () => window.__game.state.zombie.clearCrew);
  await page.locator(`[data-action="clearCrew"][data-value="${before - 1}"]`).click();
  await expect.poll(() => ui(page, () => window.__game.state.zombie.clearCrew)).toBe(before - 1);
});

test('rubble construction: the wall ghost and cursor explain the refusal', async ({ page }) => {
  await startZombie(page);
  await page.evaluate(() => {
    const api = window.__game.api.zombie;
    api.debugEnter();
    if (!api.rubbleInfo(27, 36).rubble) api.toggleRubble(27, 36);
    window.__zombieUi.update(0);
  });
  await page.locator('#zombie-palette [data-tool="wall"]').click();
  const point = await tilePoint(page, 27, 36);
  await page.mouse.move(point.x, point.y);
  await expect.poll(() => ui(page, () => window.__zombieUi.cursorLabel)).toContain('Rubble: clear it first');
  await expect(page.locator('#zombie-status')).toContainText('Rubble: clear it first');
  expect(await ui(page, () => window.__zombieUi.previewCells[0])).toMatchObject({ ok: false, reason: 'Rubble: clear it first' });
});

test('fog: debug toggle changes the rendered flag and hidden zombies stay out of DOM readouts', async ({ page }) => {
  await startZombie(page);
  await canvas(page).focus();
  await page.keyboard.press('i');
  await page.locator('[data-debug="enter"]').click();
  await expect(canvas(page)).toHaveAttribute('data-fog-enabled', 'true');
  await page.locator('[data-debug="fog"]').click();
  await expect(canvas(page)).toHaveAttribute('data-fog-enabled', 'false');
  await page.locator('[data-debug="fog"]').click();
  await expect(canvas(page)).toHaveAttribute('data-fog-enabled', 'true');
  await canvas(page).focus();
  await page.keyboard.press('i');
  await startSiege(page);
  await pauseSiege(page);
  const hidden = await page.evaluate(async () => {
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { visibility, visibleZombies } = await import('/src/sim/zombie/fog.js');
    const state = window.__game.state;
    const zombie = spawnZombie(state, { x: 2, y: 2, kind: 'brute' });
    Object.assign(zombie, { x: 2.5, y: 2.5, id: 987654, speed: 0 });
    const ui = window.__zombieUi;
    ui.debug.toggle(true); ui.debug.inspect(zombie.id); ui.refresh();
    return { visibility: visibility(state, zombie.x, zombie.y), listed: visibleZombies(state).some(z => z.id === zombie.id) };
  });
  expect(hidden.visibility, 'HARNESS_PRECONDITION_FAILED: zombie is outside vision').toBeLessThan(2);
  expect(hidden.listed).toBe(false);
  await expect(page.locator('#zombie-debug-zombie')).not.toContainText(/Brute 987654|Position[\s\S]*2, 2/);
  await expect(page.locator('body')).not.toContainText('987654');
  const visibleCount = await ui(page, async () => {
    const { visibleZombies } = await import('/src/sim/zombie/fog.js');
    return visibleZombies(window.__game.state).length;
  });
  const horde = page.locator('#zombie-resources .resource').filter({ hasText: 'Visible horde' });
  await expect(horde.locator('strong')).toHaveText(String(visibleCount));
});

// SPEC §16.31: civilians are clicked on their drawn figure, the click pauses
// preparation, and a Move order targets the next clicked tile.
test('civilians: a real click selects a civilian, pauses preparation and a Move order takes the next tile', async ({ page }) => {
  await startZombie(page);
  const person = await page.evaluate(() => {
    const game = window.__game, ui = window.__zombieUi;
    // A seeded settlement: farmers walk out to the field, away from soldiers.
    game.api.selectStage('zombie', { settlementSeed: 1 });
    game.api.zombie.prepTick(6);
    const z = game.state.zombie, k = z.keep;
    const clear = p => z.archers.every(a => Math.hypot(a.x - p.x, a.y - p.y) > 2) && z.civilians.every(o => o === p || o.sheltered || !Number.isFinite(o.x) || Math.hypot(o.x - p.x, o.y - p.y) > 1);
    const c = z.civilians.find(p => p.alive !== false && !p.sheltered && Number.isFinite(p.x) && (p.layer ?? 0) === 0 && clear(p));
    if (!c) return null;
    // Hold it still for the click: open the menu-free manual pause.
    game.api.zombie.pause();
    ui.camera.zoom = 2; ui.centerOn({ x: c.x, y: c.y }); ui.setSideTab('build'); ui.refresh();
    return { id: c.id, x: c.x, y: c.y, target: { x: k.x + 1, y: k.y + k.h + 2 } };
  });
  expect(person, 'HARNESS_PRECONDITION_FAILED: a civilian stands outside').not.toBeNull();
  const point = await canvas(page).evaluate((element, { x, y }) => {
    const { camera } = window.__zombieUi, rect = element.getBoundingClientRect();
    return { x: rect.left + (x * 20 - camera.x) * camera.zoom * rect.width / element.width, y: rect.top + (y * 20 - 5 - camera.y) * camera.zoom * rect.height / element.height };
  }, person);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => readState(page, () => window.__zombieUi.selectedCivilianId)).toBe(person.id);
  await expect(page.locator('#zombie-info')).toContainText(`Civilian #${person.id}`);
  // A selection never holds the clock any more (SPEC §16.33): the manual
  // pause is the only thing stopping time, and it survives the selection.
  await expect.poll(() => readState(page, () => window.__game.api.zombie.pauseState().reasons)).toEqual(['manual']);
  await page.evaluate(() => window.__game.api.zombie.pause()); // release the manual pause
  await expect.poll(() => readState(page, () => window.__game.api.zombie.pauseState().paused)).toBe(false);
  // Direct control (SPEC §16.45): with the civilian selected, the next click
  // on open ground is the Move order.
  await clickTile(page, person.target.x, person.target.y);
  await expect.poll(() => readState(page, id => window.__game.state.zombie.civilians.find(c => c.id === id).order?.kind, person.id)).toBe('move');
  await page.keyboard.press('Escape');
  await expect.poll(() => readState(page, () => window.__zombieUi.selectedCivilianId)).toBeNull();
  // The Economy tab the selection opened does not pause either.
  await expect.poll(() => readState(page, () => window.__game.api.zombie.pauseState().reasons)).toEqual([]);
});

// SPEC §16.33: preparation runs in real time; only the player's Pause stops
// it, and opening or closing the menu never resumes a manual pause.
test('horde countdown: tools, tabs and selections never pause; the manual pause survives the menu', async ({ page }) => {
  await startZombie(page);
  const remaining = () => readState(page, () => window.__game.state.zombie.horde.countdown);
  const reasons = () => readState(page, () => window.__game.api.zombie.pauseState().reasons);
  await page.evaluate(() => { const ui = window.__zombieUi; ui.tool = 'wall'; ui.setSideTab('economy'); ui.refresh(); });
  const start = await remaining();
  await expect.poll(remaining).toBeLessThan(start - 0.3);
  expect(await reasons(), 'a build tool and the Economy tab do not pause').toEqual([]);
  await page.evaluate(() => { const ui = window.__zombieUi; ui.setSideTab('garrison'); ui.tool = 'select'; ui.refresh(); });
  await action(page, 'pause').click();
  await expect(action(page, 'pause')).toHaveText(/Resume/);
  const held = await remaining();
  await page.keyboard.press('Escape');
  await expect.poll(() => readState(page, () => window.__zombieUi.menuOpen)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => readState(page, () => window.__zombieUi.menuOpen)).toBe(false);
  await page.waitForTimeout(500);
  expect(await reasons(), 'closing the menu leaves the manual pause').toEqual(['manual']);
  expect(await remaining()).toBe(held);
  await action(page, 'pause').click();
  await expect.poll(remaining).toBeLessThan(held);
});
