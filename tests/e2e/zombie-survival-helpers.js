import { expect } from '@playwright/test';
import { action, pollPrecondition, precondition, readState } from './helpers.js';

export const firstPerson = page => page.locator('#zombie-commander canvas');
export const inspection = page => page.locator('#zombie-inspection');
export const restart = page => page.getByRole('button', { name: 'Restart from checkpoint', exact: true });
export const player = page => readState(page, () => window.__game.state.zombie.player);
export const group = page => readState(page, () => window.__game.state.zombie.survivors[0]);

export async function openTitle(page) {
  // Fix the map across captures and functional runs while using the title action.
  await page.addInitScript(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint32Array && array.length === 1) {
        array[0] = 42;
        return array;
      }
      return random(array);
    };
  });
  await page.goto('/');
  await pollPrecondition(() => readState(page, () =>
    !!window.__zombieUi && window.__game?.state.phase === 'title'), 'the title has loaded').toBe(true);
}

export async function ready(page) {
  await pollPrecondition(() => readState(page, () => {
    const view = window.__survival;
    return window.__zombieUi.lastState === window.__game.state && view?.ready &&
      view.view === 'first-person' && !!view.camera && window.__commander.stats().drawCalls > 0;
  }), 'the first-person scene has rendered').toBe(true);
  await precondition(firstPerson(page), 'the first-person canvas is visible').toBeVisible();
}

export async function startSurvival(page) {
  await openTitle(page);
  const start = action(page, 'stageSurvival');
  await precondition(start, 'the title offers Survival Campaign').toBeEnabled();
  await start.click();
  await pollPrecondition(() => readState(page, () => window.__game.state.zombie?.campaign),
    'the campaign has started').toBe('survival');
  await ready(page);
}

export async function sandbox(page) {
  await startSurvival(page);
  const result = await readState(page, () => {
    const api = window.__game.api.zombie;
    if (!api.debugEnter().ok) return false;
    return api.debugSet('unlimitedSalvage', false).ok && api.debugStatus().active;
  });
  precondition(result, 'the Survival sandbox has normal stock limits').toBe(true);
  await ready(page);
}

export async function place(page, node, yaw = 0, pitch = 0) {
  const result = await readState(page, ({ node, yaw, pitch }) =>
    window.__game.api.zombie.debugPlacePlayer(node, yaw, pitch), { node, yaw, pitch });
  precondition(result?.ok, 'the requested player position is standable').toBe(true);
  await pollPrecondition(() => readState(page, ({ node, yaw, pitch }) => {
    const { camera, player } = window.__survival;
    return camera?.node === node && player.node === node &&
      Math.hypot(camera.x - player.x, camera.y - player.y) < .01 &&
      Math.abs(camera.yaw - yaw) < .01 && Math.abs(camera.pitch - pitch) < .01;
  }, { node, yaw, pitch }), 'the camera has reached the placed player').toBe(true);
}

export async function prompt(page, type, label) {
  await pollPrecondition(() => readState(page, () => window.__game.api.zombie.playerInteraction()?.type),
    'the player is in reach of the ' + type + ' target').toBe(type);
  await expect.poll(() => readState(page, () => window.__survival.prompt)).toMatch(label);
  await expect(page.locator('.commander-prompt')).toContainText(label);
}

export async function use(page, done) {
  // Keep E down until the simulation samples it, even on a slow frame.
  await page.keyboard.down('e');
  try {
    await expect.poll(done).toBe(true);
  } finally {
    await page.keyboard.up('e');
  }
}

export async function recruit(page) {
  const first = await group(page);
  precondition(first?.situation, 'the first group is trapped').toBe('trapped');
  await place(page, first.node);
  await pollPrecondition(async () => (await group(page)).state, 'the SOS group is spotted').toBe('spotted');
  await prompt(page, 'contact', /contact|talk/i);
  await use(page, async () => (await group(page)).state === 'contacted');
  const cleared = await readState(page, () => {
    const { state, api } = window.__game;
    const tiles = state.zombie.survivors[0].need.tiles;
    for (const tile of tiles) {
      const x = tile % 64, y = Math.floor(tile / 64);
      api.zombie.clearRubbleRect(x, y, x, y);
    }
    return tiles.length > 0 && tiles.every(tile => !state.zombie.rubble[tile]);
  });
  precondition(cleared, 'the trapped group has a route out').toBe(true);
  await prompt(page, 'follow', /come with me|follow/i);
  await use(page, async () => (await group(page)).state === 'following');
  await expect.poll(() => readState(page, () => window.__survival.objectives)).toContain('Bring them home');
  return first;
}

