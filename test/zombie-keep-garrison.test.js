// Keep garrison defence (SPEC §16.46, DESIGN_DECISIONS 2026-12-24): reserve
// soldiers man a limited number of keep firing positions and fire their own
// weapons from there; deployment and recall move them in and out by walking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { CONFIG } from '../src/config.js';
import { dropOrigin, heightOf, shotCheck } from '../src/sim/zombie/combat.js';
import { firingPositions, garrisonCapacity, garrisonFlag, positionUnit } from '../src/sim/zombie/garrison.js';
import { N, W } from '../src/sim/zombie/graph.js';
import { applyKeepLevel } from '../src/sim/zombie/blueprints.js';
import { place, zombie, until } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = r => { assert.equal(r?.ok, true, r?.reason); return r; };
// The starting garrison, all twelve in the keep, on a bare field.
const fresh = (seed = 123) => {
  const game = createGame({ stage: 'zombie', seed });
  return { game, api: game.api.zombie, get state() { return game.state; }, get z() { return game.state.zombie; } };
};
const dummy = (g, x, y, options = {}) => zombie(g, x, y, { speed: 0, hp: 1e9, maxHp: 1e9, ...options });
const shooters = g => g.z.reserve.filter(a => (a.shots ?? 0) > 0);
const manned = g => g.z.reserve.filter(a => a.loophole !== undefined);
const step = (g, seconds, dt = 1 / 60) => { for (let t = 0; t < seconds - 1e-9; t += dt) g.api.step(dt); };
const holder = (g, face) => {
  const p = firingPositions(g.state).find(q => q.face === face);
  return g.z.reserve.find(a => a.loophole === p.index);
};

test('garrison: capacity follows the completed keep level and positions occupy evenly spaced face-tile windows', () => {
  const g = fresh();
  assert.deepEqual(R.garrison.positions, [4, 6, 8, 10, 12]);
  for (let level = 1; level <= 5; level++) {
    if (level > 1) applyKeepLevel(g.state, level);
    const list = firingPositions(g.state), k = g.z.keep;
    assert.equal(garrisonCapacity(g.state), R.garrison.positions[level - 1]);
    assert.equal(list.length, R.garrison.positions[level - 1]);
    const perimeter = 2 * (k.w + k.h), slots = [];
    for (const p of list) {
      const tx = p.tile % W, ty = Math.floor(p.tile / W);
      assert.ok(tx >= k.x && tx < k.x + k.w && ty >= k.y && ty < k.y + k.h);
      assert.equal(p.layer, 1);
      assert.equal(p.node, N + p.tile);
      assert.equal(p.h, R.garrison.windowFloor);
      assert.equal(p.window, true);
      const expected = {
        south: [tx + 0.5, k.y + k.h + R.garrison.windowOut, 0, 1, k.w - 1 - (tx - k.x)],
        west: [k.x - R.garrison.windowOut, ty + 0.5, -1, 0, k.w + k.h - 1 - (ty - k.y)],
        north: [tx + 0.5, k.y - R.garrison.windowOut, 0, -1, k.w + k.h + tx - k.x],
        east: [k.x + k.w + R.garrison.windowOut, ty + 0.5, 1, 0, 2 * k.w + k.h + ty - k.y],
      }[p.face];
      assert.deepEqual([p.x, p.y, p.nx, p.ny], expected.slice(0, 4), `${p.face} face-tile centre`);
      assert.equal(Math.floor(p.x - p.nx * R.garrison.windowOut * 2), tx);
      assert.equal(Math.floor(p.y - p.ny * R.garrison.windowOut * 2), ty);
      slots.push(expected[4]);
    }
    assert.equal(new Set(list.map(p => `${p.x},${p.y}`)).size, list.length, 'distinct positions');
    assert.deepEqual(new Set(list.map(p => p.face)), new Set(['south', 'west', 'north', 'east']), 'every direction covered');
    const gaps = slots.map((slot, i) => (slots[(i + 1) % slots.length] - slot + perimeter) % perimeter);
    assert.ok(gaps.every(gap => gap === Math.floor(perimeter / list.length) || gap === Math.ceil(perimeter / list.length)), 'slots are evenly spread clockwise');
  }
  // Level 1: one in the middle of each face, the first over the door.
  const g1 = fresh(), first = firingPositions(g1.state)[0];
  assert.equal(first.face, 'south'); assert.equal(first.tile, R.keepDoor.roofY * W + R.keepDoor.roofX);
  assert.equal(manned(g1).length, 4, 'the starting garrison mans every position at once');
});

