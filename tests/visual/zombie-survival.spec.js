import { test } from '@playwright/test';
import { clickTile, pollPrecondition, precondition, readState } from '../e2e/helpers.js';
import {
  confirmDemolition, defeat, demolitionFixture, demolitionMap, encounter, group, inspect, inspection,
  place, player, recruit, sandbox, startSurvival, swing, workDemolition
} from '../e2e/zombie-survival-helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

async function capture(page, testInfo, name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  precondition(await readState(page, () => window.__frameErrors ?? []), 'the frame rendered without errors').toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('survival-' + name + '-1366x768.png') });
}

async function waitForProp(page, kind) {
  await pollPrecondition(() => readState(page, kind => window.__survival.counts[kind], kind),
    'the scene draws ' + kind).toBeGreaterThan(0);
}

async function faceGroup(page, index) {
  const approach = await readState(page, async index => {
    const { W, N, graph, centerOf } = await import('/src/sim/zombie/graph.js');
    const { citySight } = await import('/src/sim/zombie/city-edges.js');
    const { CONFIG } = await import('/src/config.js');
    const { state } = window.__game;
    const { survivors, city, buildingAt } = state.zombie;
    const group = survivors[index], building = city.buildings[group.buildingId - 1];
    const { walk } = graph(state);
    if (group.clue === 'flashlight') {
      // SPEC §21.4: a group upstairs signals from a window of its own storey.
      const storey = (group.layer ?? 0) > 1 ? group.layer - 1 : 0;
      const windows = (building.storeys?.[storey] ?? building.layout).windows;
      const distance = w => Math.hypot(w.x + .5 - group.x, w.y + .5 - group.y);
      // The nearest bay with a free street tile in front of it.
      for (const bay of windows.slice().sort((a, b) => distance(a) - distance(b))) {
        const step = { n: -W, s: W, e: 1, w: -1 }[bay.side];
        const parallel = Math.abs(step) === W ? 1 : W;
        const tile = bay.node % N;
        // Upstairs, stand straight out from the bay and look up at it.
        const node = [3, 2, 1].flatMap(n => (storey ? [0] : [0, -1, 1]).map(i => tile + n * step + i * parallel))
          .find(t => t >= 0 && t < N && walk[t] && !buildingAt[t] &&
            (storey || citySight(state, centerOf(t), centerOf(bay.node))));
        if (node === undefined) continue;
        const p = centerOf(node), across = Math.hypot(bay.x + .5 - p.x, bay.y + .5 - p.y);
        const rise = storey * CONFIG.zombie.keepHeight / 3 + .45 - CONFIG.zombie.commander.eyeHeight;
        return { node, yaw: Math.atan2(bay.x + .5 - p.x, p.y - bay.y - .5), pitch: storey ? Math.atan2(rise, across) : -.12 };
      }
      return null;
    }
    const node = [2, 1].flatMap(n => [-W, W, -1, 1].map(d => group.node + d * n))
      .find(t => walk[t] && buildingAt[t] === building.id && citySight(state, centerOf(t), group));
    if (node === undefined) return null;
    const p = centerOf(node);
    return { node, yaw: Math.atan2(group.x - p.x, p.y - group.y), pitch: -.12 };
  }, index);
  precondition(approach?.node, 'the group has a clear approach').toBeGreaterThan(0);
  await place(page, approach.node, approach.yaw, approach.pitch);
}

test('refuge interior with the crowbar at rest', async ({ page }, testInfo) => {
  await startSurvival(page);
  const refuge = await readState(page, () => window.__game.state.zombie.candidates[0]);
  precondition((await player(page)).node, 'the player is at the refuge entrance').toBe(refuge.door.node);
  await pollPrecondition(() => readState(page, () => window.__survival.counts.interiorIds),
    'the refuge interior has streamed in').toContain(refuge.id);
  await pollPrecondition(() => readState(page, () => window.__survival.viewmodelVisible),
    'the hands and crowbar are visible').toBe(true);
  await capture(page, testInfo, 'refuge-interior');
});

