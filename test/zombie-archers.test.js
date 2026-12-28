// Zombie Siege archer update (SPEC §16.1–16.3): the keep's own door and
// internal stair, group deployment and orders, elevation-aware blind spots,
// morale, retreat, Hold and Rally, and the coverage overlay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, route, flow, doorNodes, keepRoofNodes, nodeOf } from '../src/sim/zombie/graph.js';
import { shotCheck, canShoot, stepCombat } from '../src/sim/zombie/combat.js';
import { courageOf, findRefuge } from '../src/sim/zombie/morale.js';
import { COVER } from '../src/sim/zombie/zombie.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, at, position, until, postRoof, built, legacySave } from './zombie-helpers.js';

const R = CONFIG.zombie;
const onRoof = (g, a) => a.layer === 1 && keepRoofNodes(g.state).includes(nodeOf(a));
const ids = archers => archers.map(a => a.id);
// A motionless, distant zombie keeps a quiet siege from ending in victory.
const keepAlive = g => zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
// Every consecutive pair in a path is a real graph edge: no teleporting.
function assertWalkable(g, path) {
  const nav = graph(g.state);
  for (let i = 1; i < path.length; i++) assert.ok(nav.adj[path[i - 1]].some(e => e.node === path[i]), `edge ${path[i - 1]}→${path[i]}`);
}

test('keep door: a new siege has a permanent doorway and stair; six archers reach the roof with nothing built', () => {
  const g = zombieGame(), d = doorNodes();
  assert.deepEqual(g.z.keep.door, { hp: R.doorHp, maxHp: R.doorHp });
  assert.equal(built(g.z.structures).length, 0);
  const stair = graph(g.state).adj[d.ground].find(e => e.node === d.roof);
  assert.ok(stair?.stair, 'the doorway tile has the internal stair edge');
  assert.ok(route(g.state, node(31, 40), [node(31, 31, 1)]), 'outside ground → entrance → stair → roof');
  assert.ok(route(g.state, node(31, 31, 1), [node(31, 40)]), 'and back down');
  postRoof(g, g.z.archers.slice(0, 6));
  assert.equal(g.api.post(g.z.archers[6].id, 30, 30, 1).reason, 'Keep roof is full', 'a seventh archer is refused');
  assert.equal(g.api.place('wall', R.keepDoor.x, R.keepDoor.y).ok, false, 'the doorway cannot be built over');
});

test('keep door: battle travel through the door and stair takes real time in both directions', () => {
  const g = zombieGame(), a = g.z.archers[0];
  assert.equal(g.api.post(a.id, 31, 37).ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g);
  assert.equal(g.api.toKeep([a.id]).ok, true);
  assert.ok(a.route.includes(doorNodes().ground) && a.route.includes(doorNodes().roof), 'route uses the doorway and stair');
  g.api.step(.5); assert.equal(a.layer, 0, 'no instant teleport');
  let start = null;
  for (let i = 0; i < 600 && !onRoof(g, a); i++) { g.api.step(1 / 60); if (a.climb?.stair && start === null) start = g.state.time; }
  assert.ok(onRoof(g, a), 'reaches the roof');
  // `start` is sampled after the first stair tick has already elapsed.
  assert.ok(g.state.time - start >= R.stairSeconds - 1 / 60 - 1e-6, 'the stair takes stairSeconds');
  // Down and out again.
  assert.equal(g.api.move([a.id], 31, 38, 0).ok, true);
  assert.ok(until(g, () => a.layer === 0 && Math.floor(a.y) === 38, 20), 'descends and leaves by the entrance');
});

test('keep door: an archer on an outer wall can retreat to the roof by stairs, ground and the keep stair', () => {
  const g = zombieGame(), a = g.z.archers[0];
  place(g, 'stairs', 20, 20); line(g, 'wall', 21, 20, 24, 20);
  assert.equal(g.api.post(a.id, 23, 20, 1).ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g);
  assert.equal(g.api.toKeep([a.id]).ok, true);
  const path = [nodeOf(a), ...a.route.filter(n => n !== nodeOf(a))];
  assertWalkable(g, path);
  assert.ok(path.includes(node(20, 20, 1)) && path.some(n => n < 4096) && path.includes(doorNodes().roof));
  assert.ok(until(g, () => onRoof(g, a), 40));
});

