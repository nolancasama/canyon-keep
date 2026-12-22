// Zombie Siege standing orders and fallback positions (SPEC §16.5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, nodeOf, keepRoofNodes } from '../src/sim/zombie/graph.js';
import { threatAt } from '../src/sim/zombie/stance.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, node, at, position, until } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ids = archers => archers.map(a => a.id);
const keepAlive = g => zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
const onRoof = (g, a) => a.layer === 1 && keepRoofNodes(g.state).includes(nodeOf(a));
function assertWalkable(g, path) {
  const nav = graph(g.state);
  for (let i = 1; i < path.length; i++) assert.ok(nav.adj[path[i - 1]].some(e => e.node === path[i]), `edge ${path[i - 1]}→${path[i]}`);
}
// The layered defence of the plan: an outer salient (18..23), a connector
// (24), a wall (25), a flying bridge (26..28) to an inner wall (29..31) with
// stairs (32), all on row 14.
function layered(g) {
  line(g, 'wall', 18, 14, 23, 14); place(g, 'connector', 24, 14); place(g, 'wall', 25, 14);
  line(g, 'wall', 29, 14, 31, 14); place(g, 'stairs', 32, 14);
  assert.equal(g.api.placeBridge(25, 14, 29, 14).ok, true);
}

test('stances: Keep Distance is the default, the stance API sets or toggles it, and legacy saves hold', () => {
  const g = zombieGame(), [a, b] = g.z.archers;
  assert.ok(g.z.archers.every(x => x.stance === 'distance'));
  assert.equal(g.api.stance([a.id, b.id], 'hold').stance, 'hold');
  assert.equal(g.api.stance([a.id, b.id]).stance, 'distance', 'toggle back');
  assert.equal(g.api.stance([a.id], 'charge').ok, false);
  assert.equal(g.api.stance([a.id], 'distance').ok, true);
  g.z.archers.pop(); // make room under the cap
  assert.equal(g.api.recruit().ok, true); assert.equal(g.z.reserve.at(-1).stance, 'distance', 'recruits keep distance');
  const copy = createGame({ stage: 'zombie' }).api.zombie;
  assert.equal(copy.loadZombie(g.api.saveZombie()).ok, true);
  // An old save, from before stances, with the opt-in Hold flag on one archer.
  const old = JSON.parse(g.api.saveZombie());
  for (const x of old.state.zombie.archers) { delete x.stance; x.hold = x.id === a.id; }
  const game = createGame({ stage: 'zombie' });
  assert.equal(game.api.zombie.loadZombie(JSON.stringify(old)).ok, true);
  assert.ok(game.state.zombie.archers.every(x => x.stance === 'hold' && x.hold === undefined));
});