test('city facades, damage and collapsed lots', async ({ page }, testInfo) => {
  await sandbox(page);
  const views = await readState(page, async () => {
    const { W, graph } = await import('/src/sim/zombie/graph.js');
    const { CONFIG } = await import('/src/config.js');
    const { state } = window.__game;
    const { city, buildingAt } = state.zombie;
    const { walk } = graph(state);
    const shots = {};
    for (const b of city.buildings) {
      const key = b.claimable ? b.archetype : 'collapsed';
      const step = b.facing === 'n' ? -W : W;
      const front = b.claimable ? b.doors[0].node :
        (b.facing === 'n' ? b.y : b.y + b.h - 1) * W + b.x + Math.floor(b.w / 2);
      const distance = [5, 4, 3, 2, 1].find(n => Array.from({ length: n }, (_, i) => front + step * (i + 1))
        .every(t => walk[t] && !buildingAt[t]));
      if (!distance) continue;
      const node = front + step * distance;
      const pitch = Math.atan2((b.claimable ? b.height / 2 : .5) - CONFIG.zombie.commander.eyeHeight, distance - .5);
      const score = distance + (b.condition === 'intact' ? 1 : 0);
      const shot = { node, pitch, yaw: step < 0 ? Math.PI : 0, id: b.id, score };
      if (!shots[key] || score > shots[key].score) shots[key] = shot;
      if (b.condition === 'damaged' && (!shots.damaged || score > shots.damaged.score)) shots.damaged = shot;
    }
    return shots;
  });
  await waitForProp(page, 'exteriors');
  for (const key of ['shop', 'apartment', 'office', 'warehouse', 'supermarket', 'school', 'parking', 'damaged', 'collapsed']) {
    const shot = views[key];
    precondition(shot, 'the city has an unobstructed view of ' + key).toBeTruthy();
    await place(page, shot.node, shot.yaw, shot.pitch);
    if (key !== 'collapsed') {
      await pollPrecondition(() => readState(page, () => window.__survival.counts.interiorIds),
        'the facade has a nearby interior').toContain(shot.id);
    }
    await capture(page, testInfo, 'facade-' + key);
  }
});

test('crowbar strike against a shambler', async ({ page }, testInfo) => {
  const id = await encounter(page);
  // Capture the strike on the first rendered frame after impact. Pause on
  // the animation state so screenshot latency cannot advance the swing.
  await swing(page, id);
  await page.waitForFunction(() => {
    const { swingPhase } = window.__survival;
    if (swingPhase < .3 || swingPhase > .58) return false;
    window.__game.api.zombie.setPauseReason('manual', true);
    return true;
  }, null, { timeout: 3000 }).catch(error => {
    throw new Error('HARNESS_PRECONDITION_FAILED: the crowbar reached impact', { cause: error });
  });
  precondition(await readState(page, id => window.__game.state.zombie.zombies.find(z => z.id === id)?.hp, id),
    'the strike has hit the shambler').toBe(23);
  await capture(page, testInfo, 'swing');
});

test('roof signal and blinking window light', async ({ page }, testInfo) => {
  await sandbox(page);
  const aim = await readState(page, async () => {
    const { W, N } = await import('/src/sim/zombie/graph.js');
    const { CONFIG } = await import('/src/config.js');
    const { survivors, city } = window.__game.state.zombie;
    const group = survivors[0], building = city.buildings[group.buildingId - 1];
    const x = group.x < building.x + building.w / 2 ? building.x + building.w - 1 : building.x;
    const y = group.y < building.y + building.h / 2 ? building.y + building.h - 1 : building.y;
    const dx = group.x - x - .5, dy = group.y - y - .5;
    const distance = Math.hypot(dx, dy);
    return { node: N + y * W + x, distance, yaw: Math.atan2(dx, -dy),
      pitch: Math.atan2(-CONFIG.zombie.commander.eyeHeight, distance) };
  });
  precondition(aim.distance, 'there is room to see the SOS from the roof').toBeGreaterThan(2);
  await place(page, aim.node, aim.yaw, aim.pitch);
  await waitForProp(page, 'sos');
  await capture(page, testInfo, 'sos');

  await faceGroup(page, 1);
  await waitForProp(page, 'litFlashlights');
  await capture(page, testInfo, 'flashlight');
});

test('the first group follows and appears on the Tactical map', async ({ page }, testInfo) => {
  await sandbox(page);
  await recruit(page);
  await faceGroup(page, 0);
  await waitForProp(page, 'survivors');
  precondition((await group(page)).state, 'the group is following').toBe('following');
  await capture(page, testInfo, 'followers');
  const revealed = await readState(page, () => window.__game.api.zombie.revealMap().ok);
  precondition(revealed, 'the sandbox has revealed the candidate buildings').toBe(true);
  await page.keyboard.press('Tab');
  await pollPrecondition(() => readState(page, () => {
    const { marker, view, counts } = window.__survival;
    return view === 'tactical' && !!marker && counts.survivors > 0 && counts.candidates > 0;
  }), 'the Tactical player, candidate and survivor markers are drawn').toBe(true);
  await capture(page, testInfo, 'tactical');
});