test('keep door: zombies cannot use a secured entrance, batter it down, then file up the stair', () => {
  const g = zombieGame(), d = doorNodes();
  const [a] = g.z.archers; assert.equal(g.api.post(a.id, 31, 31, 1).ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g);
  assert.ok(!flow(g.state).adj[d.ground].some(e => e.node === d.roof), 'no stair in the horde field while the door holds');
  assert.equal(route(g.state, node(31, 36), [node(31, 31, 1)], { hostile: true }), null);
  // No other way through the keep's walls.
  const nav = graph(g.state);
  for (let t = 0; t < 4096; t++) for (const e of nav.adj[t]) if (e.node >= 4096 && keepRoofNodes(g.state).includes(e.node)) assert.equal(t, d.ground);
  a.cooldown = 1e9; a.hp = 1e6;
  const first = zombie(g, 31, 34, { hp: 1e6, maxHp: 1e6 }), second = zombie(g, 30, 34, { hp: 1e6, maxHp: 1e6 });
  g.api.step(2);
  assert.ok(g.z.keep.door.hp < R.doorHp, 'the door is battered');
  assert.equal(first.layer, 0); assert.equal(g.z.keep.hp, R.keepHp, 'zombies hunting the roof attack the door, not the keep');
  assert.ok(until(g, () => g.z.keep.door.hp === 0, 40), 'breached');
  assert.equal(g.api.observations().door.secure, false);
  assert.ok(flow(g.state).adj[d.ground].some(e => e.node === d.roof), 'the stair joins the horde field once breached');
  const entered = new Map();
  assert.ok(until(g, () => {
    // Record when the climb began, not when it is first observed: a climb may
    // already be under way from the coarser steps that broke the door.
    for (const z of [first, second]) if (z.climb?.stair && !entered.has(z.id)) entered.set(z.id, g.state.time - (z.climb.total - z.climb.remaining));
    return first.layer === 1 && second.layer === 1;
  }, 20, 1 / 60));
  const [t0, t1] = [...entered.values()].sort((p, q) => p - q);
  assert.ok(t1 - t0 >= R.stairGap - 1e-6, 'the narrow stair admits one zombie every stairGap seconds');
  assert.ok(onRoof(g, first) && onRoof(g, second), 'zombies reach the roof through the breach');
});

test('keep door: the breached keep stays defensible and its door is rehung between sieges', () => {
  const g = zombieGame();
  postRoof(g, g.z.archers.slice(0, 6));
  g.api.stance(ids(g.z.archers.slice(0, 6)), 'hold');
  g.z.archers = g.z.archers.slice(0, 6); quietSiege(g); keepAlive(g);
  g.z.keep.door.hp = 0; g.z.structureRevision++;
  for (let i = 0; i < 10; i++) zombie(g, 31 + (i % 3) - 1, 35 + Math.floor(i / 3));
  g.api.step(30);
  assert.ok(g.z.killed >= 8, `roof archers kill the zombies coming up the stair (${g.z.killed})`);
  assert.ok(g.z.zombies.filter(z => z.hp > 0 && z.layer === 1).length < R.roofOverrun);
  assert.equal(g.state.phase, 'live');
  const index=g.state.siegeIndex;
  g.z.zombies.forEach(z => { z.hp = 0; });
  g.api.step(1 / 60); assert.equal(g.state.phase, 'live');
  assert.equal(g.state.siegeIndex,index+1);
  assert.equal(g.z.horde.active,false);
  assert.equal(g.state.results.result,'victory');
  assert.equal(g.z.keep.door.hp, R.doorHp, 'door rehung immediately when the horde clears');
  assert.equal(g.api.continue().ok, true);
  assert.equal(g.z.keep.door.hp, R.doorHp);
});

