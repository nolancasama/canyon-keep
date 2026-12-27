import { test } from '@playwright/test';
import { pollPrecondition, precondition, readState, startZombie } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

const pose = page => readState(page, () => window.__commander.pose());
const canvas = page => page.locator('#zombie-commander canvas');

async function enter(page) {
  const button = page.locator('#zombie-commander-switch');
  await precondition(button, 'the live tactical bar offers Commander').toBeEnabled();
  await button.click();
  await pollPrecondition(() => readState(page, () => {
    const view = window.__commander;
    return view.perspective === 'commander' && view.ready && view.stats().geometries > 0;
  }), 'the rooftop world has rendered').toBe(true);
  await precondition(canvas(page), 'the Commander canvas is visible').toBeVisible();
}

async function aim(page, target) {
  if (!await canvas(page).evaluate(el => document.pointerLockElement === el)) await canvas(page).click();
  await pollPrecondition(() => readState(page, () =>
    document.pointerLockElement === document.querySelector('#zombie-commander canvas')),
  'the browser granted pointer lock').toBe(true);
  // Use the real look handler with a deterministic mouse delta. The camera
  // remains read-only and the final pose is checked before taking evidence.
  const aim = await canvas(page).evaluate(async (el, target) => {
    const { CONFIG } = await import('/src/config.js');
    const { x, y, h, yaw, pitch } = window.__commander.pose();
    const dx = target.x - x, dy = target.y - y;
    const azimuth = Math.atan2(dx, -dy);
    const elevation = Math.atan2(target.h - h - CONFIG.zombie.commander.eyeHeight, Math.hypot(dx, dy));
    const delta = Math.atan2(Math.sin(azimuth - yaw), Math.cos(azimuth - yaw));
    const sensitivity = CONFIG.zombie.commander.lookSensitivity;
    el.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, movementX: Math.round(delta / sensitivity), movementY: Math.round((pitch - elevation) / sensitivity),
    }));
    return { azimuth, elevation };
  }, target);
  await pollPrecondition(async () => {
    const { pitch, yaw } = await pose(page);
    return Math.abs(pitch - aim.elevation) < .01 && Math.cos(yaw - aim.azimuth) > .9999;
  }, 'the camera is facing the requested landmark').toBe(true);
}

async function capture(page, testInfo, name) {
  // The pose may have changed between animation frames.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  precondition(await readState(page, () => window.__frameErrors), 'the frame rendered without errors').toEqual([]);
  await page.screenshot({ path: testInfo.outputPath(`commander-${name}-1366x768.png`) });
}

// The parapet masks the ground close to the keep from the spawn point.
async function approachParapet(page) {
  const spawn = await pose(page);
  await page.keyboard.down('w');
  try {
    await pollPrecondition(async () => (await pose(page)).y > spawn.y + .54,
      'the camera reached the door-side parapet').toBe(true);
  } finally {
    await page.keyboard.up('w');
  }
}

test('capture farmers at work near the keep', async ({ page }, testInfo) => {
  await startZombie(page, { siegeIndex: 3, pieces: [['farm', 27, 37]] });
  const farmers = await readState(page, () => {
    const { state, api: { zombie: api } } = window.__game;
    api.setPauseReason('manual', true);
    const z = state.zombie;
    const farm = z.structures.find(s => s.type === 'farm' && s.x === 27 && s.y === 37);
    if (!farm) return [];
    // Separate the two starting points so a shared commute does not stack
    // the farmers on the same field tile in the paused frame.
    api.step(1 / 60);
    const people = z.civilians.filter(c => c.alive !== false && c.work && !c.sheltered).slice(0, 2);
    people.forEach((c, i) => {
      const x = 28 + i * 2, y = 36;
      Object.assign(c, { x: x + .5, y: y + .5, layer: 0, node: y * 64 + x });
    });
    const ids = people.map(c => c.id);
    if (!api.orderCivilians(ids, { kind: 'farm', building: farm.building }).ok) return [];
    for (let i = 0; i < 60; i++) {
      api.step(.25);
      const working = z.civilians.filter(c => ids.includes(c.id) && c.work?.state === 'farming' &&
        c.site === farm.building && !c.sheltered);
      if (working.length === 2) return working.map(({ id, x, y }) => ({ id, x, y }));
    }
    return [];
  });
  precondition(farmers, 'both ordered farmers reached their field').toHaveLength(2);
  await enter(page);
  await pollPrecondition(() => readState(page, people => people.every(c =>
    window.__commander.unitPosition(c.id)?.x === c.x), farmers), 'the farmers are in the live figure set').toBe(true);
  await approachParapet(page);
  await aim(page, { x: (farmers[0].x + farmers[1].x) / 2, y: (farmers[0].y + farmers[1].y) / 2, h: .45 });
  await capture(page, testInfo, 'farmers');
});

