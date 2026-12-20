import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createZombieState } from '../src/sim/zombie/zombie.js';
import { graph, flow, route, keepPath, keepReach, invalidate, N } from '../src/sim/zombie/graph.js';
import { stepCombat } from '../src/sim/zombie/combat.js';
import { stagger } from '../src/sim/zombie/fire.js';
import { startEvacuation, stepCivilians } from '../src/sim/zombie/civilians.js';
import { logistics } from '../src/sim/zombie/logistics.js';
import { clearRubbleTile, generateRubble, isRubble, rubbleSpeedAt, rubbleVariant, setRubbleTile, terrainSize } from '../src/sim/zombie/terrain.js';
import { zombieGameAt, line, quietSiege, zombie, tile, node, position } from './zombie-helpers.js';

const R = CONFIG.zombie;
const rev = z => `${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision ?? 0}`;

test('rubble navigation: burning stagger movement also respects ground rubble and leaves deck speed intact',()=>{
  const travel=(rubble,layer)=>{
    const state=createZombieState(),unit={x:20.5,y:20.5,layer,hp:36,speed:1,staggerUntil:1,staggerAngle:0,id:1};
    if(rubble) setRubbleTile(state,20,20,true);
    stagger(state,unit,.1);
    return Math.hypot(unit.x-20.5,unit.y-20.5);
  };
  assert.ok(Math.abs(travel(true,0)/travel(false,0)-R.terrain.rubbleSpeed)<1e-8);
  assert.equal(travel(true,1),travel(false,1));
});

test('rubble navigation: generation and cosmetic variants are deterministic without consuming battle RNG', () => {
  const a = createZombieState(71), b = createZombieState(71), before = structuredClone(a.rng);
  generateRubble(a, 102); generateRubble(b, 102);
  assert.deepEqual(a.zombie.rubble, b.zombie.rubble);
  assert.deepEqual(a.rng, before);
  assert.equal(rubbleVariant(a, 500), rubbleVariant(b, 500));
  generateRubble(b, 103);
  assert.notDeepEqual(a.zombie.rubble, b.zombie.rubble);
});

test('rubble navigation: generation and lookups accept rectangular map dimensions', () => {
  const state = { zombie: { keep: { x: 2, y: 2, w: 1, h: 1 }, structures: [] } };
  const map = Array.from({ length: 24 }, () => '.'.repeat(40));
  generateRubble(state, 904, { map, width: 40, height: 24, entries: [{ x: 39, y: 12 }], door: { x: 2, y: 3 } });
  assert.deepEqual(terrainSize(state), { width: 40, height: 24 });
  assert.equal(state.zombie.rubble.length, 960);
  assert.equal(isRubble(state, 2, 2), false);
  assert.equal(isRubble(state, 2, 3), false);
  for (let x = 37; x < 40; x++) for (let y = 10; y <= 14; y++) assert.equal(isRubble(state, x, y), false);
  assert.ok(state.zombie.rubble.some(Boolean));
  clearRubbleTile(state, 39, 23);
  assert.equal(setRubbleTile(state, 39, 23, true), true);
  assert.equal(isRubble(state, 39, 23), true);
  assert.equal(rubbleSpeedAt(state, 39.5, 23.5), R.terrain.rubbleSpeed);
  assert.equal(isRubble(state, 40, 23), false);
});

function zombieTravel(kind, rubble, deck = false) {
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 24, 20);
  if (rubble) setRubbleTile(g.state, 20, 20, true);
  quietSiege(g);
  g.z.archers = []; g.z.civilians = [];
  const unit = zombie(g, 20, 20, { kind, speed: 1, lane: null, layer: deck ? 1 : 0 });
  const x = unit.x, y = unit.y;
  for (let i = 0; i < 10; i++) { g.state.tick++; stepCombat(g.state, 0.02); }
  assert.equal(isRubble(g.state, 20, 20), rubble, 'the walkway preserves its ground terrain');
  assert.equal(graph(g.state).walk[tile(20, 20)], 1, 'rubble remains traversable beneath a walkway');
  return Math.hypot(unit.x - x, unit.y - y);
}

for (const kind of ['shambler', 'runner', 'brute']) {
  test(`rubble navigation: a ground ${kind} beneath a walkway moves at rubble speed`, () => {
    const clear = zombieTravel(kind, false), rubble = zombieTravel(kind, true);
    assert.ok(clear > 0);
    assert.ok(Math.abs(rubble / clear - R.terrain.rubbleSpeed) < 1e-8, `${rubble} / ${clear}`);
  });
}