test('keep door: saves keep the door state; old saves gain a door and refund a piece in the doorway', () => {
  const g = zombieGame(); g.z.keep.door.hp = 120;
  const text = g.api.saveZombie(), copy = createGame({ stage: 'zombie' });
  assert.equal(copy.api.zombie.loadZombie(text).ok, true);
  assert.equal(copy.state.zombie.keep.door.hp, 120);
  const old = legacySave(g,1); delete old.state.zombie.keep.door;
  old.state.gold = 500; delete old.state.salvage;
  old.state.zombie.structures.push({ id: old.state.nextId++, type: 'wall', x: R.keepDoor.x, y: R.keepDoor.y, hp: 75, maxHp: 150, cost: 10, destroyed: false, rubble: false });
  const legacy = createGame({ stage: 'zombie' });
  assert.equal(legacy.api.zombie.loadZombie(JSON.stringify(old)).ok, true);
  assert.equal(legacy.state.zombie.keep.door.hp, R.doorHp);
  assert.equal(built(legacy.state.zombie.structures).length, 0); assert.equal(legacy.state.salvage, 505);
  const bad = JSON.parse(text); bad.state.zombie.keep.door.hp = -1;
  assert.equal(createGame({ stage: 'zombie' }).api.zombie.loadZombie(JSON.stringify(bad)).ok, false);
});

test('deployment: a drag lays a group evenly along a walkway round a corner; failures move nobody', () => {
  const g = zombieGame();
  place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 24, 20); line(g, 'wall', 24, 21, 24, 24);
  const five = g.z.archers.slice(0, 5), before = five.map(a => ({ x: a.x, y: a.y }));
  const preview = g.api.previewGroup(ids(five), 20, 20, 24, 24, 1);
  assert.equal(preview.ok, true);
  assert.deepEqual(five.map(a => ({ x: a.x, y: a.y })), before, 'preview changes nothing');
  const r = g.api.postGroup(ids(five), 20, 20, 24, 24, 1);
  assert.equal(r.ok, true);
  const tiles = new Set(five.map(a => `${a.x},${a.y}`));
  assert.equal(tiles.size, 5, 'no two archers share a tile');
  assert.ok(five.every(a => a.layer === 1 && graph(g.state).decks[tile(Math.floor(a.x), Math.floor(a.y))]));
  assert.ok(tiles.has('20.5,20.5') && tiles.has('24.5,24.5'), 'both ends of the drag are manned');
  assert.ok(five.some(a => a.x === 24.5 && a.y > 20.5) && five.some(a => a.y === 20.5 && a.x < 24.5), 'both legs of the corner');
  // An occupied tile is skipped, not stacked.
  const other = g.z.archers[6];
  assert.equal(g.api.post(other.id, 22, 20, 1).reason, 'Another rifleman is posted there');
  assert.equal(g.api.post(other.id, 21, 20, 1).ok, true);
  const again = g.api.postGroup(ids(five), 20, 20, 24, 24, 1);
  assert.equal(again.ok, true); assert.ok(five.every(a => !(a.x === 21.5 && a.y === 20.5)));
  // Ten archers do not fit on ten deck tiles minus one held: atomic refusal.
  const ten = g.z.archers.filter(a => a !== other).slice(0, 10), was = ten.map(a => `${a.x},${a.y},${a.layer}`);
  const full = g.api.postGroup(ids(ten), 20, 20, 24, 24, 1);
  assert.equal(full.ok, false); assert.match(full.reason, /Room for 9 of 10/);
  assert.deepEqual(ten.map(a => `${a.x},${a.y},${a.layer}`), was, 'nobody moved');
  // A click on the keep roof fills free roof tiles up to capacity.
  const roofers = g.z.archers.slice(5, 11).filter(a => a !== other);
  assert.equal(g.api.postGroup(ids(roofers), 31, 31, 31, 31, 1).ok, true);
  assert.ok(roofers.every(a => onRoof(g, a)));
  const seven = g.z.archers.filter(a => !roofers.includes(a)).slice(0, 2);
  assert.match(g.api.postGroup(ids(seven), 31, 31, 31, 31, 1).reason, /Keep roof is full/);
});