test('Tactical cutaway and the same footprint with its roof restored', async ({ page }, testInfo) => {
  await sandbox(page);
  const choice = await readState(page, () => window.__game.state.zombie.candidates[0]);
  await page.keyboard.press('Tab');
  await pollPrecondition(() => readState(page, () => window.__survival.view),
    'the Tactical map is active').toBe('tactical');
  await readState(page, c => window.__zombieUi.centerOn(c), choice);
  await waitForProp(page, 'cutawayTiles');
  const tiles = () => readState(page, () => window.__survival.counts.cutawayTiles);
  const before = await tiles();
  await capture(page, testInfo, 'cutaway');
  await clickTile(page, choice.door.x, choice.door.y);
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting),
    'the refuge is selected').toBe(choice.id);
  const roof = inspection(page).locator('[data-level="roof"]');
  await precondition(roof, 'the inspection offers Roof').toBeEnabled();
  await roof.click();
  await precondition(page.locator('#zombie-inspection-close'), 'the card can close').toBeEnabled();
  await page.locator('#zombie-inspection-close').click();
  await pollPrecondition(tiles, 'the roof covers the explored floor').toBeLessThan(before);
  await capture(page, testInfo, 'roof');
  // SPEC §21.6: the same footprint cut away at its first floor.
  await clickTile(page, choice.door.x, choice.door.y);
  const first = inspection(page).locator('[data-level="1"]');
  await precondition(first, 'the inspection offers the first floor').toBeEnabled();
  await first.click();
  await page.locator('#zombie-inspection-close').click();
  await pollPrecondition(() => readState(page, id => window.__survival.counts.levels?.[id], choice.id),
    'the cutaway shows the first floor').toBe(2);
  await capture(page, testInfo, 'cutaway-first-floor');
});

test('headquarters inspection', async ({ page }, testInfo) => {
  await sandbox(page);
  await inspect(page);
  await precondition(inspection(page), 'the inspection displays housing and storage').toContainText(/housing.*storage/is);
  await capture(page, testInfo, 'inspection');
});

test('controlled demolition from the warning card to the open lot', async ({ page }, testInfo) => {
  const target = await demolitionFixture(page, 'controlled');
  await precondition(inspection(page).locator('.survival-demolition-warnings'),
    'the card lists the rubble warning').toContainText('Rubble will block the footprint until cleared');
  await capture(page, testInfo, 'demolition-warning');
  await confirmDemolition(page, target, 'controlled');
  precondition(await workDemolition(page, target), 'the charges have been planted').toBe(true);
  const pause = () => readState(page, () => window.__game.api.zombie.setPauseReason('manual', true).manual);
  precondition(await pause(), 'the fuse is paused for the two views').toBe(true);
  const counts = () => readState(page, () => window.__survival.counts);
  await pollPrecondition(async () => (await counts()).chargeIds, 'the entrance has charge boxes').toContain(target.id);
  await capture(page, testInfo, 'demolition-charges');
  await demolitionMap(page, target);
  await pollPrecondition(async () => (await counts()).demolition?.[target.id],
    'the map shows the countdown').toMatch(/Demolition in \d+ s/);
  await capture(page, testInfo, 'demolition-tactical-before');
  await page.keyboard.press('Tab');
  await pollPrecondition(() => readState(page, () => window.__survival.view),
    'the first-person view is restored').toBe('first-person');
  await place(page, target.street, target.yaw, -.2);
  // Advance to the middle of the effect and freeze simulation time for capture.
  const elapsed = await readState(page, id => {
    const { api: { zombie: api }, state } = window.__game;
    const fuse = api.demolitionStatus(id).active?.fuse;
    if (!(fuse > 0)) return null;
    api.setPauseReason('manual', false);
    api.step(fuse + .7);
    api.setPauseReason('manual', true);
    const notice = state.zombie.survivalNotice;
    return notice?.kind === 'demolished' && notice.id === id ? state.time - notice.time : null;
  }, target.id);
  precondition(elapsed, 'the completion notice is in the middle of its dust effect').toBeGreaterThan(.5);
  await pollPrecondition(async () => (await counts()).dustIds, 'the dust cloud is visible').toContain(target.id);
  await capture(page, testInfo, 'demolition-dust');
  await readState(page, () => {
    const api = window.__game.api.zombie;
    api.setPauseReason('manual', false);
    api.step(2);
    api.setPauseReason('manual', true);
  });
  await pollPrecondition(async () => (await counts()).dustIds, 'the dust cloud has dispersed').not.toContain(target.id);
  await pollPrecondition(async () => (await counts()).facadeIds, 'the facade has gone').not.toContain(target.id);
  await capture(page, testInfo, 'demolition-rubble');
  await demolitionMap(page, target);
  await pollPrecondition(async () => (await counts()).demolished?.[target.id],
    'the map shows the rubble footprint').toBe(target.area);
  await capture(page, testInfo, 'demolition-tactical-after');
  // Clearing the rubble leaves an open lot: no shell stubs stand on cleared tiles.
  await page.keyboard.press('Tab');
  await pollPrecondition(() => readState(page, () => window.__survival.view),
    'the first-person view is restored').toBe('first-person');
  const cleared = await readState(page, id => {
    const { api: { zombie: api }, state } = window.__game, b = state.zombie.city.buildings[id - 1];
    return api.clearRubbleRect(b.x, b.y, b.x + b.w - 1, b.y + b.h - 1).cleared;
  }, target.id);
  precondition(cleared, 'the whole footprint was cleared').toBe(target.area);
  await place(page, target.street, target.yaw, -.2);
  await capture(page, testInfo, 'demolition-cleared');
});

