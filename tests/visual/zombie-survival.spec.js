import { test } from '@playwright/test';
import { clickTile, pollPrecondition, precondition, readState } from '../e2e/helpers.js';
import {
  defeat, encounter, group, inspect, inspection, place, player, recruit, sandbox, startSurvival, swing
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
    const { W, graph, centerOf } = await import('/src/sim/zombie/graph.js');
    const { citySight } = await import('/src/sim/zombie/city-edges.js');
    const { state } = window.__game;
    const { survivors, city, buildingAt } = state.zombie;
    const group = survivors[index], building = city.buildings[group.buildingId - 1];
    const { walk } = graph(state);
    if (group.clue === 'flashlight') {
      const distance = w => Math.hypot(w.x + .5 - group.x, w.y + .5 - group.y);
      const bay = building.layout.windows.slice().sort((a, b) => distance(a) - distance(b))[0];
      if (!bay) return null;
      const step = { n: -W, s: W, e: 1, w: -1 }[bay.side];
      const parallel = Math.abs(step) === W ? 1 : W;
      const node = [3, 2, 1].flatMap(n => [0, -1, 1].map(i => bay.node + n * step + i * parallel))
        .find(t => walk[t] && !buildingAt[t] && citySight(state, centerOf(t), centerOf(bay.node)));
      if (node === undefined) return null;
      const p = centerOf(node);
      return { node, yaw: Math.atan2(bay.x + .5 - p.x, p.y - bay.y - .5), pitch: -.12 };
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
});

test('headquarters inspection', async ({ page }, testInfo) => {
  await sandbox(page);
  await inspect(page);
  await precondition(inspection(page), 'the inspection displays housing and storage').toContainText(/housing.*storage/is);
  await capture(page, testInfo, 'inspection');
});

test('player defeat', async ({ page }, testInfo) => {
  await defeat(page);
  await capture(page, testInfo, 'defeat');
});
