import { test } from '@playwright/test';
import { pollPrecondition, precondition, readState } from '../e2e/helpers.js';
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

async function faceGroup(page, index, pitch = 0) {
  const approach = await readState(page, async index => {
    const { W, graph } = await import('/src/sim/zombie/graph.js');
    const { state } = window.__game;
    const { survivors, sites } = state.zombie;
    const group = survivors[index], site = sites.find(s => s.building === group.buildingId);
    const dx = (group.x - site.x - 1.5) / 2, dy = (group.y - site.y - 1.5) / 2;
    const step = dy * W + dx;
    const { walk } = graph(state);
    const node = [3, 2, 1].map(n => group.node + n * step)
      .find(t => walk[t] && !state.zombie.rubble[t]);
    return { node, yaw: Math.atan2(-dx, dy) };
  }, index);
  precondition(approach.node, 'the group has a clear approach').toBeGreaterThan(0);
  await place(page, approach.node, approach.yaw, pitch);
}

test('refuge roof with the crowbar at rest', async ({ page }, testInfo) => {
  await startSurvival(page);
  const roof = await readState(page, () => window.__game.state.zombie.candidates[0].hatch.node);
  precondition((await player(page)).node, 'the player is on the refuge roof').toBe(roof);
  await pollPrecondition(() => readState(page, () => window.__survival.viewmodelVisible),
    'the hands and crowbar are visible').toBe(true);
  await capture(page, testInfo, 'roof');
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
    const { W, graph } = await import('/src/sim/zombie/graph.js');
    const { CONFIG } = await import('/src/config.js');
    const { state } = window.__game;
    const { player, survivors, sites } = state.zombie;
    const site = sites.find(s => s.building === survivors[0].buildingId);
    const dx = site.x + 1.5 - player.x, dy = site.y + 1.5 - player.y;
    const height = graph(state).deckHeight[(site.y + 1) * W + site.x + 1];
    const distance = Math.hypot(dx, dy);
    return { node: player.node, distance, yaw: Math.atan2(dx, -dy),
      pitch: Math.atan2(height - player.h - CONFIG.zombie.commander.eyeHeight, distance) };
  });
  precondition(aim.distance, 'the SOS roof is visible from a distance').toBeGreaterThan(5);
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
  await faceGroup(page, 0, -.12);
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