test('blind spots: walls and the keep centre have dead ground; keep edges can drop', () => {
  const g = zombieGame();
  line(g, 'wall', 20, 20, 30, 20);
  const a = g.z.archers[0]; position(a, 25, 20, 1);
  assert.equal(shotCheck(g.state, a, at(25, 21)), 'blind', 'directly below the wall');
  assert.equal(shotCheck(g.state, a, at(25, 22)), 'ok', 'a tile further out');
  assert.equal(shotCheck(g.state, a, at(25, 19)), 'blind', 'both faces');
  assert.equal(shotCheck(g.state, a, at(22, 20, 1)), 'ok', 'a zombie on the same battlement');
  const climber = { ...at(26, 21), climb: { from: node(26, 21), to: node(26, 20, 1), remaining: R.climbSeconds * .9, total: R.climbSeconds } };
  assert.equal(shotCheck(g.state, a, climber), 'blind', 'a climber at the foot of the heap');
  climber.climb.remaining = R.climbSeconds * .2;
  assert.equal(shotCheck(g.state, a, climber), 'ok', 'visible once it rises over the parapet line');
  const roof = g.z.archers[1]; position(roof, 31, 31, 1);
  assert.equal(shotCheck(g.state, roof, at(31, 33)), 'blind'); assert.equal(shotCheck(g.state, roof, at(31, 34)), 'blind');
  assert.equal(shotCheck(g.state, roof, at(31, 35)), 'ok', 'the keep still commands the plain beyond its foot');
  // Machicolations give the edge tile drop access to the same dead ground.
  position(roof, 31, 32, 1);
  assert.equal(shotCheck(g.state, roof, at(31, 33)), 'drop');
  assert.equal(shotCheck(g.state, roof, at(31, 34)), 'drop');
  assert.equal(shotCheck(g.state, roof, at(31, 35)), 'ok');
});

test('blind spots: a perpendicular salient covers the main wall\'s dead ground, and the overlay says so', () => {
  const g = zombieGame();
  place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 30, 20); line(g, 'wall', 28, 21, 28, 25);
  const [main, flank] = g.z.archers;
  assert.equal(g.api.post(main.id, 24, 20, 1).ok, true);
  g.z.archers = [main];
  const below = at(24, 21);
  assert.equal(shotCheck(g.state, main, below), 'blind');
  assert.equal(g.api.coverage().classes[tile(24, 21)], COVER.BLIND);
  g.z.archers = [main, flank]; assert.equal(g.api.post(flank.id, 28, 25, 1).ok, true);
  assert.equal(shotCheck(g.state, flank, below), 'ok', 'the salient shoots along the wall base');
  const overlay = g.api.coverage();
  assert.equal(overlay.classes[tile(24, 21)], COVER.SUPPORTED);
  // The overlay is the bow's own geometry, tile for tile.
  for (let i = 0; i < 4096; i++) {
    const expected = g.z.archers.filter(a => graph(g.state).walk[i] && canShoot(g.state, a, at(i % 64, Math.floor(i / 64)))).length;
    assert.equal(overlay.counts[i], expected, `tile ${i}`);
  }
  const single = g.api.coverage(main.id);
  assert.equal(single.classes[tile(24, 21)], COVER.BLIND, 'per-archer coverage ignores the other archer');
  assert.ok(single.classes.includes(COVER.OBSTRUCTED), 'the salient wall obstructs part of the main archer\'s field');
  quietSiege(g); keepAlive(g);
  const enemy = zombie(g, 24, 21, { speed: 0, hp: 24 }); main.cooldown = 0; flank.cooldown = 0;
  g.api.step(1.05);
  assert.equal(enemy.hp, 0, 'killed by the supporting archer');
  assert.equal(flank.lastTargetId, enemy.id); assert.notEqual(main.lastTargetId, enemy.id);
});

