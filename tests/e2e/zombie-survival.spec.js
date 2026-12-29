import { expect, test } from '@playwright/test';
import { action, canvas, clickTile, pollPrecondition, precondition, readState } from './helpers.js';
import {
  defeat, encounter, group, inspect, inspection, openTitle, place, player, prompt,
  ready, recruit, restart, sandbox, startSurvival, swing, use
} from './zombie-survival-helpers.js';

const view = page => readState(page, () => window.__survival.view);
const stock = page => readState(page, () => ({
  salvage: window.__game.state.salvage, food: window.__game.state.zombie.keep.food
}));

test.afterEach(async ({ page }) => {
  expect(await readState(page, () => window.__frameErrors ?? [])).toEqual([]);
});

test('the title opens on the refuge roof and the camera follows WASD across both views', async ({ page }) => {
  await startSurvival(page);
  const opening = await player(page);
  const roof = await readState(page, () => window.__game.state.zombie.candidates[0].hatch.node);
  expect(opening).toMatchObject({ node: roof, layer: 1, alive: true, weapon: 'crowbar' });
  expect(await readState(page, () => ({
    fortress: window.__survival.fortressDrawn, weapon: window.__survival.viewmodelVisible,
    objectives: window.__survival.objectives
  }))).toEqual({ fortress: false, weapon: true, objectives: 'Find supplies' });
  await expect(page.locator('.survival-hud [data-objective]')).toHaveText('Find supplies');
  for (const [key, axis, sign] of [['w', 'y', 1], ['a', 'x', 1], ['s', 'y', -1], ['d', 'x', -1]]) {
    const before = await player(page);
    await page.keyboard.down(key);
    try {
      await expect.poll(async () => sign * ((await player(page))[axis] - before[axis])).toBeGreaterThan(.1);
      await expect.poll(() => readState(page, ({ axis, sign, start }) => {
        const { camera, player } = window.__survival;
        return sign * (camera[axis] - start) > .05 && Math.hypot(camera.x - player.x, camera.y - player.y) < .15;
      }, { axis, sign, start: before[axis] })).toBe(true);
    } finally {
      await page.keyboard.up(key);
    }
  }
  await page.keyboard.press('p');
  await pollPrecondition(() => readState(page, () => window.__game.api.zombie.pauseState().manual),
    'the player is paused for the round trip').toBe(true);
  const before = await player(page);
  await page.keyboard.press('Tab');
  await expect.poll(() => view(page)).toBe('tactical');
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator('#zombie-survival-objectives')).toHaveText('Find supplies');
  await expect.poll(() => readState(page, () => window.__survival.marker)).toMatchObject({
    tileX: Math.floor(before.x), tileY: Math.floor(before.y), yaw: before.yaw, layer: before.layer
  });
  expect(await player(page)).toEqual(before);
  expect(await readState(page, () => window.__survival.viewmodelVisible)).toBe(false);
  await page.keyboard.press('Tab');
  await expect.poll(() => view(page)).toBe('first-person');
  expect(await player(page)).toEqual(before);
  await expect.poll(() => readState(page, () => window.__survival.camera)).toMatchObject({
    x: before.x, y: before.y, yaw: before.yaw, pitch: before.pitch, node: before.node
  });
});

test('three crowbar clicks kill a shambler', async ({ page }) => {
  const id = await encounter(page);
  for (const hp of [23, 10, 0]) {
    await swing(page, id);
    await expect.poll(() => readState(page, id =>
      window.__game.state.zombie.zombies.find(z => z.id === id)?.hp ?? 0, id)).toBe(hp);
  }
  await expect.poll(() => readState(page, id => window.__commander.zombieIds().includes(id), id)).toBe(false);
});

test('holding E fills the shared carry limit and delivering transfers the contents to stock', async ({ page }) => {
  await sandbox(page);
  const caches = await readState(page, () => {
    const { caches, survivors } = window.__game.state.zombie;
    return caches.filter(c => survivors.every(g => Math.hypot(c.x + .5 - g.x, c.y + .5 - g.y) > 1.5))
      .sort((a, b) => b.amount - a.amount).slice(0, 2);
  });
  precondition(caches.reduce((total, c) => total + c.amount, 0), 'reachable caches can fill the pack')
    .toBeGreaterThanOrEqual(30);
  let total = 0;
  for (const cache of caches) {
    await place(page, cache.y * 64 + cache.x);
    await prompt(page, 'search', /search/i);
    total = Math.min(30, total + cache.amount);
    await use(page, async () => {
      const { carry } = await player(page);
      return carry.food + carry.salvage === total;
    });
  }
  const { carry } = await player(page);
  expect(carry.food + carry.salvage).toBe(30);
  const before = await stock(page);
  const door = await readState(page, () => window.__game.state.zombie.candidates[0].door.node);
  await place(page, door);
  await prompt(page, 'deliver', /deliver/i);
  await use(page, async () => {
    const { carry } = await player(page);
    return carry.food + carry.salvage === 0;
  });
  expect(await stock(page)).toEqual({ food: before.food + carry.food, salvage: before.salvage + carry.salvage });
  await expect.poll(() => readState(page, () => window.__survival.prompt)).toMatch(/ascend/i);
});

