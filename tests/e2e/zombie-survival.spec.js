import { expect, test } from '@playwright/test';
import { action, canvas, clickTile, pollPrecondition, precondition, readState } from './helpers.js';
import {
  calm, confirmDemolition, defeat, demolitionFixture, demolitionMap, encounter, group, inspect,
  inspection, openTitle, place, player, prompt, ready, recruit, restart, sandbox, startSurvival,
  swing, use, workDemolition
} from './zombie-survival-helpers.js';

const view = page => readState(page, () => window.__survival.view);
const stock = page => readState(page, () => ({
  salvage: window.__game.state.salvage, food: window.__game.state.zombie.keep.food
}));

test.afterEach(async ({ page }) => {
  expect(await readState(page, () => window.__frameErrors ?? [])).toEqual([]);
});

test('the title opens inside the refuge and the camera follows movement across both views', async ({ page }) => {
  await startSurvival(page);
  const save = await readState(page, () => window.__game.api.zombie.saveZombie());
  precondition(save, 'the opening campaign is eligible for saving').toBeTruthy();
  expect(JSON.parse(save).version).toBe(16);
  await pollPrecondition(async () => (await player(page)).layer, 'the opening player has a ground pose').toBe(0);
  const opening = await player(page);
  const { refugeId, door } = await readState(page, () => {
    const { city, keep } = window.__game.state.zombie;
    return { refugeId: city.refugeId, door: keep.door };
  });
  precondition(door, 'the refuge entrance exists').toBeTruthy();
  expect(opening).toMatchObject({ node: door.node, layer: 0, alive: true, weapon: 'crowbar' });
  expect(Math.cos(opening.yaw)).toBe(door.side === 'n' ? 1 : -1);
  await expect.poll(() => readState(page, () => window.__survival.counts.interiorIds ?? [])).toContain(refugeId);
  expect(await readState(page, () => ({
    fortress: window.__survival.fortressDrawn, weapon: window.__survival.viewmodelVisible,
    objectives: window.__survival.objectives
  }))).toEqual({ fortress: false, weapon: true, objectives: 'Find supplies' });
  await expect(page.locator('.survival-hud [data-objective]')).toHaveText('Find supplies');
  const forward = door.side === 'n' ? -1 : 1;
  // Map y points south: facing +y, A strafes toward +x (as before the city).
  for (const [key, axis, sign] of [['w', 'y', forward], ['s', 'y', -forward],
    ['a', 'x', forward], ['d', 'x', -forward]]) {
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
  const explored = () => readState(page, () => Array.from(window.__game.state.zombie.fog.explored));
  const fog = await explored();
  await page.keyboard.press('Tab');
  await pollPrecondition(() => view(page), 'the Tactical view is active').toBe('tactical');
  await precondition(canvas(page), 'the Tactical canvas is visible').toBeVisible();
  expect(await explored()).toEqual(fog);
  await expect(page.locator('#zombie-survival-objectives')).toHaveText('Find supplies');
  await expect.poll(() => readState(page, () => window.__survival.marker)).toMatchObject({
    tileX: Math.floor(before.x), tileY: Math.floor(before.y), yaw: before.yaw, layer: before.layer
  });
  expect(await player(page)).toEqual(before);
  expect(await readState(page, () => window.__survival.viewmodelVisible)).toBe(false);
  await page.keyboard.press('Tab');
  await pollPrecondition(() => view(page), 'the first-person view is active again').toBe('first-person');
  expect(await player(page)).toEqual(before);
  await expect.poll(() => readState(page, () => window.__survival.camera)).toMatchObject({
    x: before.x, y: before.y, yaw: before.yaw, pitch: before.pitch, node: before.node
  });
});

test('interiors stream in near the player and survive the hysteresis band', async ({ page }) => {
  await sandbox(page);
  const fixture = await readState(page, async () => {
    const { graph, centerOf, W } = await import('/src/sim/zombie/graph.js');
    const { state } = window.__game;
    const { city, player } = state.zombie;
    const b = city.buildings[city.refugeId - 1];
    const distance = ({ x, y }) => Math.hypot(Math.max(0, b.x - x, x - b.x - b.w),
      Math.max(0, b.y - y, y - b.y - b.h));
    const { walk } = graph(state);
    const street = (min, max) => walk.findIndex((free, node) => {
      if (!free || node >= W * W || !state.zombie.roads[node]) return false;
      const d = distance(centerOf(node));
      return d > min && d < max;
    });
    return { id: b.id, start: player.node, band: street(16, 18), far: street(23, 30) };
  });
  precondition(fixture.band, 'there is a street in the retention band').toBeGreaterThan(0);
  precondition(fixture.far, 'there is a street outside the disposal radius').toBeGreaterThan(0);
  const active = () => readState(page, () => window.__survival.counts.interiorIds ?? []);
  await pollPrecondition(active, 'the refuge interior is active at the start').toContain(fixture.id);
  await place(page, fixture.band);
  expect(await active()).toContain(fixture.id);
  await place(page, fixture.far);
  await expect.poll(active).not.toContain(fixture.id);
  await place(page, fixture.band);
  expect(await active()).not.toContain(fixture.id);
  await place(page, fixture.start);
  await expect.poll(active).toContain(fixture.id);
});

test('damaged doors and blocked stair flights explain what blocks the way', async ({ page }) => {
  await sandbox(page);
  await calm(page);
  const { doors, flight } = await readState(page, async () => {
    const { nodeAt } = await import('/src/sim/zombie/graph.js');
    const { city, zombies, rubble } = window.__game.state.zombie;
    const buildings = city.buildings.filter(b => b.claimable &&
      zombies.every(z => Math.hypot(z.x - b.x - b.w / 2, z.y - b.y - b.h / 2) > 8));
    const doors = buildings.flatMap(b => b.doors);
    // SPEC §21.4: a damaged building's blocked flight is rubble on its first tread.
    const blocked = city.buildings.filter(b => b.claimable && b.cores?.length).flatMap(b => b.storeys
      .filter(l => rubble[nodeAt(b.cores[0].up, l.level)])
      .map(l => ({ id: b.id, stand: nodeAt(b.cores[0].down, l.level) })));
    return { doors: ['jammed', 'blocked'].map(state => doors.find(d => d.state === state)), flight: blocked[0] };
  });
  for (const door of doors) {
    precondition(door, 'a damaged door is available').toBeTruthy();
    const yaw = { n: 0, e: Math.PI / 2, s: Math.PI, w: -Math.PI / 2 };
    await place(page, door.node, yaw[door.side]);
    const type = door.state === 'jammed' ? 'force' : 'blocked';
    await prompt(page, type, /jammed|collapsed/i);
    await expect(page.locator('.commander-prompt')).toContainText(
      type === 'force' ? /hold e.*crowbar.*3 s/i : door.reason);
    if (type === 'force') {
      await use(page, () => readState(page, ({ node, side }) => window.__game.state.zombie.city.buildings
        .flatMap(b => b.doors).find(d => d.node === node && d.side === side)?.state === 'open', door));
      await expect.poll(() => readState(page, () => window.__survival.prompt)).not.toMatch(/jammed/i);
    }
  }
  precondition(flight?.id, 'a damaged building has a blocked stair flight').toBeGreaterThan(0);
  await readState(page, id => window.__game.api.zombie.debugSweepBuilding(id, true), flight.id);
  // The core's foot lies one tile west of its landing door tile.
  await place(page, flight.stand, -Math.PI / 2);
  await pollPrecondition(() => readState(page, () => window.__game.api.zombie.playerInteraction('clear')?.reason),
    'the flight is blocked by rubble').toBe('Stair flight blocked by rubble');
  await expect(page.locator('.commander-prompt')).toContainText('Stair flight blocked by rubble');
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
  await calm(page);
  const caches = await readState(page, async () => {
    const { approachNodes, centerOf, routeDistances, W } = await import('/src/sim/zombie/graph.js');
    const { state } = window.__game;
    const { caches, survivors, zombies, keep } = state.zombie;
    const dist = routeDistances(state, keep.door.node);
    return caches.flatMap(c => {
      const tile = c.y * W + c.x;
      const node = approachNodes(state, tile).find(n => Number.isFinite(dist[n]) &&
        [1, W].includes(Math.abs(n - tile)) &&
        survivors.every(g => Math.hypot(g.x - c.x - .5, g.y - c.y - .5) > 3) &&
        zombies.every(z => Math.hypot(z.x - c.x - .5, z.y - c.y - .5) > 8));
      if (node === undefined) return [];
      const p = centerOf(node);
      return [{ ...c, node, yaw: Math.atan2(c.x + .5 - p.x, p.y - c.y - .5) }];
    }).sort((a, b) => b.amount - a.amount).slice(0, 2);
  });
  precondition(caches.reduce((total, c) => total + c.amount, 0), 'reachable caches can fill the pack')
    .toBeGreaterThanOrEqual(30);
  let total = 0;
  for (const cache of caches) {
    await place(page, cache.node, cache.yaw);
    await prompt(page, 'search', /search/i);
    precondition(await readState(page, () => window.__game.api.zombie.playerInteraction().id),
      'the chosen container is the search target').toBe(cache.id);
    total = Math.min(30, total + cache.amount);
    await use(page, async () => {
      const { carry } = await player(page);
      return carry.food + carry.salvage === total;
    });
  }
  const { carry } = await player(page);
  expect(carry.food + carry.salvage).toBe(30);
  const before = await stock(page);
  const door = await readState(page, () => window.__game.state.zombie.keep.door);
  await place(page, door.node, door.side === 'n' ? 0 : Math.PI);
  await prompt(page, 'deliver', /deliver/i);
  await use(page, async () => {
    const { carry } = await player(page);
    return carry.food + carry.salvage === 0;
  });
  expect(await stock(page)).toEqual({ food: before.food + carry.food, salvage: before.salvage + carry.salvage });
});

test('contact, release and escort the first group to the refuge', async ({ page }) => {
  await sandbox(page);
  const first = await recruit(page);
  const door = await readState(page, () => window.__game.state.zombie.candidates[0].door.node);
  await place(page, door);
  await pollPrecondition(async () => (await group(page)).work?.path?.length, 'followers have a route home')
    .toBeGreaterThan(1);
  await readState(page, () => {
    const { state, api } = window.__game;
    for (let i = 0; i < 60 && state.zombie.survivors[0].state === 'following'; i++) api.zombie.step(1);
  });
  await expect.poll(async () => (await group(page)).state).toBe('joined');
  expect(await readState(page, () => window.__game.state.zombie.civilians.length)).toBe(first.size);
  expect(await readState(page, () => window.__game.state.zombie.survivors[1].state)).toBe('spotted');
  await expect.poll(() => readState(page, () => window.__survival.objectives)).toMatch(/inspect/i);
});

test('I and a Tactical click open the same headquarters inspection', async ({ page }) => {
  await sandbox(page);
  const choice = await inspect(page);
  await expect(inspection(page).locator('h2')).toHaveText(choice.name);
  const card = inspection(page);
  const stats = await readState(page, async id => {
    const { inspectCandidate } = await import('/src/sim/zombie/survival.js');
    return inspectCandidate(structuredClone(window.__game.state), id);
  }, choice.id);
  await expect(card).toContainText(choice.condition);
  await expect(card).toContainText(new RegExp('Floors\\s*' + choice.floors, 'i'));
  for (const door of choice.entrances) await expect(card).toContainText(door.state);
  for (const label of ['Defensibility', 'Visibility', 'Housing', 'Storage', 'Window posts', 'Expansion',
    'Containers left', 'Fertile tiles', 'Roof access', 'Nearby zombies', 'Nearest by route']) {
    await expect(card).toContainText(label);
  }
  for (const [name, value] of [['Housing', stats.housing], ['Storage', stats.storage], ['Window posts', stats.windowPosts],
    ['Containers left', stats.facilities.containers], ['Nearby zombies', stats.zombies]]) {
    await expect(card).toContainText(new RegExp(name + '\\s*' + value + '(?!\\d)'));
  }
  for (const source of [stats.nearest.food, stats.nearest.salvage, ...Object.values(stats.nearest.buildings)]) {
    if (source && source.metres) await expect(card).toContainText(new RegExp('(?<!\\d)' + source.metres + '\\s*m(?![a-z])'));
  }
  expect(await readState(page, id => window.__game.state.zombie.candidates.find(c => c.id === id).inspected, choice.id))
    .toBe(true);
  await precondition(page.locator('#zombie-inspection-close'), 'the close control is usable').toBeEnabled();
  await page.locator('#zombie-inspection-close').click();
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting), 'the inspection is closed').toBeNull();
  await page.keyboard.press('Tab');
  await pollPrecondition(() => view(page), 'the Tactical view is active').toBe('tactical');
  await readState(page, c => window.__zombieUi.centerOn(c), choice);
  await pollPrecondition(() => readState(page, () => window.__survival.counts.candidates),
    'the Tactical map draws candidates').toBeGreaterThan(0);
  await pollPrecondition(() => readState(page, node => !!window.__game.state.zombie.fog.explored[node], choice.door.node),
    'the chosen entrance has been explored').toBe(true);
  await clickTile(page, choice.door.x, choice.door.y);
  await expect(inspection(page)).toBeVisible();
  await expect.poll(() => readState(page, () => window.__survival.inspecting)).toBe(choice.id);
  const roof = card.locator('[data-level="roof"]'), ground = card.locator('[data-level="ground"]');
  await precondition(ground, 'the card starts on Ground').toHaveAttribute('aria-pressed', 'true');
  await pollPrecondition(() => readState(page, () => window.__survival.counts.cutawayTiles),
    'the map shows explored floors').toBeGreaterThan(0);
  const roofs = () => readState(page, () => window.__survival.counts.roofTiles);
  const beforeRoof = await roofs();
  const tiles = () => readState(page, () => window.__survival.counts.cutawayTiles);
  const before = await tiles();
  await precondition(roof, 'the card offers a roof view').toBeEnabled();
  await roof.click();
  await expect(roof).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => readState(page, () => window.__survival.roofs)).toContain(choice.id);
  await expect.poll(tiles).toBeLessThan(before);
  await expect.poll(roofs).toBeGreaterThan(beforeRoof);
  await precondition(ground, 'returning to Ground is available').toBeEnabled();
  await ground.click();
  await expect.poll(tiles).toBe(before);
  await expect.poll(roofs).toBe(beforeRoof);
});

