import { expect, test } from '@playwright/test';
import { action, pauseSiege, pollPrecondition, precondition, readState, startZombie } from './helpers.js';

const tactical = page => page.locator('#zombie-tactical-switch');
const commander = page => page.locator('#zombie-commander-switch');
const choice = (page, value) => page.locator(`input[name="zombie-perspective"][value="${value}"]`);
const view = page => readState(page, () => window.__commander.perspective);
const pose = page => readState(page, () => window.__commander.pose());
const stats = page => readState(page, () => window.__commander.stats());
const clock = page => readState(page, () => window.__game.state.time);
const paused = page => readState(page, () => window.__game.api.zombie.pauseState().manual);
const snapshot = page => readState(page, () => {
  const { time, tick, salvage, zombie: z } = window.__game.state;
  return { time, tick, salvage, food: z.keep.food, archers: z.archers, reserve: z.reserve,
    civilians: z.civilians, zombies: z.zombies, reasons: window.__game.api.zombie.pauseState().reasons };
});

async function expectCommander(page) {
  await expect.poll(() => readState(page, () => ({
    view: window.__commander.perspective, ready: window.__commander.ready, failed: window.__commander.failed,
  }))).toEqual({ view: 'commander', ready: true, failed: false });
  await expect(tactical(page)).toBeVisible();
}

async function expectTactical(page) {
  await expect.poll(() => view(page)).toBe('tactical');
  await expect(commander(page)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  expect(await readState(page, () => window.__frameErrors ?? [])).toEqual([]);
});

test('both views share the clock, units, resources and manual pause', async ({ page }) => {
  await startZombie(page);
  await precondition(commander(page), 'Commander is available on the live tactical bar').toBeEnabled();
  await pauseSiege(page);
  const before = await snapshot(page);
  precondition(before.archers.length, 'the fixture has deployed soldiers').toBeGreaterThan(0);
  await page.keyboard.press('Tab');
  await expectCommander(page);
  expect(await snapshot(page)).toEqual(before);
  await tactical(page).click();
  await expectTactical(page);
  expect(await snapshot(page)).toEqual(before);

  await commander(page).click();
  await expectCommander(page);
  const pause = page.locator('#zombie-commander-pause');
  await expect(pause).toContainText('Resume');
  await pause.click();
  await expect.poll(() => paused(page)).toBe(false);
  await expect.poll(() => clock(page)).toBeGreaterThan(before.time);
  for (const speed of [2, 4, 1]) {
    await page.keyboard.press(String(speed));
    await expect.poll(() => readState(page, () => window.__game.state.speed)).toBe(speed);
  }
  await page.keyboard.press('p');
  await expect.poll(() => paused(page)).toBe(true);
  const stopped = await snapshot(page);
  await page.keyboard.press('Tab');
  await expectTactical(page);
  expect(await snapshot(page)).toEqual(stopped);
  await page.keyboard.press('p');
  await expect.poll(() => clock(page)).toBeGreaterThan(stopped.time);
  await page.keyboard.press('Tab');
  await expectCommander(page);
  expect(await paused(page)).toBe(false);
  const running = await clock(page);
  await page.keyboard.press('Tab');
  await expectTactical(page);
  await expect.poll(() => clock(page)).toBeGreaterThan(running);
});

test('roof movement, look, menu and ten round trips retain one renderer and the same pose', async ({ page }) => {
  await startZombie(page);
  await pauseSiege(page);
  await precondition(commander(page), 'the tactical view offers Commander').toBeEnabled();
  await commander(page).click();
  await expectCommander(page);
  const spawn = await pose(page);
  precondition(spawn, 'a rooftop camera is ready').toBeTruthy();
  const camera = () => readState(page, () => ({ ...window.__zombieUi.camera }));
  const map = await camera();
  await page.keyboard.down('w');
  try {
    await expect.poll(async () => (await pose(page)).y).toBeGreaterThan(spawn.y);
  } finally {
    await page.keyboard.up('w');
  }
  expect(await camera()).toEqual(map);
  const canvas = page.locator('#zombie-commander canvas');
  await precondition(canvas, 'the WebGL canvas is visible').toBeVisible();
  await canvas.click();
  const locked = () => readState(page, () => document.pointerLockElement === document.querySelector('#zombie-commander canvas'));
  await pollPrecondition(locked, 'the browser granted pointer lock').toBe(true);
  await canvas.evaluate(el => el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 60, movementY: 40 })));
  await expect.poll(async () => (await pose(page)).yaw).not.toBe(spawn.yaw);
  await page.keyboard.press('Tab');
  await expectTactical(page);
  await expect.poll(locked).toBe(false);
  const saved = await pose(page);
  await commander(page).click();
  await expectCommander(page);
  expect(await pose(page)).toEqual(saved);
  await page.keyboard.press('Escape');
  const menu = page.locator('#zombie-menu');
  await expect(menu).toBeVisible();
  const slider = menu.locator('input[type="range"]');
  await precondition(slider, 'mouse sensitivity is adjustable in the menu').toBeVisible();
  await slider.focus();
  const oldSensitivity = await slider.inputValue();
  await page.keyboard.press('ArrowRight');
  await expect(slider).not.toHaveValue(oldSensitivity);
  const sensitivity = await slider.inputValue();
  expect(await readState(page, () => localStorage.getItem('canyonKeep.commander.sensitivity'))).toBe(sensitivity);
  await page.keyboard.press('Tab');
  expect(await view(page)).toBe('commander');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.keyboard.press('Shift+Tab');
  expect(await view(page)).toBe('commander');
  await page.keyboard.press('k');
  await expect.poll(() => pose(page)).toEqual(spawn);
  await pollPrecondition(async () => (await stats(page)).geometries, 'static meshes have rendered').toBeGreaterThan(0);
  const initial = await stats(page);
  expect(initial).toMatchObject({ renderers: 1, listeners: expect.any(Number), programs: expect.any(Number), textures: expect.any(Number) });
  for (let i = 0; i < 10; i++) {
    await tactical(page).click();
    await expectTactical(page);
    await commander(page).click();
    await expectCommander(page);
    expect(await pose(page)).toEqual(spawn);
    expect(await stats(page)).toEqual(initial);
  }
});