test('player defeat', async ({ page }, testInfo) => {
  await defeat(page);
  await capture(page, testInfo, 'defeat');
});

// SPEC §19.1: from the highest roof the whole city reads through the haze.
test('far skyline from the tallest roof', async ({ page }, testInfo) => {
  await sandbox(page);
  const view = await readState(page, async () => {
    const { N, W } = await import('/src/sim/zombie/graph.js');
    const { city } = window.__game.state.zombie;
    const tall = city.buildings.filter(b => b.claimable).sort((a, b) => b.height - a.height || a.id - b.id)[0];
    // SPEC §21.5: a stair core's roof door is the standable deck tile.
    const stair = tall.cores?.[0]?.roofDoor ?? tall.layout.stair, x = stair % W + .5, y = Math.floor(stair / W) + .5;
    // Look across the longest diagonal of the map.
    const tx = x < W / 2 ? W - 4 : 4, ty = y < W / 2 ? W - 4 : 4;
    return { node: stair + N, yaw: Math.atan2(tx - x, y - ty), pitch: -.08 };
  });
  await place(page, view.node, view.yaw, view.pitch);
  await capture(page, testInfo, 'skyline');
});

// SPEC §21.5-21.6: an intact building of three or more storeys, emptied,
// with the views of its stair core, an upper room and its roof door.
async function storeyFixture(page) {
  return JSON.parse(await readState(page, async () => JSON.stringify(await (async () => {
    const { W, N, nodeAt, graph, centerOf } = await import('/src/sim/zombie/graph.js');
    const { citySight } = await import('/src/sim/zombie/city-edges.js');
    const { state, api } = window.__game, z = state.zombie;
    const clearFlights = b => b.storeys.every(l => !z.rubble[nodeAt(b.cores[0].up, l.level)]);
    const b = z.city.buildings.filter(b => b.claimable && b.floors >= 3 && b.cores?.length === 1 &&
      b.id !== z.hq.candidateId && clearFlights(b))
      .sort((a, b) => (a.condition === 'intact' ? 0 : 1) - (b.condition === 'intact' ? 0 : 1) || a.id - b.id)[0];
    if (!b) return { why: z.city.buildings.map(b => [b.archetype, b.floors, b.condition, b.claimable, b.cores?.length]) };
    api.zombie.debugSweepBuilding(b.id, true);
    const g = graph(state), core = b.cores[0], dir = core.direction === 'n' ? -1 : 1;
    const ux = core.up % W + .5, uy = Math.floor(core.up / W) + .5;
    const look = (node, tx, ty, pitch) => {
      const p = centerOf(node);
      return { node, yaw: Math.atan2(tx - p.x, p.y - ty), pitch };
    };
    const step = { n: -W, s: W, e: 1, w: -1 };
    const upper = b.storeys[1];
    const win = upper.windows.map(w => ({ w, inner: [2, 1].map(n => w.node - n * step[w.side]).find(t => g.walk[t] &&
      z.buildingAt[t % N] === b.id && citySight(state, centerOf(t), centerOf(w.node), true)) }))
      .find(c => c.inner !== undefined);
    const roof = [2, 3].map(n => N + core.down - dir * n * W).find(t => g.roof[t % N] && z.buildingAt[t % N] === b.id);
    return {
      id: b.id, floors: b.floors, up: core.up, down: core.down, direction: core.direction,
      foot: look(nodeAt(core.up, 2), ux, uy + dir, .22),
      well: look(nodeAt(core.down, 3), ux, uy + dir, -.55),
      window: win && look(win.inner, win.w.x + .5 + (step[win.w.side] === 1 ? .5 : step[win.w.side] === -1 ? -.5 : 0),
        win.w.y + .5 + (step[win.w.side] === W ? .5 : step[win.w.side] === -W ? -.5 : 0), -.04),
      roof: roof !== undefined && look(roof, ux + .5, uy + dir * .5, .08)
    };
  })().catch(error => ({ why: String(error.stack) })))));
}