test('contact, release and escort the first group to the refuge', async ({ page }) => {
  await sandbox(page);
  const first = await recruit(page);
  const door = await readState(page, () => window.__game.state.zombie.candidates[0].door.node);
  await place(page, door);
  await pollPrecondition(async () => (await group(page)).work?.path?.length, 'followers have a route home')
    .toBeGreaterThan(1);
  await readState(page, () => window.__game.api.zombie.step(25));
  await expect.poll(async () => (await group(page)).state).toBe('joined');
  expect(await readState(page, () => window.__game.state.zombie.civilians.length)).toBe(first.size);
  expect(await readState(page, () => window.__game.state.zombie.survivors[1].state)).toBe('spotted');
  await expect.poll(() => readState(page, () => window.__survival.objectives)).toMatch(/inspect/i);
});

test('I and a Tactical click open the same headquarters inspection', async ({ page }) => {
  await sandbox(page);
  const choice = await inspect(page);
  await expect(inspection(page).locator('h2')).toHaveText(choice.name);
  const labels = { housing: 'Housing', storage: 'Storage', entrances: 'Entrances', windowPosts: 'Window posts', vision: 'Vision' };
  for (const [key, label] of Object.entries(labels)) {
    await expect(inspection(page)).toContainText(new RegExp(label + '\\s*[+−-]?' + Math.abs(choice.stats[key]), 'i'));
  }
  await expect(inspection(page)).toContainText(Math.round(choice.condition * 100) + '%');
  expect(await readState(page, id => window.__game.state.zombie.candidates.find(c => c.id === id).inspected, choice.id))
    .toBe(true);
  await page.locator('#zombie-inspection-close').click();
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting), 'the inspection is closed').toBeNull();
  await page.keyboard.press('Tab');
  await expect.poll(() => view(page)).toBe('tactical');
  await readState(page, c => window.__zombieUi.centerOn(c), choice);
  await pollPrecondition(() => readState(page, () => window.__survival.counts.candidates),
    'the Tactical map draws candidates').toBeGreaterThan(0);
  await clickTile(page, choice.x + 1, choice.y + 1);
  await expect(inspection(page)).toBeVisible();
  await expect.poll(() => readState(page, () => window.__survival.inspecting)).toBe(choice.id);
});

test('the defeat card restores the opening checkpoint', async ({ page }) => {
  const opening = await defeat(page);
  expect(await player(page)).toMatchObject({ hp: 0, alive: false });
  await restart(page).click();
  await expect.poll(() => readState(page, () => window.__game.state.phase)).toBe('live');
  await ready(page);
  expect(await player(page)).toMatchObject({ alive: true, hp: opening.maxHp, node: opening.node });
  await expect(restart(page)).toBeHidden();
});

test('Classic Siege keeps its fortress and Commander when a v13 save is resumed', async ({ page }) => {
  await openTitle(page);
  const classic = action(page, 'stageZombie');
  await precondition(classic, 'the title offers Classic Siege').toBeEnabled();
  await classic.click();
  await pollPrecondition(() => readState(page, () => window.__game.state.stageId), 'Classic Siege started').toBe('zombie');
  const snapshot = () => readState(page, () => {
    const { keep, player } = window.__game.state.zombie;
    return { x: keep.x, y: keep.y, player: !!player };
  });
  const keep = { x: 30, y: 30, player: false };
  expect(await snapshot()).toEqual(keep);
  await precondition(page.locator('#zombie-commander-switch'), 'Classic offers Commander').toBeEnabled();
  await page.keyboard.press('Tab');
  await expect.poll(() => readState(page, () => window.__commander.perspective)).toBe('commander');
  await expect.poll(() => readState(page, () => window.__commander.pose()?.node)).toBe(4096 + 32 * 64 + 31);
  const save = await readState(page, () => window.__game.api.zombie.saveZombie());
  precondition(save && JSON.parse(save).version, 'the fixture is a v13 save').toBe(13);
  await readState(page, () => window.__game.api.returnToTitle());
  await pollPrecondition(() => readState(page, () => window.__game.state.phase), 'the title is back').toBe('title');
  const result = await readState(page, save => window.__game.api.zombie.loadZombie(save), save);
  expect(result.ok).toBe(true);
  await expect.poll(snapshot).toEqual(keep);
  await expect.poll(() => readState(page, () => window.__game.state.phase)).toBe('live');
});