// SPEC §19.3: the card reports what the player knows, never unseen zombies.
test('the inspection card reports building status and updates once the building is swept', async ({ page }) => {
  await sandbox(page);
  const choice = await inspect(page);
  const card = inspection(page);
  const status = await readState(page, id => window.__game.api.zombie.buildingStatus(id), choice.id);
  precondition(status?.status, 'the building has a status').toBeTruthy();
  await expect(card.locator('.survival-building-status')).toContainText('Status');
  await expect(card.locator('.survival-building-status')).toContainText(new RegExp('Rooms checked\\s*' + status.roomsSeen + '/' + status.roomsTotal));
  for (const line of status.lines) await expect(card.locator('.survival-status-lines')).toContainText(line);
  await expect(card.locator('.survival-status-lines')).not.toContainText(/zombie/i);
  await expect(card.getByRole('button', { name: /Clear with soldiers \(0\)/ })).toBeDisabled();
  await page.locator('#zombie-inspection-close').click();
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting), 'the inspection is closed').toBeNull();
  const swept = await readState(page, id => window.__game.api.zombie.debugSweepBuilding(id, true), choice.id);
  precondition(swept?.ok, 'the building is swept').toBe(true);
  await page.keyboard.press('i');
  await expect(card).toBeVisible();
  await expect(card.locator('.survival-building-status')).toContainText('Cleared');
  await expect(card.locator('.survival-status-lines')).toContainText('Building cleared');
});