test('morale: same-walkway zombies frighten more than a crowd below, friends steady, courage differs', () => {
  assert.notEqual(courageOf(1), courageOf(2));
  const ranges = Array.from({ length: 40 }, (_, i) => courageOf(i + 1));
  assert.ok(Math.min(...ranges) >= 1 - R.morale.courageSpread && Math.max(...ranges) <= 1 + R.morale.courageSpread);
  const trial = (layer, friends = 0) => {
    const g = zombieGame(); place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 30, 20);
    const a = g.z.archers[0], pals = g.z.archers.slice(1, 1 + friends);
    g.api.stance(ids([a, ...pals]), 'hold');
    g.api.post(a.id, 25, 20, 1); pals.forEach((p, i) => g.api.post(p.id, 24 - i % 2 * 2, 20, 1));
    g.z.archers = [a, ...pals]; quietSiege(g); keepAlive(g);
    for (const u of g.z.archers) { u.cooldown = 1e9; u.hp = 1e6; }
    for (let i = 0; i < 2; i++) zombie(g, 27 + i, layer ? 20 : 22, { layer, speed: 0, hp: 1e6 });
    g.api.step(2);
    return a.morale;
  };
  const above = trial(1), below = trial(0), supported = trial(1, 2);
  assert.ok(above < 80, `zombies on the walkway: ${above}`);
  assert.equal(below, 100, 'two zombies below a secure wall do not frighten');
  assert.ok(supported > above, `friends steady (${supported} vs ${above})`);
});

test('morale: a group under attack does not all break together; the routed flee by valid routes and recover', () => {
  const g = zombieGame(); place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 33, 20);
  const six = g.z.archers.slice(0, 6);
  assert.equal(g.api.postGroup(ids(six), 20, 20, 33, 20, 1).ok, true);
  g.z.archers = six; quietSiege(g); keepAlive(g);
  for (const a of six) { a.cooldown = 1e9; a.hp = 1e6; }
  const raiders = [zombie(g, 33, 20, { layer: 1, speed: 0, hp: 1e6 }), zombie(g, 32, 20, { layer: 1, speed: 0, hp: 1e6 })];
  const paths = new Map();
  g.api.stance(ids(six), 'hold');
  // Hold Ground damps fear, so even the
  // archers beside the raiders take ~11 s to break, but they do break.
  for (let i = 0; i < 14 * 60; i++) {
    g.api.step(1 / 60);
    for (const a of six) if (a.moraleState === 'routing' && a.route && !paths.has(a.id)) paths.set(a.id, [nodeOf(a), ...a.route.filter(n => n !== nodeOf(a))]);
  }
  const routed = six.filter(a => paths.has(a.id)), steady = six.filter(a => a.moraleState !== 'routing' && !paths.has(a.id));
  assert.ok(routed.length >= 1, 'the archers beside the raiders break');
  assert.ok(steady.length >= 2, 'those far along the wall hold');
  for (const path of paths.values()) assertWalkable(g, path);
  for (const a of routed) assert.ok(Math.min(...raiders.map(z => Math.hypot(z.x - a.x, z.y - a.y))) > 3, 'they got away');
  raiders.forEach(z => { z.hp = 0; });
  assert.ok(until(g, () => six.every(a => a.moraleState === 'steady'), 30), 'morale recovers once the danger is gone');
});