test('storeys: stair core, half-landing, upper room and roof door', async ({ page }, testInfo) => {
  await sandbox(page);
  const f = await storeyFixture(page);
  precondition(f?.id, 'a building of three or more storeys with clear flights exists').toBeGreaterThan(0);
  await place(page, f.foot.node, f.foot.yaw, f.foot.pitch);
  await capture(page, testInfo, 'stairs-foot');
  await place(page, f.well.node, f.well.yaw, f.well.pitch);
  await capture(page, testInfo, 'stairs-well');
  // Freeze a climb halfway: the player stands on the half-landing.
  await place(page, f.up, 0, 0);
  await readState(page, async ({ f }) => {
    const { flightPose, surfaceHeight, graph } = await import('/src/sim/zombie/graph.js');
    const { state } = window.__game, p = state.zombie.player;
    const edge = graph(state).adj[f.up].find(e => e.transition === 'city-flight');
    p.climb = { from: f.up, to: edge.node, total: edge.seconds, remaining: edge.seconds / 2,
      direction: edge.direction, transition: edge.transition };
    Object.assign(p, flightPose(p.climb));
    p.h = surfaceHeight(state, p);
    // Face the second half-flight, which rises back toward the down column.
    p.yaw = Math.atan2(.35, f.direction === 'n' ? -1 : 1);
    p.pitch = .08;
    state.speed = 0;
  }, { f });
  await pollPrecondition(() => readState(page, () => {
    const { camera, player } = window.__survival;
    return Math.hypot(camera.x - player.x, camera.y - player.y) < .01 && Math.abs(camera.h - player.h) < .01;
  }), 'the camera is on the half-landing').toBe(true);
  await capture(page, testInfo, 'stairs-landing');
  await readState(page, () => { const { state } = window.__game; delete state.zombie.player.climb; state.speed = 1; });
  precondition(f.window?.node, 'storey 1 has a window with a free tile inside').toBeGreaterThan(0);
  await place(page, f.window.node, f.window.yaw, f.window.pitch);
  await capture(page, testInfo, 'upper-room-window');
  precondition(f.roof?.node, 'the roof has a standable tile in front of the stair house').toBeGreaterThan(0);
  await place(page, f.roof.node, f.roof.yaw, f.roof.pitch);
  await capture(page, testInfo, 'roof-door');
});

// SPEC §19.3, 19.9: statuses on the Tactical map, from swept, infested,
// secured and compromised buildings.
async function statusFixture(page) {
  return readState(page, async () => {
    const { damageBarricade, secureBuildingEntrance, refreshStatuses } = await import('/src/sim/zombie/clearance.js');
    const { state, api } = window.__game, z = state.zombie;
    const ext = b => b.doors.filter(d => d.kind !== 'interior');
    const near = z.city.buildings.filter(b => b.claimable && b.id !== z.hq.candidateId &&
      !z.survivors.some(g => g.buildingId === b.id))
      .sort((a, b) => Math.hypot(a.x - z.keep.x, a.y - z.keep.y) - Math.hypot(b.x - z.keep.x, b.y - z.keep.y));
    const infested = near.find(b => z.zombies.some(a => z.buildingAt[a.node % 4096] === b.id));
    api.zombie.debugSweepBuilding(infested.id, false);
    const open = near.filter(b => b !== infested && ext(b).every(d => d.state === 'open'));
    const [cleared, secured, broken] = open;
    for (const b of [cleared, secured, broken]) api.zombie.debugSweepBuilding(b.id, true);
    state.salvage = 500;
    for (const b of [secured, broken]) ext(b).forEach((_, i) => secureBuildingEntrance(state, b.id, i, 5));
    damageBarricade(state, secured, ext(secured)[0], 70);
    damageBarricade(state, broken, ext(broken)[0], 1000);
    refreshStatuses(state);
    api.zombie.revealMap();
    const door = ext(secured)[0];
    return { infested: infested.id, secured: secured.id, door: { node: door.node, outside: door.outside, side: door.side, x: door.x, y: door.y },
      center: { x: secured.x + secured.w / 2, y: secured.y + secured.h / 2 } };
  });
}

