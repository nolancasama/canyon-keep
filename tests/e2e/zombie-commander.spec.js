import { expect, test } from '@playwright/test';
import { action, pauseSiege, pollPrecondition, precondition, readState, startZombie } from './helpers.js';

const tactical = page => page.locator('#zombie-tactical-switch');
const commander = page => page.locator('#zombie-commander-switch');
const choice = (page, value) => page.locator(`input[name="zombie-perspective"][value="${value}"]`);
const view = page => readState(page, () => window.__commander.perspective);
const pose = page => readState(page, () => window.__commander.pose());
const stats = page => readState(page, () => window.__commander.stats());
const resources = async page => {
  const { geometries, textures, programs, listeners, renderers } = await stats(page);
  return { geometries, textures, programs, listeners, renderers };
};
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
  const initial = await resources(page);
  expect(initial).toMatchObject({ renderers: 1, listeners: expect.any(Number), programs: expect.any(Number), textures: expect.any(Number) });
  for (let i = 0; i < 10; i++) {
    await tactical(page).click();
    await expectTactical(page);
    await commander(page).click();
    await expectCommander(page);
    expect(await pose(page)).toEqual(spawn);
    expect(await resources(page)).toEqual(initial);
  }
});

async function enterPaused(page) {
  await precondition(commander(page), 'Commander is available in the paused campaign').toBeEnabled();
  await commander(page).click();
  await pollPrecondition(() => readState(page, () => {
    const view = window.__commander;
    return view.perspective === 'commander' && view.ready && view.stats().drawCalls > 0;
  }), 'the Commander scene has rendered').toBe(true);
}

test('the paused commander descends, keeps the ground pose across views, ascends and returns with K', async ({ page }) => {
  await startZombie(page);
  await pauseSiege(page);
  await enterPaused(page);
  const before = await snapshot(page);
  const spawn = await pose(page);
  const prompt = page.locator('.commander-prompt');
  const { ground, roof } = await readState(page, async () => {
    const { doorNodes } = await import('/src/sim/zombie/graph.js');
    return doorNodes();
  });
  const arrive = node => expect.poll(async () => {
    const current = await pose(page);
    return current.transition ? null : current.node;
  }).toBe(node);
  const descend = async () => {
    await expect(prompt).toHaveText('E — Descend');
    await page.keyboard.press('e');
    await expect(prompt).toBeHidden();
    await arrive(ground);
  };

  await expect(prompt).toBeVisible();
  await descend();
  const outside = await pose(page);
  expect(outside.h).toBeLessThan(spawn.h);
  await expect(prompt).toBeHidden();
  await page.keyboard.press('Tab');
  await expectTactical(page);
  await commander(page).click();
  await expectCommander(page);
  expect(await pose(page)).toEqual(outside);

  const canvas = page.locator('#zombie-commander canvas');
  await canvas.click();
  await pollPrecondition(() => canvas.evaluate(el => document.pointerLockElement === el),
    'the browser granted pointer lock').toBe(true);
  await canvas.evaluate(async el => {
    const { CONFIG } = await import('/src/config.js');
    const { yaw } = window.__commander.pose();
    const sensitivity = document.querySelector('.commander-sensitivity input').valueAsNumber;
    el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true,
      movementX: -yaw / (CONFIG.zombie.commander.lookSensitivity * sensitivity) }));
  });
  await expect(prompt).toHaveText('E — Ascend');
  await page.keyboard.press('e');
  await arrive(roof);
  expect((await pose(page)).h).toBe(spawn.h);
  await page.keyboard.press('Tab');
  await expectTactical(page);
  await pollPrecondition(() => canvas.evaluate(el => document.pointerLockElement !== el),
    'the browser released pointer lock').toBe(true);
  await commander(page).click();
  await expectCommander(page);
  await page.keyboard.press('k');
  await expect.poll(() => pose(page)).toEqual(spawn);

  await descend();
  await page.keyboard.down('Shift');
  await page.keyboard.down('w');
  try {
    await expect.poll(async () => (await pose(page)).y).toBeGreaterThan(outside.y);
  } finally {
    await page.keyboard.up('w');
    await page.keyboard.up('Shift');
  }
  await page.keyboard.press('k');
  await expect.poll(() => pose(page)).toEqual(spawn);
  expect(await snapshot(page)).toEqual(before);
});