test('garrison: window shooters use their standing height and fire directly, without roof drop shots', () => {
  const g = fresh(), p = firingPositions(g.state).find(q => q.face === 'south');
  const a = positionUnit(holder(g, 'south'), p), near = dummy(g, 31, 34);
  assert.equal(a.window, true);
  assert.equal(a.standHeight, p.h);
  assert.equal(heightOf(g.state, a), R.garrison.windowFloor);
  assert.equal(shotCheck(g.state, a, near), 'ok');
  assert.equal(dropOrigin(g.state, a, near), null);
  assert.equal(shotCheck(g.state, a, dummy(g, 31, 28)), 'obstructed', 'keep masonry blocks the opposite side');
});

test('garrison: the flag counts only usable positions held by eligible living reserves', () => {
  const g = fresh();
  assert.deepEqual(garrisonFlag(g.state), { raised: true, manned: 4 });
  const held = manned(g), waiting = g.z.reserve.find(a => a.loophole === undefined);
  held[0].hp = 0;
  assert.deepEqual(garrisonFlag(g.state), { raised: true, manned: 3 });
  for (const a of held.slice(1)) delete a.loophole;
  waiting.kind = 'flamer'; waiting.loophole = 1;
  assert.deepEqual(garrisonFlag(g.state), { raised: false, manned: 0 });
  waiting.kind = 'sniper'; waiting.ammo = 0;
  assert.deepEqual(garrisonFlag(g.state), { raised: false, manned: 0 });
  waiting.ammo = 1;
  assert.deepEqual(garrisonFlag(g.state), { raised: true, manned: 1 });
  g.z.reserve.splice(g.z.reserve.indexOf(waiting), 1); g.z.archers.push(waiting);
  assert.deepEqual(garrisonFlag(g.state), { raised: false, manned: 0 }, 'deployed soldiers never raise the flag');
});

test('garrison: an undeployed archer shoots a zombie in range, with the weapon rate and damage, from its own face', () => {
  const g = fresh(), enemy = dummy(g, 25, 31);
  step(g, 3);
  const fired = shooters(g);
  assert.equal(fired.length, 1, 'one position faces west');
  assert.equal(fired[0], holder(g, 'west'));
  // Shots at t = 0, 1 and 2 s: never faster than archerRate, damage once per shot.
  assert.equal(fired[0].shots, 3);
  assert.equal(1e9 - enemy.hp, fired[0].shots * R.archerDamage);
  assert.equal(fired[0].lastTargetId, enemy.id);
});

test('garrison: zombies beyond weapon range, or behind masonry, are not attacked', () => {
  const far = fresh(), out = dummy(far, 18, 31);
  const p = firingPositions(far.state).find(q => q.face === 'west');
  assert.equal(shotCheck(far.state, positionUnit(holder(far, 'west'), p), out), 'range');
  step(far, 2);
  assert.equal(out.hp, 1e9); assert.equal(shooters(far).length, 0);

  const walled = fresh();
  place(walled, 'wall', 25, 31);
  const hidden = dummy(walled, 24, 31);
  assert.equal(shotCheck(walled.state, positionUnit(holder(walled, 'west'), p), hidden), 'obstructed');
  step(walled, 2);
  assert.equal(hidden.hp, 1e9, 'no arrow through the wall'); assert.equal(shooters(walled).length, 0);
});

test('garrison: only the permitted number of positions fire; reserves wait', () => {
  const g = fresh();
  for (const [x, y] of [[25, 31], [37, 31], [31, 25], [31, 37]]) dummy(g, x, y);
  step(g, 1.5);
  const fired = shooters(g);
  assert.equal(fired.length, 4, 'four positions at keep level 1');
  assert.deepEqual(new Set(fired), new Set(manned(g)));
  assert.equal(g.z.reserve.length - fired.length, 8, 'eight reserves never fired');
  const status = ok({ ok: true, ...g.api.garrisonStatus() });
  assert.deepEqual([status.stationed, status.active, status.capacity, status.reserves, status.deployed, status.level], [12, 4, 4, 8, 0, 1]);
});