// SPEC §19.4-19.5: G barricades any cleared building; a broken barricade
// compromises it, warns the player and shows on the Tactical map.
test('G secures a cleared building and a broken barricade compromises it with a warning', async ({ page }) => {
  await sandbox(page);
  const target = await readState(page, () => {
    const z = window.__game.state.zombie;
    const ext = b => b.doors.filter(d => d.kind !== 'interior');
    const b = z.city.buildings.find(b => b.claimable && b.id !== z.hq.candidateId && ext(b).length === 1 &&
      ext(b)[0].state === 'open' && !z.survivors.some(g => g.buildingId === b.id) &&
      z.zombies.every(a => Math.hypot(a.x - ext(b)[0].x, a.y - ext(b)[0].y) > 8 || window.__game.state.zombie.buildingAt[a.node % 4096] === b.id));
    if (!b) return null;
    window.__game.state.salvage = 100;
    const door = ext(b)[0];
    return { id: b.id, outside: door.outside, side: door.side, node: door.node, x: door.x, y: door.y };
  });
  precondition(target, 'a single-entrance building is available').toBeTruthy();
  expect((await readState(page, id => window.__game.api.zombie.debugSweepBuilding(id, true), target.id)).status).toBe('cleared');
  // Face the door from the street.
  const yaw = { n: Math.PI, s: 0, e: -Math.PI / 2, w: Math.PI / 2 }[target.side];
  await place(page, target.outside, yaw);
  await pollPrecondition(() => readState(page, () => window.__game.api.zombie.playerInteraction('secure')?.reason ?? 'ok'),
    'G is offered at the entrance').toBe('ok');
  await expect.poll(() => readState(page, () => window.__survival.options ?? document.querySelector('.survival-interaction [data-options]')?.textContent))
    .toMatch(/Hold G — Secure/);
  await page.keyboard.down('g');
  try {
    await expect.poll(() => readState(page, id => window.__game.state.zombie.city.buildings[id - 1].doors.find(d => d.kind !== 'interior').state, target.id),
      { timeout: 12000 }).toBe('barricaded');
  } finally {
    await page.keyboard.up('g');
  }
  await expect.poll(() => readState(page, id => window.__game.api.zombie.buildingStatus(id).status, target.id))
    .toMatch(/secured|habitable/);
  await readState(page, async id => {
    const { damageBarricade } = await import('/src/sim/zombie/clearance.js');
    const z = window.__game.state.zombie, b = z.city.buildings[id - 1];
    damageBarricade(window.__game.state, b, b.doors.find(d => d.kind !== 'interior'), 1000);
  }, target.id);
  await expect.poll(() => readState(page, id => window.__game.api.zombie.buildingStatus(id).status, target.id)).toBe('compromised');
  await expect.poll(() => readState(page, () => window.__zombieUi.message)).toMatch(/compromised/);
  await page.keyboard.press('Tab');
  await pollPrecondition(() => view(page), 'the Tactical view is active').toBe('tactical');
  await expect.poll(() => readState(page, () => window.__survival.counts.badges ?? 0)).toBeGreaterThan(0);
  await expect.poll(() => readState(page, () => window.__survival.counts.statuses?.compromised ?? 0)).toBe(1);
});