test('morale: with nowhere else safe, a panicking archer flees across the ground into the keep and up its stair', () => {
  const g = zombieGame(), a = g.z.archers[0];
  g.z.archers = [a];
  g.api.stance([a.id], 'hold');
  assert.equal(g.api.post(a.id, 31, 35).ok, true); g.z.archers = [a]; quietSiege(g); keepAlive(g);
  a.morale = 30; a.cooldown = 1e9;
  for (const [x, y] of [[33, 36], [24, 35], [38, 33], [31, 26], [26, 29], [36, 28], [31, 41]]) zombie(g, x, y, { speed: 0, hp: 1e6 });
  let path = null;
  assert.ok(until(g, () => { if (!path && a.moraleState === 'routing' && a.route) path = [nodeOf(a), ...a.route]; return onRoof(g, a); }, 30, 1 / 30));
  assert.ok(path.includes(doorNodes().ground), 'through the entrance');
  assert.ok(until(g, () => a.moraleState !== 'routing', 20), 'recovers in the stronghold');
});

test('morale: a cornered archer stands and fights instead of running through zombies', () => {
  // Stairs at both ends, but a zombie stands between the archer and each.
  const g = zombieGame(); place(g, 'stairs', 18, 20); line(g, 'wall', 19, 20, 23, 20); place(g, 'stairs', 24, 20);
  const a = g.z.archers[0]; position(a, 21, 20, 1); g.z.archers = [a]; quietSiege(g); keepAlive(g);
  zombie(g, 20, 20, { layer: 1, speed: 0, hp: 1e6 }); zombie(g, 22, 20, { layer: 1, speed: 0, hp: 1e6 });
  assert.equal(findRefuge(g.state, a), null, 'the only ways off lead through zombies');
  a.morale = 5; a.hp = 1e6; g.api.step(.5);
  assert.equal(a.moraleState, 'routing'); assert.equal(a.lastStand, true); assert.equal(a.route, null);
});

test('stance and rally: Hold Ground resists panic better than Keep Distance; Rally restores nerve on a cooldown throughout live play', () => {
  // A wall with no stairs: neither archer can go anywhere, so only nerve differs.
  const run = stance => {
    const g = zombieGame(); line(g, 'wall', 20, 20, 30, 20);
    const a = g.z.archers[0]; position(a, 25, 20, 1); a.post = at(25, 20, 1); g.z.archers = [a];
    assert.equal(g.api.stance([a.id], stance).ok, true); quietSiege(g); keepAlive(g);
    a.cooldown = 1e9; a.hp = 1e6; zombie(g, 27, 20, { layer: 1, speed: 0, hp: 1e6 });
    g.api.step(6); return { g, a };
  };
  assert.equal(zombieGame().z.archers[0].stance, 'distance', 'Keep Distance is the default');
  const steady = run('hold').a, scared = run('distance');
  assert.ok(steady.morale > scared.a.morale, `hold ${steady.morale} vs ${scared.a.morale}`);
  assert.equal(scared.a.withdrawKind, 'cornered', 'Keep Distance with nowhere to go stands');
  const { g, a } = scared;
  const calm=zombieGame();calm.z.archers[0].morale=10;
  assert.equal(calm.api.rally([calm.z.archers[0].id]).ok, true, 'rally is available between hordes');
  assert.equal(calm.z.archers[0].morale,45);
  a.morale = 10; a.moraleState = 'routing';
  const r = g.api.rally([a.id]); assert.equal(r.ok, true); assert.deepEqual(r.rallied, [a.id]);
  assert.equal(a.morale, 45);
  const again = g.api.rally([a.id]); assert.equal(again.ok, false); assert.match(again.reason, /Rallied recently/);
  g.api.step(R.morale.rallyCooldown); assert.equal(g.api.rally([a.id]).ok, true);
});