test('garrison: deploying a defender frees its position for a reserve; the deployed soldier never fires from the keep', () => {
  const g = fresh(), west = holder(g, 'west'), index = west.loophole;
  ok(g.api.deploy([west.id], 31, 33));
  assert.equal(west.loophole, undefined);
  assert.ok(g.z.archers.includes(west));
  const replacement = g.z.reserve.find(a => a.loophole === index);
  assert.ok(replacement && replacement !== west, 'a reserve takes the vacated position at once');
  assert.equal(manned(g).length, 4);
  const enemy = dummy(g, 25, 31); step(g, 1);
  assert.equal(replacement.shots, 1);
  assert.equal(g.api.garrisonStatus().positions.some(p => p.soldier === west.id), false);
  assert.equal(enemy.hp, 1e9 - R.archerDamage * ((replacement.shots ?? 0) + (west.shots ?? 0)), 'every hit belongs to one soldier');
});

test('garrison: returning soldiers walk back and join only on arrival; an unreachable keep is refused', () => {
  const g = fresh(), id = g.z.reserve[0].id;
  ok(g.api.deploy([id], 40, 33));
  const a = g.z.archers.find(u => u.id === id);
  assert.ok(until(g, () => !a.route?.length && Math.floor(a.x) === 40, 30));
  const r = ok(g.api.returnToReserve([id]));
  assert.deepEqual(r.returning, [id]);
  assert.equal(g.api.garrisonStatus().returning, 1);
  let steps = 0;
  while (!g.z.reserve.some(u => u.id === id) && steps < 1800) {
    assert.equal(a.loophole, undefined, 'no keep fire while walking');
    g.api.step(1 / 60); steps++;
  }
  assert.ok(g.z.reserve.some(u => u.id === id), 'arrived');
  assert.ok(steps > 60 * 3, `walking takes time (${steps} ticks)`);
  for (const key of ['x', 'y', 'post', 'route', 'returning']) assert.equal(Object.hasOwn(a, key), false, key);

  // Boxed in: the order is refused with a reason and the soldier stays put, deployed.
  const h = fresh(), boxed = h.z.reserve[0].id;
  ok(h.api.deploy([boxed], 40, 40));
  const s = h.z.archers.find(u => u.id === boxed);
  assert.ok(until(h, () => !s.route?.length && Math.floor(s.x) === 40 && Math.floor(s.y) === 40, 40));
  for (const [x, y] of [[39, 40], [41, 40], [40, 39], [40, 41]]) place(h, 'wall', x, y);
  const refused = h.api.returnToReserve([boxed]);
  assert.equal(refused.ok, false); assert.match(refused.reason, /route|reach/i);
  assert.equal(s.returning, undefined); assert.ok(h.z.archers.includes(s));
  h.api.step(1);
  assert.ok(h.z.archers.includes(s));
});

test('garrison: Recall Garrison orders every deployed soldier home by walking', () => {
  const g = fresh(), ids = g.z.reserve.slice(0, 3).map(a => a.id);
  ok(g.api.deploy(ids, 36, 33));
  assert.ok(until(g, () => g.z.archers.every(a => !a.route?.length), 30));
  const r = ok(g.api.recallGarrison());
  assert.deepEqual([...r.returning].sort(), [...ids].sort());
  assert.equal(g.z.archers.length, 3, 'nobody teleports');
  assert.equal(g.api.recallGarrison().reason, 'Everyone is already returning');
  assert.ok(until(g, () => g.z.archers.length === 0, 60));
  assert.equal(g.z.reserve.length, 12);
  assert.equal(g.api.recallGarrison().reason, 'No deployed soldiers');
});

test('garrison: snipers use their rifle and rounds, flamers stay in reserve', () => {
  const g = fresh(); applyKeepLevel(g.state, 4); g.state.salvage = 5000;
  const sniper = ok(g.api.recruit(1, 'sniper')).ids[0], flamer = ok(g.api.recruit(1, 'flamer')).ids[0];
  ok(g.api.dismiss(g.z.reserve.filter(a => a.kind === 'archer').map(a => a.id)));
  const s = g.z.reserve.find(a => a.id === sniper), f = g.z.reserve.find(a => a.id === flamer);
  assert.notEqual(s.loophole, undefined); assert.equal(f.loophole, undefined);
  // A lone defender holds the position over the door, facing south. Beyond
  // bow range (9 from the parapet), within the rifle's 14.
  assert.equal(firingPositions(g.state)[s.loophole].face, 'south');
  const enemy = dummy(g, 31, 43), ammo = s.ammo;
  step(g, R.sniper.seconds * 2 + 0.5);
  assert.equal(s.shots, 3); assert.equal(s.ammo, ammo - 3);
  assert.equal(1e9 - enemy.hp, 3 * R.sniper.damage);
  assert.equal(f.shots, undefined);
  // Out of rounds: the position is released.
  s.ammo = 0; g.api.step(1 / 60);
  assert.equal(s.loophole, undefined);
});