test('wall and keep roof feet follow the graph and a raised post carries over to Tactical', async ({ page }) => {
  await startZombie(page, { pieces: [['wall', 25, 24], ['stairs', 25, 24], ['wall', 26, 24], ['wall', 27, 24]] });
  await pauseSiege(page);
  const fixture = await readState(page, async () => {
    const { graph, surfaceHeight, centerOf, keepRoofNodes, N, W } = await import('/src/sim/zombie/graph.js');
    const { state, api } = window.__game;
    const nav = graph(state), [wall, roof] = state.zombie.archers;
    const node = N + 24 * W + 26;
    const roofNode = keepRoofNodes(state)[0];
    if (!wall || !roof || !nav.decks[node - N] || !nav.roof[roofNode - N]) return null;
    // Put the soldiers at the end of their approaches so the paused frame is deterministic.
    for (const [unit, target] of [[wall, node], [roof, roofNode]]) {
      Object.assign(unit, centerOf(target), { node: target, post: centerOf(target), route: null, climb: null });
    }
    const target = api.zombie.previewPost(wall.id, 27, 24, 1);
    return { wall: wall.id, roof: roof.id, wallHeight: surfaceHeight(nav, wall),
      roofHeight: surfaceHeight(nav, roof), target };
  });
  precondition(fixture, 'a wall soldier and a separate rooftop soldier are standing').toBeTruthy();
  precondition(fixture.target.ok, 'the adjacent wall has a free accessible post').toBe(true);
  await enterPaused(page);
  const positions = await readState(page, ({ wall, roof }) =>
    [wall, roof].map(id => window.__commander.unitPosition(id)), fixture);
  expect(positions[0]?.y).toBeCloseTo(fixture.wallHeight);
  expect(positions[1]?.y).toBeCloseTo(fixture.roofHeight);
  precondition(await readState(page, id => window.__commander.clickUnit(id), fixture.wall),
    'the wall soldier is available to select').toBe(true);
  expect(await readState(page, () => window.__commander.selection())).toEqual({ kind: 'soldier', ids: [fixture.wall] });
  precondition(await readState(page, () => window.__commander.clickTile(27, 24, 1)),
    'the raised wall target was dispatched').toBe(true);
  await page.keyboard.press('Tab');
  await expectTactical(page);
  expect(await readState(page, id => window.__game.state.zombie.archers.find(a => a.id === id).post, fixture.wall))
    .toEqual({ x: 27.5, y: 24.5, layer: 1 });
});

test('a Commander rubble click gives the civilian the same clearance order in Tactical', async ({ page }) => {
  await startZombie(page);
  const fixture = await readState(page, () => {
    const game = window.__game, api = game.api.zombie;
    if (!api.debugEnter().ok) return null;
    api.setPauseReason('manual', true);
    api.step(1 / 60);
    const c = game.state.zombie.civilians.find(c => c.alive !== false && !c.sheltered && c.work);
    if (!c) return null;
    for (let y = 36; y <= 38; y++) for (let x = 27; x <= 30; x++) {
      if (!api.rubbleInfo(x, y).rubble) api.toggleRubble(x, y);
      if (api.civilianActions([c.id], x, y, 0).actions[0]?.kind === 'clear') return { id: c.id, x, y };
    }
    return null;
  });
  precondition(fixture, 'a civilian can clear explored rubble outside a salvage site').toBeTruthy();
  await pollPrecondition(() => readState(page, () => window.__zombieUi.lastState === window.__game.state),
    'the Tactical UI is bound to the sandbox').toBe(true);
  await enterPaused(page);
  precondition(await readState(page, id => window.__commander.clickUnit(id), fixture.id),
    'the civilian is available to select').toBe(true);
  expect(await readState(page, () => window.__commander.selection())).toEqual({ kind: 'civilian', ids: [fixture.id] });
  precondition(await readState(page, ({ x, y }) => window.__commander.clickTile(x, y), fixture),
    'the rubble tile was dispatched').toBe(true);
  await page.keyboard.press('Tab');
  await expectTactical(page);
  expect(await readState(page, id => window.__game.api.zombie.civilianInfo(id).order, fixture.id))
    .toEqual({ kind: 'clear', tile: fixture.y * 64 + fixture.x });
});

test('a completed blueprint and a breach update the Commander world on the next render', async ({ page }) => {
  await startZombie(page);
  await pauseSiege(page);
  const id = await readState(page, async () => {
    const { setInstantConstruction } = await import('/src/sim/zombie/zombie.js');
    const game = window.__game;
    setInstantConstruction(game.state, false);
    const result = game.api.zombie.place('wall', 24, 24);
    return result.blueprints?.[0] ?? null;
  });
  precondition(id, 'the wall is awaiting construction').toBeTruthy();
  await enterPaused(page);
  const before = await readState(page, () => window.__commander.worldRevision());
  const built = await readState(page, async id => {
    const { state, api } = window.__game, z = state.zombie;
    const bp = z.blueprints.find(bp => bp.id === id);
    if (!bp) return null;
    bp.progress = 1;
    api.zombie.step(1 / 60);
    const piece = z.structures.find(s => s.x === 24 && s.y === 24 && s.type === 'wall');
    if (!(piece?.hp > 0)) return null;
    const revision = `${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision}`;
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { revision, rendered: window.__commander.worldRevision() };
  }, id);
  precondition(built, 'the simulation completed the wall').toBeTruthy();
  precondition(built.revision, 'the wall changed the structure revision').not.toBe(before);
  expect(built.rendered).toBe(built.revision);
  const breach = await readState(page, async () => {
    const { destroyPiece } = await import('/src/sim/zombie/combat.js');
    const state = window.__game.state, z = state.zombie;
    const piece = z.structures.find(s => s.x === 24 && s.y === 24 && s.type === 'wall');
    destroyPiece(state, piece);
    if (!piece.destroyed) return null;
    const revision = `${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision}`;
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { revision, rendered: window.__commander.worldRevision() };
  });
  precondition(breach, 'the simulation destroyed the wall').toBeTruthy();
  precondition(breach.revision, 'the breach changed the structure revision').not.toBe(built.revision);
  expect(breach.rendered).toBe(breach.revision);
});