test('Tactical status badges', async ({ page }, testInfo) => {
  await sandbox(page);
  const fixture = await statusFixture(page);
  await page.keyboard.press('Tab');
  await pollPrecondition(() => readState(page, () => window.__survival.view), 'the Tactical map is active').toBe('tactical');
  await readState(page, c => window.__zombieUi.centerOn(c), fixture.center);
  await pollPrecondition(() => readState(page, () => Object.keys(window.__survival.counts.statuses ?? {}).length),
    'several statuses are drawn').toBeGreaterThan(3);
  await capture(page, testInfo, 'status-badges');
});

test('a worn barricade and the infested card', async ({ page }, testInfo) => {
  await sandbox(page);
  const fixture = await statusFixture(page);
  const yaw = { n: Math.PI, s: 0, e: -Math.PI / 2, w: Math.PI / 2 }[fixture.door.side];
  const back = { n: -64, s: 64, e: 1, w: -1 }[fixture.door.side];
  await place(page, fixture.door.outside + back, yaw, -.05);
  await capture(page, testInfo, 'barricade');
  await readState(page, id => window.__zombieUi.perspective.inspectCandidate(id), fixture.infested);
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting), 'the infested card is open').toBe(fixture.infested);
  await capture(page, testInfo, 'status-card');
});

// SPEC §18.9 / §21.6 budget probe: first-person frame times in the densest
// district (four headings) and while climbing a flight. Logged, not asserted:
// FPS on the dev machine is a desktop figure, not a Chromebook one.
async function frameStats(page, seconds) {
  return page.evaluate(seconds => new Promise(resolve => {
    const times = [];
    let last = performance.now();
    const end = last + seconds * 1000;
    const tick = now => {
      times.push(now - last);
      last = now;
      if (now < end) requestAnimationFrame(tick);
      else {
        const sorted = times.slice(1).sort((a, b) => a - b);
        const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
        resolve({ fps: 1000 / mean, p95: sorted[Math.floor(sorted.length * .95)], max: sorted.at(-1), n: sorted.length });
      }
    };
    requestAnimationFrame(tick);
  }), seconds);
}

test('perf probe: densest district and a stair climb', async ({ page }) => {
  await sandbox(page);
  const spot = await readState(page, async () => {
    const { W, graph, nodeAt } = await import('/src/sim/zombie/graph.js');
    const { state } = window.__game, z = state.zombie, { walk } = graph(state);
    let best = null;
    for (let tile = 0; tile < W * W; tile++) {
      if (!walk[tile] || z.buildingAt[tile]) continue;
      const x = tile % W, y = Math.floor(tile / W);
      const score = z.city.buildings.filter(b => b.claimable &&
        Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y) < 12).reduce((sum, b) => sum + b.floors, 0);
      if (!best || score > best.score) best = { tile, score };
    }
    const b = z.city.buildings.find(b => b.claimable && b.floors >= 2 && b.cores?.length === 1 &&
      b.id !== z.hq.candidateId && b.storeys.every(l => !z.rubble[nodeAt(b.cores[0].up, l.level)]));
    window.__game.api.zombie.debugSweepBuilding(b.id, true);
    return { tile: best.tile, up: b.cores[0].up, yaw: b.cores[0].direction === 'n' ? 0 : Math.PI };
  });
  for (let heading = 0; heading < 4; heading++) {
    await place(page, spot.tile, heading * Math.PI / 2, 0);
    const s = await frameStats(page, 3);
    console.log(`[perf] densest district, heading ${heading}: fps ${s.fps.toFixed(1)} · p95 ${s.p95.toFixed(1)} ms · max ${s.max.toFixed(1)} ms · n ${s.n}`);
  }
  await place(page, spot.up, spot.yaw, .15);
  await page.keyboard.down('w');
  try {
    const s = await frameStats(page, 2.5);
    console.log(`[perf] stair climb: fps ${s.fps.toFixed(1)} · p95 ${s.p95.toFixed(1)} ms · max ${s.max.toFixed(1)} ms · n ${s.n}`);
  } finally {
    await page.keyboard.up('w');
  }
});
