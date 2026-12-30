// SPEC §21, headless. All nodes below use the public graph encoding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createZombieState, serializeZombie, deserializeZombie, stepZombie, zombieApi } from '../src/sim/zombie/zombie.js';
import { W, N, graph, centerOf, nodeAt, levelOf, storeyOf, route, surfaceHeight, canStand } from '../src/sim/zombie/graph.js';
import { tiles, validateLayout } from '../src/sim/zombie/city-layout.js';
import { refreshEdges } from '../src/sim/zombie/city.js';
import { citySight } from '../src/sim/zombie/city-edges.js';
import { initFog, visibility } from '../src/sim/zombie/fog.js';
import { buildingStoreys, buildingFog, stairCores, playerStorey, buildingStats } from '../src/sim/zombie/survival.js';
import { playerInteraction, stepPlayer, setPlayerInput, usePlayer } from '../src/sim/zombie/player.js';
import { buildingStatus, refreshStatuses, noise } from '../src/sim/zombie/clearance.js';
import { orderDemolition, stepDemolition, demolitionStatus } from '../src/sim/zombie/demolition.js';
import { spawnZombie } from '../src/sim/zombie/combat.js';
import { setPath, walk } from '../src/sim/zombie/work.js';
import { setRubbleTile } from '../src/sim/zombie/terrain.js';

const city = CONFIG.zombie.survival.city;
const start = seed => createZombieState(seed, { campaign: 'survival' });
const stand = (unit, node) => Object.assign(unit, centerOf(node), { node });
const rise = CONFIG.zombie.keepHeight / 3;

function fixture(match = b => b.floors === 4 && b.condition === 'intact') {
  for (let seed = 0; seed < 20; seed++) {
    const state = start(seed), z = state.zombie;
    const b = z.city.buildings.find(b => b.claimable && match(b, z) && !z.survivors.some(g => g.buildingId === b.id));
    if (b) return { state, z, b, core: b.cores[0] };
  }
  assert.fail('Missing storey fixture');
}

test('v4 density, dimensions, larger rooms, stacked cores and accessible storeys over 20 seeds', t => {
  const types = new Set(), counts = [], coverage = [], occupied = new Set();
  let upstairsGroup = false, furnishedArea = 0, blockers = 0;
  for (let seed = 0; seed < 20; seed++) {
    const state = start(seed), z = state.zombie, buildings = z.city.buildings;
    const share = buildings.reduce((sum, b) => sum + b.w * b.h, 0) / N;
    assert.ok(buildings.length >= 26 && buildings.length <= 36 && share >= .40 && share <= .50);
    counts.push(buildings.length);
    coverage.push(share);
    for (const b of buildings) {
      const spec = city.dimensions[b.archetype];
      for (const key of ['w', 'h', 'floors']) assert.ok(b[key] >= spec[key][0] && b[key] <= spec[key][1]);
      if (!b.claimable) continue;
      types.add(b.archetype);
      assert.equal(b.storeys.length, b.floors);
      assert.equal(b.cores.length, b.archetype === 'school' ? 2 : Number(b.floors > 1 || b.archetype === 'parking'));
      assert.equal(b.storeys.flatMap(l => l.containers).length, city.containers[b.use].length);
      for (const [s, layout] of b.storeys.entries()) {
        furnishedArea += b.w * b.h;
        blockers += layout.props.filter(p => p.blocking).length;
        assert.equal(layout.level, s ? s + 1 : 0);
        assert.ok(validateLayout(b, layout));
        const service = layout.rooms.filter(r => r.w < 3 || r.h < 3);
        assert.ok(service.length <= 1 && service.every(r => r.kind === 'storeroom' && r.w >= 2 && r.h >= 2));
        for (const core of b.cores) {
          assert.deepEqual(core.tiles, [core.up, ...core.midLanding, core.down]);
          assert.equal(Math.abs(core.up - core.midLanding[0]), W);
          assert.equal(Math.abs(core.down - core.up), 1);
          assert.ok(layout.doors.some(d => d.node === nodeAt(core.down, layout.level) && d.kind === 'interior'));
        }
      }
    }
    for (const a of z.zombies) occupied.add(storeyOf(a.node));
    upstairsGroup ||= z.survivors.some(g => g.layer > 1);
  }
  assert.deepEqual(types, new Set(Object.keys(city.dimensions)));
  assert.deepEqual(occupied, new Set([0, 1, 2, 3]));
  assert.ok(upstairsGroup);
  t.diagnostic(`${(100 * blockers / furnishedArea).toFixed(2)} blocking props per 100 interior tiles`);
  t.diagnostic(`20 seeds: ${Math.min(...counts)}–${Math.max(...counts)} buildings, ${(100 * Math.min(...coverage)).toFixed(2)}–${(100 * Math.max(...coverage)).toFixed(2)}% coverage`);
});