function soldierTravel(rubble, deck) {
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 24, 20);
  if (rubble) setRubbleTile(g.state, 20, 20, true);
  quietSiege(g);
  const unit = g.z.archers[0]; g.z.archers = [unit]; g.z.civilians = [];
  position(unit, 20, 20, deck ? 1 : 0);
  unit.stance = 'hold'; unit.ordered = true;
  unit.route = [node(20, 20, deck ? 1 : 0), node(21, 20, deck ? 1 : 0), node(22, 20, deck ? 1 : 0)];
  unit.routeRevision = rev(g.z);
  const x = unit.x;
  for (let i = 0; i < 10; i++) { g.state.tick++; stepCombat(g.state, 0.02); }
  return unit.x - x;
}

test('rubble navigation: soldiers slow on ground while deck movement is unaffected', () => {
  const clear = soldierTravel(false, false), rubble = soldierTravel(true, false);
  assert.ok(clear > 0);
  assert.ok(Math.abs(rubble / clear - R.terrain.rubbleSpeed) < 1e-8);
  assert.ok(Math.abs(soldierTravel(true, true) - soldierTravel(false, true)) < 1e-8);
});

test('rubble navigation: civilians use the same ground speed multiplier', () => {
  const travel = rubble => {
    const state = createZombieState(), z = state.zombie;
    // A worker walks from the farm's northwest tile to the keep door.
    const id = state.nextId++;
    z.structures.push({ id, building: id, type: 'farm', x: 31, y: 36, hp: 1, maxHp: 1, crop: 1 });
    z.civilians = [{ id: state.nextId++, job: 'farm', site: id, home: 'keep' }];
    if (rubble) setRubbleTile(state, 31, 36, true);
    startEvacuation(state);
    const c = z.civilians[0], before = { x: c.x, y: c.y };
    for (let i = 0; i < 10; i++) stepCivilians(state, 0.02);
    return Math.hypot(c.x - before.x, c.y - before.y);
  };
  const clear = travel(false), rubble = travel(true);
  assert.ok(clear > 0);
  assert.ok(Math.abs(rubble / clear - R.terrain.rubbleSpeed) < 1e-8);
});

test('rubble navigation: hostile routes, horde flow, friendly routes and keepReach prefer a clear corridor', () => {
  const state = createZombieState(), z = state.zombie;
  const beforeSteps = logistics(state).stores[0].dist[tile(20, 20)];
  z.rubble.fill(1);
  const clear = (x, y) => { z.rubble[tile(x, y)] = 0; };
  for (let y = 20; y <= 29; y++) clear(20, y);
  for (let x = 20; x <= 29; x++) clear(x, 29);
  for (let y = 29; y <= 33; y++) clear(29, y);
  for (let x = 29; x <= 31; x++) clear(x, 33);
  z.rubbleRevision++; invalidate(state);
  const start = tile(20, 20), goal = tile(29, 29);
  for (const options of [{ hostile: true }, {}, { groundOnly: true }]) {
    const path = route(state, start, goal, options);
    assert.equal(path[1], tile(20, 21));
    assert.ok(path.every(n => !z.rubble[n % N]));
    assert.equal(path.length - 1, 18, 'the clear and rubble alternatives have equal step length');
  }
  assert.equal(flow(state).next[start], tile(20, 21));
  const fromKeep = keepPath(state, start);
  assert.ok(fromKeep.every(n => n < N && !z.rubble[n]));
  assert.equal(keepReach(state).dist[start], beforeSteps);
  assert.equal(logistics(state).stores[0].dist[start], beforeSteps, 'food-access walking steps do not acquire terrain weights');
});

test('rubble navigation: clearance invalidates graph, horde and friendly route caches once', () => {
  const state = createZombieState(), z = state.zombie;
  setRubbleTile(state, 20, 20, true);
  const nav = graph(state), field = flow(state), reach = keepReach(state), revision = z.rubbleRevision;
  assert.equal(clearRubbleTile(state, 20, 20), true);
  assert.equal(z.rubbleRevision, revision + 1);
  assert.notEqual(graph(state), nav);
  assert.notEqual(flow(state), field);
  assert.notEqual(keepReach(state), reach);
  const fresh = graph(state);
  assert.equal(clearRubbleTile(state, 20, 20), false);
  assert.equal(z.rubbleRevision, revision + 1);
  assert.equal(graph(state), fresh);
  assert.equal(graph(state).adj[tile(19, 20)].find(e => e.node === tile(20, 20)).cost, 1);
});