for (const width of [1280, 1366]) {
  test(`tactical switching fits the ${width}px HUD and leaves Shift+Tab available`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 768 });
    await startZombie(page);
    await precondition(commander(page), 'the live game has a switch button').toBeVisible();
    await expect(commander(page)).toBeInViewport({ ratio: 1 });
    const fits = await page.locator('.zombie-hud').evaluate(bar => {
      const switchButton = bar.querySelector('#zombie-commander-switch').getBoundingClientRect();
      const menu = bar.querySelector('[data-action="menu"]').getBoundingClientRect();
      return bar.scrollWidth <= bar.clientWidth && switchButton.right <= menu.left;
    });
    expect(fits).toBe(true);
    await commander(page).focus();
    await page.keyboard.press('Shift+Tab');
    expect(await view(page)).toBe('tactical');
    await expect(commander(page)).not.toBeFocused();
  });
}

test('forced initialization failure leaves the tactical campaign playable', async ({ page }) => {
  await page.goto('/?no3d=1');
  await precondition(action(page, 'stageZombie'), 'the New campaign button is available').toBeVisible();
  await action(page, 'stageZombie').click();
  await pollPrecondition(() => readState(page, () => window.__zombieUi.lastPhase), 'the campaign is live').toBe('live');
  await precondition(commander(page), 'Commander is offered before the forced failure').toBeEnabled();
  await commander(page).click();
  await expect.poll(() => readState(page, () => window.__commander.failed)).toBe(true);
  await expectTactical(page);
  await expect(commander(page)).toBeDisabled();
  const reason = await readState(page, () => window.__commander.reason);
  expect(reason).toBeTruthy();
  await expect(commander(page)).toHaveAttribute('title', /\S/);
  expect(await readState(page, () => window.__zombieUi.message)).toMatch(/3D|Commander|WebGL/i);
  const before = await clock(page);
  await expect.poll(() => clock(page)).toBeGreaterThan(before);
  await pauseSiege(page);
  await page.keyboard.press('Escape');
  await precondition(page.locator('#zombie-menu'), 'the tactical menu opened').toBeVisible();
  await page.locator('#zombie-menu [data-action="title"]').click();
  await expect(choice(page, 'commander')).toBeDisabled();
});

test('the remembered title choice applies to New, Continue and Debug sandbox', async ({ page }) => {
  await page.goto('/');
  await precondition(choice(page, 'tactical'), 'the title card has loaded').toBeAttached();
  await expect(choice(page, 'tactical')).toBeChecked();
  await precondition(choice(page, 'commander'), 'WebGL is available').toBeEnabled();
  await page.locator('label:has(input[name="zombie-perspective"][value="commander"])').click();
  await expect(choice(page, 'commander')).toBeChecked();
  expect(await readState(page, () => localStorage.getItem('canyonKeep.zombie.perspective'))).toBe('commander');
  for (const name of ['stageZombie', 'continueZombie', 'debugZombie']) {
    await page.reload();
    await expect(choice(page, 'commander')).toBeChecked();
    await precondition(action(page, name), `the title card offers ${name}`).toBeVisible();
    await action(page, name).click();
    await expectCommander(page);
    await page.keyboard.press('Escape');
    await precondition(page.locator('#zombie-menu'), 'the Commander menu opened').toBeVisible();
    await page.locator('#zombie-menu [data-action="title"]').click();
    await precondition(action(page, 'stageZombie'), 'the title card returned').toBeVisible();
  }
});