test('street to top floor to roof uses every timed switchback, with no deck joins from indoors', () => {
  const { state, b, core } = fixture(), nav = graph(state);
  assert.equal(nav.adj.length, 5 * N);
  assert.equal(graph(createZombieState(0)).adj.length, 2 * N);
  const path = route(state, b.doors[0].outside, nodeAt(core.roofDoor, 1), { hostile: true });
  const climbs = path.slice(1).flatMap((node, i) => levelOf(node) === levelOf(path[i]) ? [] :
    [nav.adj[path[i]].find(e => e.node === node)]);
  assert.deepEqual(climbs.map(e => storeyOf(e.node)), [1, 2, 3, null]);
  assert.ok(climbs.every(e => e.climb && e.transition === 'city-flight' && e.seconds === city.flightSeconds));
  for (const l of b.storeys.slice(1)) {
    assert.ok(canStand(nav, l.stair));
    assert.equal(nav.components[l.stair], -1);
    for (const room of l.rooms) assert.ok(route(state, b.doors[0].outside, tiles(room)));
  }
  assert.equal(canStand(nav, nodeAt(b.doors[0].outside, 2)), false);
  if (b.archetype === 'apartment') assert.equal(buildingStats(b).housing, 7 * city.hq.apartment.perFlat);
});

test('a blocked flight names the obstruction and clearing it with E reconnects upstairs', () => {
  const { state, z, b, core } = fixture((b, z) => b.storeys.some(l => l.level > 1 && z.rubble[l.stair]));
  const l = b.storeys.find(l => z.rubble[l.stair]);
  stand(z.player, nodeAt(core.down, l.level));
  z.player.yaw = -Math.PI / 2;
  const roof = nodeAt(core.roofDoor, 1);
  assert.equal(route(state, b.doors[0].outside, roof), null);
  const prompt = playerInteraction(state, 'clear');
  assert.equal(prompt.reason, city.landingReason);
  usePlayer(state, 'clear');
  stepPlayer(state, prompt.duration);
  assert.ok(route(state, b.doors[0].outside, roof));
});

test('upper windows see out only, with no sight or fog transfer through floors', () => {
  const delta = { n: -W, s: W, e: 1, w: -1 };
  const { state, z, b } = fixture((b, z) => b.floors === 4 && b.condition === 'intact' &&
    b.storeys[1].windows.some(w => z.roads[w.node % N + delta[w.side]] && !z.props[w.node]));
  const window = b.storeys[1].windows.find(w => z.roads[w.node % N + delta[w.side]] && graph(state).walk[w.node]);
  assert.ok(window);
  const street = window.node % N + delta[window.side], p = stand(z.player, window.node);
  assert.ok(citySight(state, p, centerOf(street)));
  assert.ok(!citySight(state, centerOf(street), p));
  for (const level of [0, 1, 3, 4]) assert.ok(!citySight(state, p, centerOf(nodeAt(window.node % N, level))));
  initFog(state);
  assert.equal(visibility(state, p.x, p.y, 2), 2);
  assert.equal(visibility(state, p.x, p.y, 0), 0);
  assert.equal(visibility(state, p.x, p.y, 3), 0);
  const fog = buildingFog(state, b.id);
  assert.ok(fog[1].visible.some(Boolean));
  assert.ok(fog[0].explored.every(v => !v));
});

test('noise travels one flight and an indoor hunter follows down from storey 2, then returns', () => {
  const { state, z, b, core } = fixture();
  z.zombies = [];
  const home = nodeAt(core.down, 3), p = z.player;
  const hunter = spawnZombie(state, { ...centerOf(home), exact: true, ambient: 'dormant' });
  stand(hunter, home);
  Object.assign(hunter, { home: b.id, homeNode: home, dormant: true });
  stand(p, core.up);
  assert.equal(noise(state, p.x, p.y, p.layer), 0);
  stand(p, nodeAt(core.up, 2));
  assert.equal(noise(state, p.x, p.y, p.layer), 1);
  stepZombie(state);
  assert.equal(hunter.climb.to, p.node);
  const advanceUntil = (condition, seconds) => {
    for (let i = 0; i < seconds / CONFIG.zombie.dt && !condition(); i++) stepZombie(state);
    assert.ok(condition());
  };
  advanceUntil(() => hunter.layer === 2, 3);
  stand(p, core.up);
  advanceUntil(() => hunter.layer === 0, 6);
  stand(p, z.hq.entrances[0].node);
  advanceUntil(() => hunter.layer === 3 && hunter.dormant, city.clearance.leashSeconds + CONFIG.zombie.survival.giveUpSeconds + 10);
});