test('group orders: six archers cross a flying bridge to another wall, spread out and walk real routes', () => {
  const g = zombieGameAt(7);
  place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 25, 20);
  line(g, 'wall', 20, 26, 25, 26); place(g, 'wall', 25, 21); place(g, 'wall', 25, 25);
  assert.equal(g.api.placeBridge(25, 21, 25, 25).ok, true);
  const six = g.z.archers.slice(0, 6);
  assert.equal(g.api.postGroup(ids(six), 20, 20, 25, 20, 1).ok, true);
  g.z.archers = six; quietSiege(g); keepAlive(g);
  const r = g.api.move(ids(six), 22, 26, 1);
  assert.equal(r.ok, true); assert.equal(r.refused.length, 0);
  const goals = new Set(r.assignments.map(p => `${p.x},${p.y}`));
  assert.equal(goals.size, 6, 'six distinct destinations');
  for (const a of six) assertWalkable(g, [nodeOf(a), ...a.route.filter(n => n !== nodeOf(a))]);
  assert.ok(six.some(a => a.route.includes(node(25, 23, 1))), 'over the bridge');
  g.api.step(.1); assert.ok(six.every(a => a.y < 21), 'nobody teleports');
  assert.ok(until(g, () => six.every(a => !a.route && a.y === 26.5), 40));
  assert.equal(new Set(six.map(a => a.x)).size, 6);
});

test('group orders: the roof takes six, the rest are named; unreachable archers are named, the rest go', () => {
  const g = zombieGame();
  const eight = g.z.archers.slice(0, 8);
  eight.forEach((a, i) => g.api.post(a.id, 26 + i, 37));
  line(g, 'wall', 40, 40, 42, 40); const stuck = g.z.archers[8]; position(stuck, 41, 40, 1);
  g.z.archers = [...eight, stuck]; quietSiege(g); keepAlive(g);
  const r = g.api.toKeep(ids(g.z.archers));
  assert.equal(r.ok, true);
  assert.equal(r.assignments.filter(p => keepRoofNodes(g.state).includes(4096 + Math.floor(p.y) * 64 + Math.floor(p.x))).length, 6);
  assert.deepEqual(r.refused.map(x => x.id), [stuck.id]);
  assert.equal(r.refused[0].reason, 'Cut off on a walkway with no stairs');
  assert.equal(new Set(r.assignments.map(p => `${p.x},${p.y}`)).size, 8);
  const moved = g.api.move([stuck.id], 41, 45, 0);
  assert.equal(moved.ok, false); assert.equal(moved.refused[0].id, stuck.id);
  // Group Fall Back and Rally take the whole selection.
  g.api.step(2);
  assert.equal(g.api.fallBack(ids(eight)).ok, true);
  assert.equal(g.api.rally(ids(eight)).rallied.length, 8);
});

test('group orders: a routing archer obeys a player-directed withdrawal', () => {
  const g = zombieGame(); place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 25, 20);
  const a = g.z.archers[0]; g.api.post(a.id, 24, 20, 1); g.z.archers = [a]; quietSiege(g); keepAlive(g);
  a.moraleState = 'routing'; a.morale = 10; a.route = null; a.lastStand = true;
  assert.equal(g.api.toKeep([a.id]).ok, true);
  assert.equal(a.ordered, true); assert.equal(a.lastStand, false);
  assert.ok(until(g, () => onRoof(g, a), 30), 'goes where it was sent');
});

test('scenario A: six roof archers alone shoot the horde; the door is attacked, breached and the roof contested', () => {
  const g = zombieGame(5), six = g.z.archers.slice(0, 6);
  g.api.stance(ids(six), 'hold');
  assert.equal(g.api.postGroup(ids(six), 31, 31, 31, 31, 1).ok, true);
  g.z.archers = six; assert.equal(g.api.startSiege().ok, true);
  let stair = false, roofZombie = false;
  until(g, () => {
    stair ||= g.z.zombies.some(z => z.hp > 0 && z.climb?.stair);
    roofZombie ||= g.z.zombies.some(z => z.hp > 0 && z.layer === 1);
    return !g.z.horde.active || g.state.phase === 'defeat';
  }, 240, .25);
  assert.ok(g.z.killed > 30, `rooftop archers kill (${g.z.killed})`);
  assert.equal(g.z.keep.door.hp, 0, 'the entrance was breached');
  assert.ok(stair && roofZombie, 'zombies climbed the stair to the roof');
  assert.ok(!g.z.horde.active || g.state.phase === 'defeat');
});