test('capture defenders, a corpse ramp under attack and a burning gate', async ({ page }, testInfo) => {
  await startZombie(page, {
    siegeIndex: 3,
    pieces: [...[28, 29, 30, 31, 32, 33, 34].map(x => ['wall', x, 35]),
      ['stairs', 29, 35], ['gate', 31, 35]],
    posts: [[0, 30, 35, 1], [1, 33, 35, 1]],
  });
  // Posting walks: let the two soldiers reach the wall before staging the attack.
  await pollPrecondition(() => readState(page, () => window.__game.state.zombie.archers
    .filter(a => a.layer === 1 && Math.floor(a.y) === 35 && !a.route?.length).length), 'the posted soldiers reached the wall').toBe(2);
  const fixture = await readState(page, async () => {
    const { state, api: { zombie: api } } = window.__game;
    api.setPauseReason('manual', true);
    const { graph, N, W, surfaceHeight, rampThreshold } = await import('/src/sim/zombie/graph.js');
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { recomputeFog, seenHeapMass, zombieVisible } = await import('/src/sim/zombie/fog.js');
    const { ignitePiece, pieceBurning } = await import('/src/sim/zombie/fire.js');
    const z = state.zombie;
    const ground = 34 * W + 32, wall = ground + W;
    const threshold = rampThreshold(graph(state), wall);
    z.corpses[ground] = threshold;
    z.rampRevision++;
    recomputeFog(state);
    const nav = graph(state);
    const ramp = nav.adj[ground].find(e => e.node === N + wall && e.transition === 'ramp');
    if (!ramp || seenHeapMass(state, ground) < threshold) return null;
    const climber = spawnZombie(state, { x: 32, y: 34, exact: true });
    climber.climb = { from: ground, to: N + wall, transition: 'ramp', total: ramp.seconds, remaining: ramp.seconds * .22 };
    const crowd = [climber];
    for (const x of [28, 29, 30, 31, 33, 34]) {
      for (let i = 0; i < 4; i++) {
        const unit = spawnZombie(state, { x, y: 34, exact: true });
        Object.assign(unit, { x: x + .28 + .44 * (i % 2), y: 34.25 + .48 * Math.floor(i / 2),
          _act: 'breach', _step: 35 * W + x, _hit: nav.walls[35 * W + x]?.id });
        crowd.push(unit);
      }
    }
    const gate = z.structures.find(s => s.type === 'gate' && s.x === 31 && s.y === 35);
    if (!gate || !ignitePiece(state, gate) || !pieceBurning(gate) || !crowd.every(u => zombieVisible(state, u))) return null;
    const soldiers = z.archers.filter(a => a.layer === 1 && Math.floor(a.y) === 35);
    return {
      soldiers: soldiers.map(a => a.id), crowd: crowd.map(u => u.id), climber: climber.id,
      height: surfaceHeight(nav, climber), deck: nav.deckHeight[wall],
      revision: [z.structureRevision, z.rampRevision, z.rubbleRevision].join(':'),
    };
  });
  precondition(fixture, 'a visible ramp, climbing horde and burning gate are present').toBeTruthy();
  precondition(fixture.soldiers.length, 'two soldiers are posted on the wall').toBe(2);
  precondition(fixture.height, 'the climber is above ground').toBeGreaterThan(0);
  precondition(fixture.height, 'the climber has yet to reach the deck').toBeLessThan(fixture.deck);
  await enter(page);
  await pollPrecondition(() => readState(page, fixture => {
    const view = window.__commander, ids = view.zombieIds();
    return view.worldRevision() === fixture.revision && fixture.crowd.every(id => ids.includes(id)) &&
      view.unitPosition(fixture.climber)?.y === fixture.height &&
      fixture.soldiers.every(id => view.unitPosition(id)?.y === fixture.deck);
  }, fixture), 'the ramp and all its combatants have rendered').toBe(true);
  await approachParapet(page);
  await aim(page, { x: 31.8, y: 35, h: fixture.deck });
  await capture(page, testInfo, 'ramp-assault');
  await aim(page, { x: 31.5, y: 35.5, h: 1.25 });
  await capture(page, testInfo, 'burning-gate');
});