test('clearance needs the top rooms and demolition waits for people on storey 3', () => {
  const { state, z, b, core } = fixture();
  z.zombies = [];
  b.seen = b.storeys.slice(0, -1).flatMap(l => l.rooms.flatMap(tiles));
  refreshStatuses(state);
  assert.ok(!b.cleared);
  assert.equal(buildingStatus(state, b.id).roomsTotal - buildingStatus(state, b.id).roomsSeen, b.storeys[3].rooms.length);
  for (const room of b.storeys[3].rooms) b.seen.push(...tiles(room).slice(0, Math.ceil(room.w * room.h / 2)));
  refreshStatuses(state);
  assert.ok(b.cleared);
  assert.ok(orderDemolition(state, b.id, 'manual').ok);
  b.demolition.progress = b.demolition.required;
  const top = nodeAt(core.down, 4);
  stand(z.player, top);
  stepDemolition(state, 1);
  assert.ok(demolitionStatus(state, b.id).active.held);
  const enemy = spawnZombie(state, { ...centerOf(top), exact: true });
  stand(enemy, top);
  stand(z.player, b.doors[0].outside);
  stepDemolition(state, 1);
  assert.equal(enemy.hp, 0);
  assert.ok(!canStand(graph(state), top));
  assert.deepEqual(buildingStoreys(state, b.id), []);
});

test('walked player and civilian flights have continuous height and v16 preserves live storey state', () => {
  const { state, z, b, core } = fixture(), p = z.player;
  const from = nodeAt(core.up, 2), to = nodeAt(core.down, 3);
  const door = b.storeys[3].doors.at(-1);
  door.state = 'jammed';
  refreshEdges(state);
  const cache = z.caches.find(c => c.layer > 1);
  cache.amount = 0;
  const pile = b.storeys[3].rooms.flatMap(tiles).find(n => graph(state).walk[n]);
  setRubbleTile(state, pile % W, Math.floor(pile % N / W), true, 4);
  stand(p, from);
  initFog(state);
  assert.equal(playerInteraction(state, 'ascend'), null);
  setPlayerInput(state, { forward: 1, yaw: core.direction === 'n' ? 0 : Math.PI });
  const c = stand({ id: state.nextId++, job: 'idle', home: 'keep', site: null, work: { load: 0 } }, from);
  z.civilians.push(c);
  setPath(state, c, [to], 'moving', W, N);
  for (const portion of [1 / 6, 1 / 3]) {
    stepPlayer(state, city.flightSeconds * portion);
    walk(state, c, city.flightSeconds * portion, W, N);
    assert.ok(Math.abs(surfaceHeight(state, c) - p.h) < 1e-6);
    assert.ok(p.h > rise && p.h < 2 * rise);
  }
  assert.ok(Math.abs(p.h - 1.5 * rise) < 1e-6);
  assert.equal(playerStorey(state).eyeHeight, p.h + CONFIG.zombie.commander.eyeHeight);
  const saved = JSON.parse(serializeZombie(state));
  assert.equal(saved.version, 16);
  assert.ok(saved.state.zombie.city.buildings.every(b => !b.storeys && !b.layout && !b.cores));
  const copy = deserializeZombie(JSON.stringify(saved)), other = copy.zombie;
  assert.deepEqual(other.player.climb, p.climb);
  assert.deepEqual(other.civilians[0].work.climb, c.work.climb);
  assert.deepEqual(other.zombies.map(a => a.layer), z.zombies.map(a => a.layer));
  assert.deepEqual(other.fog.explored, z.fog.explored);
  assert.deepEqual(buildingStoreys(copy, b.id), buildingStoreys(state, b.id));
  assert.equal(other.caches.find(c => c.id === cache.id).amount, 0);
  assert.equal(other.rubble[pile], 1);
  assert.deepEqual(stairCores(copy, b.id), b.cores);
  stepPlayer(copy, city.flightSeconds / 2);
  assert.equal(other.player.node, to);
  assert.equal(playerStorey(copy).storey, 2);
  // Crossing the landing sideways must not accidentally start a descent.
  setPlayerInput(copy, { forward: 1, yaw: -Math.PI / 2 });
  stepPlayer(copy, 1 / CONFIG.zombie.survival.player.walkSpeed);
  assert.equal(other.player.node, nodeAt(core.up, 3));
  assert.ok(!other.player.climb);
  saved.version = 15;
  assert.throws(() => deserializeZombie(JSON.stringify(saved)), /This Survival save predates the multi-storey update/);
  assert.equal(zombieApi(() => state).loadZombie(JSON.stringify(saved)).reason,
    'This Survival save predates the multi-storey update');
});