test('keep distance: zombies below an intact wall are no threat; a corpse ramp under the archer is', () => {
  const g = zombieGame(); place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 30, 20);
  const a = g.z.archers[0]; assert.equal(g.api.post(a.id, 25, 20, 1).ok, true);
  g.z.archers = [a]; g.api.stance([a.id], 'distance'); quietSiege(g); keepAlive(g);
  a.hp = 1e6;
  const below = [24, 25, 26].map(x => zombie(g, x, 21, { speed: 0, hp: 1e6, maxHp: 1e6 }));
  zombie(g, 25, 23, { speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(4);
  assert.equal(threatAt(g.state, nodeOf(a)), 0, 'no zombie can reach the walkway');
  assert.equal(a.x, 25.5); assert.equal(a.withdrawing, false); assert.ok(a.shots > 0, 'it keeps shooting');
  // Bodies heaped against the face below the archer make it climbable.
  g.z.corpses[node(25, 21)] = R.rampAt; g.z.rampRevision++;
  assert.ok(threatAt(g.state, nodeOf(a)) > 0, 'the ramp makes them a threat');
  g.api.step(.3);
  assert.equal(a.withdrawing, true); assert.ok(a.route?.length, 'it withdraws');
  const shots = a.shots;
  assertWalkable(g, [nodeOf(a), ...a.route.filter(n => n !== nodeOf(a))]);
  assert.ok(until(g, () => !a.withdrawing, 10), 'reaches a safe spot');
  assert.equal(a.shots, shots, 'no arrows while withdrawing');
  assert.equal(threatAt(g.state, nodeOf(a)), 0, 'out of reach');
  assert.ok(a.layer === 1 && a.x < 25, 'along the walkway, away from the ramp');
  void below;
});

test('stances: every recruit defaults to distance; explicit stances survive save, horde report, checkpoint and sandbox restart', () => {
  const g = zombieGameAt(8); g.state.salvage = 1e4;
  assert.equal(g.api.upgradeKeep().ok, true);
  g.z.keep.food = R.economy.keepCapacity;
  const recruits = ['archer', 'sniper', 'flamer'].map(kind => {
    const r = g.api.recruit(1, kind); assert.equal(r.ok, true);
    assert.equal(g.api.deploy(r.ids, 31, 33).ok, true);
    const a = g.z.archers.find(a => a.id === r.ids[0]);
    assert.equal(a.stance, 'distance', kind);
    assert.equal(g.api.stance([a.id], 'hold').ok, true);
    assert.equal(a.stance, 'hold', kind);
    return a;
  });
  g.api.stance([recruits[1].id], 'distance');
  const expected = recruits.map(a => [a.id, a.stance]);
  const check = state => assert.deepEqual(expected.map(([id]) => [id, state.zombie.archers.find(a => a.id === id).stance]), expected);
  const copy = createGame({ stage: 'zombie' });
  assert.equal(copy.api.zombie.loadZombie(g.api.saveZombie()).ok, true); check(copy.state);
  quietSiege(g); g.api.step(R.dt); assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false);
  assert.equal(g.state.results.result, 'victory');
  assert.equal(g.api.continue().ok, true); check(g.state);
  quietSiege(g); g.z.keep.hp = 0; g.api.step(R.dt); assert.equal(g.state.phase, 'defeat');
  assert.equal(g.api.retry().ok, true); check(g.state);
  assert.equal(g.api.debugEnter().ok, true); check(g.state);
  quietSiege(g); check(g.state);
  assert.equal(g.api.debugRestart().ok, true); check(g.state);
  assert.equal(g.api.debugExit().ok, true); check(g.state);
});