export async function inspect(page) {
  const candidates = await readState(page, async () => {
    const { buildingName } = await import('/src/ui/zombie-survival-view.js');
    const { candidates, hq, city, zombies } = window.__game.state.zombie;
    return candidates.filter(c => c.id !== hq.candidateId && c.floors > 1 &&
      zombies.every(z => Math.hypot(z.x - c.door.x, z.y - c.door.y) > 8)).slice(0, 6).map(choice => {
      const building = city.buildings[choice.id - 1];
      return { ...choice, name: buildingName(building), entrances: building.doors.filter(d => d.kind !== 'interior') };
    });
  });
  precondition(candidates.length, 'an unclaimed headquarters candidate exists').toBeGreaterThan(0);
  // Neighbouring facades can share a doorway's view: use the first candidate
  // whose own façade is the inspection target from its door.
  let candidate = null;
  for (const choice of candidates) {
    await place(page, choice.door.node, choice.door.side === 'n' ? Math.PI : 0);
    const id = await readState(page, () => window.__game.api.zombie.playerInteraction('inspect')?.id);
    if (id === choice.id) { candidate = choice; break; }
  }
  precondition(candidate, 'the player faces a chosen candidate').toBeTruthy();
  await page.keyboard.press('i');
  await precondition(inspection(page), 'the inspection card is open').toBeVisible();
  await pollPrecondition(() => readState(page, () => window.__survival.inspecting),
    'the card is for the selected building').toBe(candidate.id);
  return candidate;
}

// SPEC §19 seeds zombies in many buildings; tests about something else run
// in a sandbox without them so a waking zombie cannot interfere.
export async function calm(page) {
  await readState(page, () => { window.__game.state.zombie.zombies = []; });
}

export async function encounter(page) {
  await sandbox(page);
  const node = await readState(page, async () => {
    const { graph, W } = await import('/src/sim/zombie/graph.js');
    const { state } = window.__game;
    const { walk, adj } = graph(state);
    return walk.findIndex((_, tile) => tile % W > 2 && tile % W < W - 3 &&
      [tile, tile - W, tile - 2 * W, tile + W, tile + 1, tile - 1]
        .every(i => walk[i] && !state.zombie.rubble[i] && !state.zombie.buildingAt[i]) &&
      adj[tile].some(edge => edge.node === tile - W) &&
      state.zombie.zombies.every(z => Math.hypot(z.x - tile % W, z.y - Math.floor(tile / W)) > 8));
  });
  precondition(node, 'there is a clear lane for melee').toBeGreaterThan(0);
  await place(page, node, 0, -.22);
  const enemy = await readState(page, async () => {
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { state } = window.__game;
    const p = state.zombie.player;
    const unit = spawnZombie(state, { x: Math.floor(p.x), y: Math.floor(p.y) - 1, exact: true,
      ambient: 'wanderer', kind: 'shambler' });
    return { id: unit.id, hp: unit.hp, yaw: Math.atan2(unit.x - p.x, p.y - unit.y) };
  });
  precondition(enemy.hp, 'the spawned shambler is at full strength').toBe(36);
  await place(page, node, enemy.yaw, -.22);
  await pollPrecondition(() => readState(page, id => window.__commander.zombieIds().includes(id), enemy.id),
    'the shambler is in the visible figure set').toBe(true);
  await firstPerson(page).click();
  await pollPrecondition(() => readState(page, () =>
    document.pointerLockElement === document.querySelector('#zombie-commander canvas')),
  'the browser granted pointer lock').toBe(true);
  return enemy.id;
}

export async function swing(page, id) {
  await pollPrecondition(() => readState(page, id => {
    const { zombies, player: p } = window.__game.state.zombie;
    const enemy = zombies.find(z => z.id === id);
    if (!enemy || !enemy.hp || p.swing || !p.alive || p.stamina < 12) return false;
    const dx = enemy.x - p.x, dy = enemy.y - p.y;
    return Math.hypot(dx, dy) <= 1.4 && Math.cos(Math.atan2(dx, -dy) - p.yaw) >= Math.cos(40 * Math.PI / 180);
  }, id), 'a live shambler is inside the crowbar arc and the player is ready').toBe(true);
  await page.mouse.down();
  await page.mouse.up();
}

export async function defeat(page) {
  await startSurvival(page);
  await pollPrecondition(async () => (await player(page)).layer, 'the player has a ground pose').toBe(0);
  const opening = await player(page);
  precondition(opening.node, 'the player is inside at the refuge entrance')
    .toBe(await readState(page, () => window.__game.state.zombie.keep.door.node));
  // Keep the live checkpoint. Entering the debug sandbox would remove it.
  const count = await readState(page, async () => {
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { state } = window.__game;
    const p = state.zombie.player;
    for (let i = 0; i < 3; i++) {
      spawnZombie(state, { x: Math.floor(p.x), y: Math.floor(p.y), exact: true, ambient: 'wanderer' });
    }
    return state.zombie.zombies.filter(z => z.hp > 0 && Math.hypot(z.x - p.x, z.y - p.y) < .8).length;
  });
  precondition(count, 'three shamblers surround the player').toBe(3);
  await readState(page, () => window.__game.api.zombie.step(6));
  await expect.poll(() => readState(page, () => window.__game.state.phase)).toBe('defeat');
  await expect(page.getByRole('dialog', { name: 'Defeat' })).toContainText('You are down');
  await expect(restart(page)).toBeVisible();
  return opening;
}