test('garrison: a keep upgrade adds positions only when construction completes', () => {
  const g = fresh(); g.state.siegeIndex = 3; g.z.survived = 2; g.state.salvage = 3000;
  ok(g.api.upgradeKeep());
  assert.equal(g.z.keep.level, 1);
  step(g, 1, 0.25);
  assert.equal(g.api.garrisonStatus().capacity, 4); assert.equal(manned(g).length, 4);
  ok(g.api.completeBlueprints());
  assert.equal(g.z.keep.level, 2);
  assert.equal(g.api.garrisonStatus().capacity, 6); assert.equal(manned(g).length, 6);
});

test('garrison: save and load keep the roster, positions, cooldowns and returning soldiers', () => {
  const g = fresh();
  dummy(g, 25, 31); step(g, 0.5);
  for (const u of g.z.zombies) u.hp = 0; g.api.step(1 / 60);
  ok(g.api.deploy([g.z.reserve[5].id], 40, 33));
  assert.ok(until(g, () => g.z.archers.every(a => !a.route?.length), 30));
  ok(g.api.returnToReserve([g.z.archers[0].id]));
  g.api.step(0.2);
  const text = g.api.saveZombie(); assert.ok(text);
  const copy = fresh(); ok(copy.api.loadZombie(text));
  assert.deepEqual(copy.z.reserve, g.z.reserve);
  assert.equal(copy.z.archers[0].returning, true);
  const total = x => x.z.archers.length + x.z.reserve.length;
  assert.equal(total(copy), 12);
  // The same fight afterwards: identical shots, no duplicates.
  const a = dummy(g, 25, 31), b = dummy(copy, 25, 31);
  for (let i = 0; i < 180; i++) { g.api.step(1 / 60); copy.api.step(1 / 60); }
  assert.equal(b.hp, a.hp);
  assert.deepEqual(copy.z.reserve.map(u => [u.id, u.shots, u.loophole]), g.z.reserve.map(u => [u.id, u.shots, u.loophole]));
  assert.ok(until(copy, () => copy.z.archers.length === 0, 60), 'the returning soldier still arrives after a load');
  assert.equal(total(copy), 12);
});

test('garrison: kills pile corpses as usual and roof soldiers fight alongside the positions', () => {
  const g = fresh(), roof = g.z.reserve[11].id;
  ok(g.api.deploy([roof], 30, 31, 30, 31, 1));
  const r = g.z.archers[0];
  assert.ok(until(g, () => !r.route?.length && !r.climb, 30));
  const killed = g.z.killed ?? 0, enemy = zombie(g, 25, 31, { speed: 0 });
  assert.ok(until(g, () => enemy.hp <= 0, 10, 1 / 60));
  assert.equal(g.z.killed, killed + 1);
  assert.ok(g.z.corpses.reduce((s, v) => s + v, 0) > 0, 'the body lies where it fell');
  assert.ok((r.shots ?? 0) + (holder(g, 'west').shots ?? 0) >= 1);
});

test('garrison: a large horde round the keep adds little simulation time', () => {
  const run = garrison => {
    const g = fresh(7);
    if (!garrison) ok(g.api.dismiss(g.z.reserve.map(a => a.id)));
    for (let i = 0; i < 300; i++) {
      const angle = i / 300 * Math.PI * 2, d = 4 + (i % 9);
      dummy(g, Math.round(31 + Math.cos(angle) * d), Math.round(31 + Math.sin(angle) * d));
    }
    g.api.step(1 / 60);
    const start = performance.now();
    for (let i = 0; i < 120; i++) g.api.step(1 / 60);
    return performance.now() - start;
  };
  run(true); run(false);
  const on = Math.min(run(true), run(true)), off = Math.min(run(false), run(false));
  assert.ok(on < off * 1.5 + 20, `garrison ${on.toFixed(1)} ms vs none ${off.toFixed(1)} ms for 2 s of 300 zombies`);
});