test('keep distance: an explicit order overrides a withdrawal under a continuing threat', () => {
  const g = zombieGame(); line(g, 'wall', 15, 20, 35, 20);
  const a = g.z.archers[0]; position(a, 23, 20, 1); a.post = at(23, 20, 1);
  g.z.archers = [a]; quietSiege(g); keepAlive(g);
  zombie(g, 20, 20, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(.3); assert.equal(a.withdrawing, true);
  assert.equal(g.api.move([a.id], 25, 20, 1).ok, true);
  g.api.step(.3);
  assert.equal(a.ordered, true); assert.equal(a.withdrawing, false);
  assert.equal(a.route.at(-1), node(25, 20, 1));
  assert.ok(until(g, () => nodeOf(a) === node(25, 20, 1) && !a.route, 4));
});

test('keep distance: threatened on an outer salient, archers withdraw across a flying bridge to their fallbacks and resume shooting', () => {
  const g = zombieGameAt(7); layered(g);
  const three = g.z.archers.slice(0, 3);
  assert.equal(g.api.postGroup(ids(three), 19, 14, 21, 14, 1).ok, true);
  const fb = g.api.setFallback(ids(three), 29, 14, 31, 14, 1);
  assert.equal(fb.ok, true); assert.equal(new Set(fb.assignments.map(p => p.node)).size, 3, 'one position each');
  g.api.stance(ids(three), 'distance');
  g.z.archers = three; quietSiege(g); keepAlive(g);
  for (const a of three) a.hp = 1e6;
  // Zombies already on the salient's far end, and a target in range of the inner wall.
  zombie(g, 18, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  const target = zombie(g, 30, 19, { speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(.3);
  assert.ok(three.every(a => a.withdrawing && a.withdrawKind === 'fallback'));
  for (const a of three) assert.ok(a.route.includes(node(27, 14, 1)), 'over the bridge');
  assert.ok(until(g, () => three.every(a => !a.withdrawing), 20), 'all arrive');
  assert.deepEqual(three.map(a => nodeOf(a)).sort(), fb.assignments.map(p => p.node).sort(), 'each on its own fallback');
  const shots = three.map(a => a.shots ?? 0);
  g.api.step(3);
  assert.ok(three.every((a, i) => (a.shots ?? 0) > shots[i]), 'they resume shooting');
  assert.ok(target.hp < 1e6);
});

test('hold ground: the same threat does not move a Hold Ground archer; an explicit Fall Back goes to its fallback', () => {
  const g = zombieGameAt(7); layered(g);
  const a = g.z.archers[0]; assert.equal(g.api.post(a.id, 20, 14, 1).ok, true);
  assert.equal(g.api.setFallback([a.id], 30, 14, 30, 14, 1).ok, true);
  assert.equal(g.api.stance([a.id], 'hold').ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g); a.hp = 1e6;
  zombie(g, 18, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(2);
  assert.equal(nodeOf(a), node(20, 14, 1), 'stays at its post'); assert.ok(!a.withdrawing);
  const r = g.api.fallBack([a.id]);
  assert.equal(r.ok, true); assert.equal(a.route.at(-1), node(30, 14, 1));
  assert.ok(until(g, () => nodeOf(a) === node(30, 14, 1) && !a.route, 15));
});

test('fallback priority: an occupied fallback gives way to another spot on its section; a severed one to the nearest safe place', () => {
  const g = zombieGameAt(7); layered(g);
  const [a, b] = g.z.archers;
  assert.equal(g.api.post(a.id, 20, 14, 1).ok, true); assert.equal(g.api.post(b.id, 30, 14, 1).ok, true);
  // b stands where a would fall back to (set in battle, ignoring b's post).
  g.z.archers = [a, b]; g.api.stance([a.id], 'distance'); quietSiege(g); keepAlive(g);
  a.fallback = { ...at(30, 14, 1) }; a.hp = b.hp = 1e6;
  zombie(g, 18, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(.3);
  assert.equal(a.withdrawKind, 'section'); assert.notEqual(a.route.at(-1), node(30, 14, 1));
  assert.ok(until(g, () => !a.withdrawing, 15));
  assert.ok(a.x > 28 && a.layer === 1, 'on the inner wall');
  // A second archer cut off from its fallback by a blown connector: here the
  // inner wall has no stairs, so the bridge is its only way in.
  const h = zombieGameAt(7);
  place(h, 'stairs', 17, 14); line(h, 'wall', 18, 14, 23, 14); place(h, 'connector', 24, 14); place(h, 'wall', 25, 14);
  line(h, 'wall', 29, 14, 31, 14); assert.equal(h.api.placeBridge(25, 14, 29, 14).ok, true);
  const c = h.z.archers[0]; assert.equal(h.api.post(c.id, 20, 14, 1).ok, true);
  assert.equal(h.api.setFallback([c.id], 30, 14, 30, 14, 1).ok, true);
  h.z.archers = [c]; h.api.stance([c.id], 'distance'); quietSiege(h); keepAlive(h); c.hp = 1e6;
  const connector = h.z.structures.find(s => s.type === 'connector');
  assert.equal(h.api.detonate(connector.id).ok, true); h.api.step(1.1);
  assert.equal(connector.rubble, true);
  assert.equal(h.api.fallbacks([c.id])[0].status, 'blocked', 'the fallback shows as cut off');
  zombie(h, 23, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  h.api.step(.3);
  assert.ok(c.withdrawing && ['refuge', 'keep'].includes(c.withdrawKind), `fell back to ${c.withdrawKind}`);
  assertWalkable(h, [nodeOf(c), ...c.route.filter(n => n !== nodeOf(c))]);
  assert.ok(!c.route.includes(node(24, 14, 1)), 'never across the rubble');
});

test('fallback to the keep: a ground archer withdraws through the door and up the internal stair to its roof fallback', () => {
  const g = zombieGame(), a = g.z.archers[0];
  assert.equal(g.api.post(a.id, 31, 38).ok, true);
  assert.equal(g.api.setFallback([a.id], 31, 31, 31, 31, 1).ok, true);
  g.z.archers = [a]; g.api.stance([a.id], 'distance'); quietSiege(g); keepAlive(g); a.hp = 1e6;
  zombie(g, 31, 42, { speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(.3);
  assert.equal(a.withdrawKind, 'fallback');
  assert.ok(until(g, () => onRoof(g, a) && !a.withdrawing, 20), 'on the roof');
  assert.equal(nodeOf(a), node(31, 31, 1));
});

test('rout: a breaking archer with a safe fallback runs there first', () => {
  const g = zombieGameAt(7); layered(g);
  const a = g.z.archers[0]; assert.equal(g.api.post(a.id, 21, 14, 1).ok, true);
  assert.equal(g.api.setFallback([a.id], 31, 14, 31, 14, 1).ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g); a.hp = 1e6; a.cooldown = 1e9;
  zombie(g, 19, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  a.morale = 5; g.api.step(.5);
  assert.equal(a.moraleState, 'routing'); assert.equal(a.route.at(-1), node(31, 14, 1));
});

test('fallback assignment: groups spread over free positions, respect others and the roof, refuse the unreachable and stay put when invalid', () => {
  const g = zombieGame(); place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 30, 20);
  line(g, 'wall', 40, 10, 44, 10); // no stairs: unreachable
  const archers = g.z.archers, four = archers.slice(0, 4), other = archers[4];
  assert.equal(g.api.post(other.id, 22, 20, 1).ok, true);
  const preview = g.api.previewFallback(ids(four), 20, 20, 26, 20, 1);
  assert.equal(preview.ok, true); assert.ok(four.every(a => !a.fallback), 'a preview assigns nothing');
  const r = g.api.setFallback(ids(four), 20, 20, 26, 20, 1);
  assert.equal(r.ok, true); assert.equal(new Set(r.assignments.map(p => p.node)).size, 4);
  assert.ok(!r.assignments.some(p => p.node === node(22, 20, 1)), "another archer's post is left free");
  assert.ok(four.every(a => a.fallback?.layer === 1 && a.fallback.y === 20.5));
  // Another group cannot be given the same positions.
  const next = archers.slice(5, 7), again = g.api.setFallback(ids(next), 20, 20, 20, 20, 1);
  assert.ok(again.assignments.every(p => !r.assignments.some(q => q.node === p.node)));
  // Invalid destinations change nothing.
  const before = JSON.stringify(archers.map(a => a.fallback ?? null));
  assert.equal(g.api.setFallback(ids(four), 25, 20, 25, 20, 0).ok, false, 'not inside a wall');
  assert.equal(g.api.setFallback(ids(four), 10, 12, 10, 12, 0).ok, false, 'not on rock');
  const cut = g.api.setFallback([archers[8].id], 42, 10, 42, 10, 1);
  assert.equal(cut.ok, false); assert.match(cut.reason, /No route/);
  assert.equal(JSON.stringify(archers.map(a => a.fallback ?? null)), before);
  // Seven to a six-place roof.
  const roof = g.api.setFallback(ids(archers.slice(0, 7)), 31, 31, 31, 31, 1);
  assert.equal(roof.ok, false); assert.match(roof.reason, /room for 6 of 7/);
  assert.equal(g.api.clearFallback(ids(four)).cleared, 4); assert.ok(four.every(a => !a.fallback));
});

test('fallback status and persistence: saved with the castle, lost when its wall is demolished, blocked when its stairs go', () => {
  const g = zombieGame(); place(g, 'stairs', 19, 20); line(g, 'wall', 20, 20, 30, 20);
  const [a, b] = g.z.archers;
  assert.equal(g.api.setFallback([a.id], 25, 20, 25, 20, 1).ok, true);
  assert.equal(g.api.setFallback([b.id], 28, 20, 28, 20, 1).ok, true);
  assert.deepEqual(g.api.fallbacks().map(f => f.status), ['available', 'available']);
  const game = createGame({ stage: 'zombie' });
  assert.equal(game.api.zombie.loadZombie(g.api.saveZombie()).ok, true);
  assert.deepEqual(game.state.zombie.archers[0].fallback, a.fallback);
  assert.equal(g.api.demolish(28, 20).ok, true);
  assert.equal(g.api.fallbacks([b.id])[0].status, 'lost');
  assert.equal(g.api.demolish(19, 20).ok, true);
  assert.equal(g.api.fallbacks([a.id])[0].status, 'blocked');
  // Corrupt fallbacks are rejected by the loader.
  const bad = JSON.parse(g.api.saveZombie()); bad.state.zombie.archers[0].fallback = { x: 99, y: 2, layer: 1 };
  assert.equal(createGame({ stage: 'zombie' }).api.zombie.loadZombie(JSON.stringify(bad)).ok, false);
});