test('fog filters the live instance set even when the horde is paused', async ({ page }) => {
  await startZombie(page);
  await pauseSiege(page);
  const fixture = await readState(page, async () => {
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { zombieVisible } = await import('/src/sim/zombie/fog.js');
    const state = window.__game.state;
    const near = spawnZombie(state, { x: 31, y: 38, exact: true });
    const far = spawnZombie(state, { x: 2, y: 2, exact: true });
    return { near: near.id, far: far.id, seen: zombieVisible(state, near), hidden: !zombieVisible(state, far) };
  });
  precondition(fixture, 'one zombie is visible and another is outside vision').toMatchObject({ seen: true, hidden: true });
  await enterPaused(page);
  const ids = await readState(page, () => window.__commander.zombieIds());
  expect(ids).toContain(fixture.near);
  expect(ids).not.toContain(fixture.far);
  expect(await readState(page, id => window.__commander.unitPosition(id), fixture.far)).toBeNull();
});

test('Commander reports draw calls and frame time during a 900-zombie siege', async ({ page }, testInfo) => {
  await startZombie(page);
  const count = await readState(page, async () => {
    const { graph, W } = await import('/src/sim/zombie/graph.js');
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const game = window.__game, api = game.api.zombie;
    if (!api.debugEnter().ok || !api.setFog(false).ok || !api.callHordeNow().ok) return 0;
    api.setPauseReason('manual', true);
    // Same quiet siege, walkable tile scan and durable crowd as test/zombie-crowd.test.js.
    const state = game.state, z = state.zombie;
    z.schedule = []; z.spawnIndex = 0; z.zombies = []; z.archers = [];
    z.keep.hp = z.keep.maxHp = 1e9;
    const walk = graph(state).walk;
    for (let y = 2; y < W && z.zombies.length < 900; y++) {
      for (let x = 2; x < W - 2 && z.zombies.length < 900; x++) {
        if (!walk[y * W + x]) continue;
        const unit = spawnZombie(state, { x, y, exact: true });
        Object.assign(unit, { x: x + .5, y: y + .5, hp: 1e9, maxHp: 1e9 });
      }
    }
    z.totalZombies = z.spawned;
    return z.zombies.length;
  });
  precondition(count, 'the debug siege has 900 live zombies with fog disabled').toBe(900);
  await pollPrecondition(() => readState(page, () => window.__zombieUi.lastState === window.__game.state),
    'the sandbox is active').toBe(true);
  await enterPaused(page);
  await expect.poll(() => readState(page, () => window.__commander.zombieIds().length)).toBe(900);
  const start = await clock(page);
  await page.keyboard.press('p');
  await pollPrecondition(() => clock(page), 'the crowd is advancing in Commander').toBeGreaterThan(start);
  const samples = await readState(page, async () => {
    const frames = [];
    for (let i = 0; i < 60; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const { frameMs, drawCalls } = window.__commander.stats();
      frames.push({ frameMs, drawCalls, at: performance.now() });
    }
    return frames;
  });
  expect(samples.every(s => s.drawCalls > 0 && s.frameMs > 0)).toBe(true);
  const sorted = samples.map(s => s.frameMs).sort((a, b) => a - b);
  const fps = (samples.length - 1) * 1000 / (samples.at(-1).at - samples[0].at);
  console.log(`[perf] 900 zombies: ${fps.toFixed(1)} fps, render ${sorted[30].toFixed(2)} ms median / ${sorted[56].toFixed(2)} ms p95, ${samples[30].drawCalls} draw calls`);
  await testInfo.attach('commander-900-zombies', { body: JSON.stringify(samples), contentType: 'application/json' });
});

for (const width of [1280, 1366]) {
  test(`tactical switching fits the ${width}px HUD and leaves Shift+Tab available`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 768 });
    await startZombie(page);
    await precondition(commander(page), 'the live game has a switch button').toBeVisible();
    await expect(commander(page)).toBeInViewport({ ratio: 1 });
    // The switch is a map overlay: inside the map, never part of the top bar.
    const fits = await page.locator('#zombie-commander-switch').evaluate(button => {
      const map = document.querySelector('.zombie-wrap').getBoundingClientRect(), r = button.getBoundingClientRect();
      const bar = document.querySelector('.zombie-hud');
      return !bar.contains(button) && bar.scrollWidth <= bar.clientWidth &&
        r.left >= map.left && r.right <= map.right && r.top >= map.top && r.bottom <= map.bottom;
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