test('dismantling needs confirmation and removes the facade and interior before the Tactical rubble view', async ({ page }) => {
  const target = await demolitionFixture(page, 'manual');
  const status = () => readState(page, id => window.__game.api.zombie.demolitionStatus(id), target.id);
  expect((await status()).active).toBeNull();
  const warnings = inspection(page).locator('.survival-demolition-warnings li');
  await expect(warnings).toHaveText((await status()).warnings);
  await confirmDemolition(page, target, 'manual');
  expect(await workDemolition(page, target)).toBe(true);
  await pollPrecondition(() => readState(page, id => window.__game.api.zombie.buildingStatus(id).status, target.id),
    'the simulated building has been demolished').toBe('demolished');
  const counts = () => readState(page, () => window.__survival.counts);
  await expect.poll(async () => (await counts()).facadeIds).not.toContain(target.id);
  expect((await counts()).interiorIds).not.toContain(target.id);
  await demolitionMap(page, target);
  await expect.poll(async () => (await counts()).demolished?.[target.id]).toBe(target.area);
  expect((await counts()).demolition[target.id]).toBeUndefined();
});

test('a planted fuse holds while the player is inside and resumes outside', async ({ page }) => {
  const target = await demolitionFixture(page, 'controlled');
  await confirmDemolition(page, target, 'controlled');
  const active = () => readState(page, id => window.__game.api.zombie.demolitionStatus(id).active, target.id);
  expect(await workDemolition(page, target)).toBe(true);
  await pollPrecondition(active, 'the charges are planted with time left on the fuse').toMatchObject({
    planted: true, held: false, fuse: expect.any(Number)
  });
  await expect(page.locator('.survival-hud [data-demolition-alert]')).toContainText(/Demolition in \d+ s/);
  await place(page, target.door.node, target.yaw);
  await pollPrecondition(() => readState(page, () => {
    const { player, buildingAt } = window.__game.state.zombie;
    return buildingAt[player.node];
  }), 'the player is inside the marked building').toBe(target.id);
  await expect.poll(active).toMatchObject({ held: true });
  await expect(page.locator('.survival-hud [data-demolition-alert]')).toContainText('Demolition held — people inside');
  const { fuse } = await active();
  precondition(fuse, 'the held fuse has time left').toBeGreaterThan(0);
  const elapsed = await readState(page, () => {
    const game = window.__game, before = game.state.time;
    game.api.zombie.step(1);
    return game.state.time - before;
  });
  precondition(elapsed, 'simulation time advanced with the player inside').toBeGreaterThan(.9);
  expect((await active()).fuse).toBe(fuse);
  await place(page, target.door.outside, target.yaw);
  await expect.poll(async () => (await active())?.fuse).toBeLessThan(fuse);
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

test('a retired v14 Survival save offers a fresh campaign from the title', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('canyonKeep.zombie.v1', JSON.stringify({
      version: 14, state: { stageId: 'zombie', phase: 'live', zombie: { campaign: 'survival' } }
    }));
  });
  await openTitle(page);
  precondition(await readState(page, () => JSON.parse(localStorage.getItem('canyonKeep.zombie.v1')).version),
    'the retired save is in the campaign slot').toBe(14);
  await expect(page.getByText('This Survival save predates the city update', { exact: true })).toBeVisible();
  await expect(action(page, 'continueZombie')).toHaveCount(0);
  await expect(action(page, 'stageSurvival')).toBeEnabled();
  await action(page, 'stageSurvival').click();
  await ready(page);
  expect(await readState(page, () => window.__game.state.zombie.city.version)).toBe(4);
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

// SPEC §21.5: a stair flight is walked with no key, and the view rises with it.
test('walking into a stair flight climbs to the next storey', async ({ page }) => {
  await sandbox(page);
  const f = await readState(page, async () => {
    const { nodeAt } = await import('/src/sim/zombie/graph.js');
    const { state, api } = window.__game, z = state.zombie;
    const b = z.city.buildings.find(b => b.claimable && b.floors >= 2 && b.cores?.length === 1 &&
      b.id !== z.hq.candidateId && b.storeys.every(l => !z.rubble[nodeAt(b.cores[0].up, l.level)]));
    if (!b) return null;
    api.zombie.debugSweepBuilding(b.id, true);
    const core = b.cores[0];
    return { id: b.id, up: core.up, arrival: nodeAt(core.down, 2), yaw: core.direction === 'n' ? 0 : Math.PI };
  });
  precondition(f?.id, 'a building with a clear stair flight exists').toBeGreaterThan(0);
  await place(page, f.up, f.yaw, 0);
  const start = await readState(page, () => window.__survival.camera.h);
  await page.keyboard.down('w');
  try {
    await expect.poll(() => readState(page, () => window.__game.state.zombie.player.node), { timeout: 8000 }).toBe(f.arrival);
  } finally {
    await page.keyboard.up('w');
  }
  const rise = await readState(page, async () => (await import('/src/config.js')).CONFIG.zombie.keepHeight / 3);
  await expect.poll(() => readState(page, () => window.__survival.camera.h)).toBeGreaterThan(start + rise * .9);
  expect(await readState(page, async () => {
    const { playerStorey } = await import('/src/sim/zombie/survival.js');
    return playerStorey(window.__game.state).storey;
  })).toBe(1);
  await expect(page.locator('body')).toContainText('1st floor');
});

// SPEC §21.6: the inspection card chooses which storey the Tactical cutaway shows.
test('the Tactical storey selector switches the cutaway storey', async ({ page }) => {
  await sandbox(page);
  const choice = await inspect(page);
  const card = inspection(page);
  const first = card.locator('[data-level="1"]'), ground = card.locator('[data-level="ground"]');
  await precondition(ground, 'the card starts on Ground').toHaveAttribute('aria-pressed', 'true');
  await precondition(first, 'the card offers the first floor').toBeEnabled();
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => readState(page, () => window.__survival.storeys)).toMatchObject({ [choice.id]: 1 });
  await page.locator('#zombie-inspection-close').click();
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting), 'the inspection is closed').toBeNull();
  await page.keyboard.press('Tab');
  await pollPrecondition(() => view(page), 'the Tactical view is active').toBe('tactical');
  await readState(page, c => window.__zombieUi.centerOn(c), choice);
  const level = () => readState(page, id => window.__survival.counts.levels?.[id], choice.id);
  await expect.poll(level).toBe(2);
  await clickTile(page, choice.door.x, choice.door.y);
  await expect(inspection(page)).toBeVisible();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await ground.click();
  await expect.poll(level).toBe(0);
});