test('capture the roof spawn and the buried street grid', async ({ page }, testInfo) => {
  await startZombie(page);
  const target = await readState(page, async () => {
    const { reclaimedDepth } = await import('/src/sim/zombie/urban.js');
    const game = window.__game;
    game.api.selectStage('zombie', { settlementSeed: 20261223 });
    const state = game.state, z = state.zombie;
    game.api.zombie.setPauseReason('manual', true);
    window.__zombieUi.update(0);
    // Reveal the surroundings for the evidence capture, as in the urban fixture.
    z.fog.explored.fill(1);
    z.fog.visible?.fill(1);
    z.fog.revision++;
    let nearest = null;
    for (let i = 0; i < z.roads.length; i++) {
      const x = i % 64, y = Math.floor(i / 64);
      if (z.roads[i] < 2 || !z.rubble[i] || reclaimedDepth(state, x, y) > 0) continue;
      const distance = Math.hypot(x - 31, y - 31);
      if (!nearest || distance < nearest.distance) nearest = { x: x + .5, y: y + .5, h: 0, distance };
    }
    return nearest;
  });
  precondition(target, 'a buried street exists beyond the reclaimed ground').toBeTruthy();
  await enter(page);
  await capture(page, testInfo, 'rooftop-spawn');
  await aim(page, target);
  await capture(page, testInfo, 'buried-streets');
});

test('capture the keep base and a built fortress with a partial blueprint and breaches', async ({ page }, testInfo) => {
  await startZombie(page, {
    siegeIndex: 3,
    pieces: [
      ...[28, 29, 30, 31, 32, 33, 34].map(x => ['wall', x, 35]),
      ['gate', 31, 35], ['stairs', 29, 35],
      ['highwall', 28, 34], ['highwall', 28, 33],
      ['walkway', 34, 33], ['walkway', 34, 34],
      ['ditch', 32, 36], ['ditch', 33, 36], ['ditch', 34, 36],
      ['farm', 27, 37], ['house', 35, 37],
    ],
  });
  const fixture = await readState(page, async () => {
    const game = window.__game, state = game.state, z = state.zombie;
    game.api.zombie.setPauseReason('manual', true);
    const { setInstantConstruction } = await import('/src/sim/zombie/zombie.js');
    setInstantConstruction(state, false);
    const result = game.api.zombie.place('wall', 35, 35);
    const bp = z.blueprints.find(b => b.id === result.blueprints?.[0]);
    if (!bp) return result.reason ?? 'missing blueprint';
    bp.progress = .45;
    const wall = x => z.structures.find(s => s.type === 'wall' && s.x === x && s.y === 35);
    if (!wall(30) || !wall(32)) return 'missing damaged wall or breach';
    wall(30).hp /= 2;
    Object.assign(wall(32), { hp: 0, destroyed: true });
    z.structureRevision++;
    return null;
  });
  precondition(fixture, 'the fortress and partial wall blueprint are in place').toBeNull();
  await enter(page);
  const spawn = await pose(page);
  await page.keyboard.down('w');
  try {
    await pollPrecondition(async () => (await pose(page)).y > spawn.y + .2, 'the camera reached the door-side parapet').toBe(true);
  } finally {
    await page.keyboard.up('w');
  }
  await aim(page, { x: 31.5, y: 34.5, h: 0 });
  await capture(page, testInfo, 'keep-base');
  await page.keyboard.press('k');
  await pollPrecondition(async () => Math.abs((await pose(page)).y - spawn.y) < 1e-6, 'the camera returned to the spawn').toBe(true);
  await aim(page, { x: 31.5, y: 36.5, h: 1 });
  await capture(page, testInfo, 'fortress');
});
