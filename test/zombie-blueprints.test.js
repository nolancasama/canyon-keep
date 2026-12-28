// Worker construction from blueprints (DESIGN_DECISIONS 2026-12-21, D).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, flow } from '../src/sim/zombie/graph.js';
import { applyKeepLevel, blueprintSeconds } from '../src/sim/zombie/blueprints.js';
import { zombieGame, zombie, tile } from './zombie-helpers.js';

const C = CONFIG.zombie.construction, dt = CONFIG.zombie.dt;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
const live = (builders = 3) => zombieGame(123, { instant: false, builders });
const until = (g, done, seconds) => { for (let t = 0; t < seconds && !done(); t += dt) g.api.step(dt); return done(); };
const prices = CONFIG.zombie.prices;
function planner(builders = 0) {
  const g = live(builders);
  applyKeepLevel(g.state, 4);
  g.state.salvage = 1000;
  return g;
}

test('blueprints: every conversion charges the catalog difference and carries labour on the same plan', () => {
  for (const [from, tool, type] of [
    ['wall', 'gate', 'gate'], ['wall', 'stairs', 'stairs'], ['wall', 'highwall', 'highwall'],
    ['highwall', 'highgate', 'highgate'], ['highwall', 'stairs', 'highstairs'], ['gate', 'highgate', 'highgate'],
    ['walkway', 'stairs', 'walkwaystairs'], ['wall', 'connector', 'connector'], ['highwall', 'connector', 'highconnector'],
    ['walkway', 'wall', 'wall'], ['walkway', 'connector', 'connector'],
  ]) {
    const g = planner();
    if (tool.includes('gate') || from === 'gate') {
      const side = tool === 'highgate' ? 'highwall' : 'wall';
      ok(g.api.place(side, 29, 40)); ok(g.api.place(side, 31, 40));
    }
    const initial = g.state.salvage;
    ok(g.api.place(from, 30, 40));
    const bp = g.z.blueprints.at(-1), count = g.z.blueprints.length;
    bp.progress = .4;
    ok(g.api.setBlueprintPriority(bp.id));
    const before = structuredClone(bp), delta = prices[type] - prices[from];
    const preview = ok(g.api.preview(tool, 30, 40, { dir: 'n' }));
    assert.deepEqual([preview.type, preview.conversion, preview.fromBlueprint, preview.cost], [type, true, bp.id, delta]);
    assert.deepEqual(bp, before);
    assert.equal(ok(g.api.place(tool, 30, 40, { dir: 'n' })).cost, delta);
    assert.equal(g.z.blueprints.length, count);
    assert.equal(g.z.blueprints.at(-1), bp);
    assert.deepEqual([bp.type, bp.pieces[0].type, bp.cost, bp.priority, bp.seconds], [type, type, prices[type], true, blueprintSeconds(type)]);
    assert.equal(bp.progress, before.progress * before.seconds / bp.seconds);
    assert.equal(g.state.salvage, initial - prices[type]);
    const after = structuredClone(bp);
    ok(g.api.undo());
    assert.deepEqual(g.z.blueprints.at(-1), before);
    assert.equal(g.state.salvage, initial - prices[from]);
    ok(g.api.redo());
    assert.deepEqual(g.z.blueprints.at(-1), after);
    const refund = ok(g.api.cancelBlueprint(bp.id)).refund;
    assert.equal(refund, Math.floor(prices[type] * (1 - C.cancelPenalty * after.progress)));
    assert.ok(g.state.salvage <= initial);
    while (g.api.history().undo?.ok) ok(g.api.undo());
    assert.ok(g.state.salvage <= 1000);
  }
});

test('blueprints: a working builder keeps the same assignment through a conversion', () => {
  const g = planner(1);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  assert.ok(until(g, () => bp.workers === 1, 60));
  const builder = g.z.civilians.find(c => c.work?.target?.blueprint === bp.id);
  const seconds = bp.progress * bp.seconds;
  ok(g.api.place('highwall', 30, 40));
  assert.equal(bp.workers, 1);
  assert.equal(builder.work.target.blueprint, bp.id);
  assert.equal(bp.progress, seconds / bp.seconds);
  g.api.step(dt);
  assert.equal(bp.workers, 1);
  assert.ok(bp.progress > seconds / bp.seconds);
});

test('blueprints: upgrade chains, undo, redo and cancellation cannot mint salvage', () => {
  const g = planner(), initial = g.state.salvage;
  ok(g.api.place('highwall', 29, 40)); ok(g.api.place('highwall', 31, 40));
  ok(g.api.place('wall', 30, 40)); ok(g.api.completeBlueprints());
  const base = g.state.salvage, id = g.z.structures.find(s => s.x === 30 && s.y === 40).id;
  ok(g.api.place('highwall', 30, 40));
  const bp = g.z.blueprints[0];
  bp.progress = .3;
  ok(g.api.place('highgate', 30, 40));
  assert.deepEqual(bp.replaces, [id]);
  assert.equal(bp.cost, prices.highgate - prices.wall);
  for (let i = 0; i < 3; i++) {
    ok(g.api.undo()); ok(g.api.redo());
    assert.equal(g.state.salvage, base - bp.cost);
  }
  ok(g.api.undo()); ok(g.api.cancelBlueprint(bp.id));
  assert.equal(g.api.redo().ok, false);
  assert.ok(g.state.salvage <= base);
  ok(g.api.place('highwall', 30, 40)); ok(g.api.place('highgate', 30, 40));
  ok(g.api.completeBlueprints());
  assert.equal(g.z.structures.find(s => s.id === id).type, 'highgate');
  assert.ok(g.state.salvage < initial);
});

test('blueprints: refusals leave plans and salvage untouched, including adaptive tech and planned entrances', () => {
  const g = live(0);
  ok(g.api.place('wall', 30, 40));
  ok(g.api.place('wall', 30, 39));
  const refuse = (type, dir) => {
    const before = JSON.stringify([g.z.blueprints, g.state.salvage]);
    assert.equal(g.api.place(type, 30, 40, { dir }).ok, false);
    assert.equal(JSON.stringify([g.z.blueprints, g.state.salvage]), before);
  };
  refuse('highwall'); refuse('connector'); refuse('gate'); refuse('stairs', 'bad'); refuse('stairs', 'n');
  applyKeepLevel(g.state, 2);
  ok(g.api.place('highwall', 30, 40));
  ok(g.api.place('highwall', 30, 39));
  refuse('stairs', 'n');
  g.state.salvage = 0;
  refuse('stairs', 's');
  g.state.salvage = 100;
  ok(g.api.place('wall', 30, 41));
  assert.equal(ok(g.api.preview('stairs', 30, 40, { dir: 's' })).type, 'highstairs');
});

test('blueprints: plans leave the live graph, walk and deck tiles and zombie flow untouched until completion', () => {
  const g = planner(), nav = graph(g.state), field = flow(g.state);
  const walk = nav.walk.slice(), decks = nav.decks.slice(), revision = g.z.structureRevision;
  ok(g.api.placeLine('wall', 29, 40, 31, 40));
  ok(g.api.placeLine('gate', 30, 40, 30, 40));
  ok(g.api.place('walkway', 32, 40));
  assert.equal(g.z.structureRevision, revision);
  assert.equal(graph(g.state), nav);
  assert.deepEqual(nav.walk, walk);
  assert.deepEqual(nav.decks, decks);
  assert.equal(flow(g.state), field);
  ok(g.api.completeBlueprints());
  assert.notEqual(flow(g.state), field);
  assert.equal(graph(g.state).decks[tile(30, 40)].type, 'gate');
  assert.equal(graph(g.state).decks[tile(32, 40)].type, 'walkway');
});

test('blueprints: both span types wait for every anchor, survive v13 saves and skip priority assignments', () => {
  for (const type of ['bridge', 'drawbridge']) {
    const g = planner(3);
    ok(g.api.place('wall', 30, 40)); ok(g.api.place('wall', 33, 40));
    ok(g.api.placeBridge(30, 40, 33, 40, type));
    const [a, b, span] = g.z.blueprints;
    ok(g.api.setBlueprintPriority(span.id));
    assert.deepEqual(span.waitingFor, [a.id, b.id]);
    assert.equal(span.status, 'Waiting for supports');
    const saved = g.api.saveZombie(), copy = live(0);
    ok(copy.api.loadZombie(saved));
    assert.deepEqual(copy.z.blueprints[2].waitingFor, span.waitingFor);
    for (const id of [span.id, 999999]) {
      const bad = JSON.parse(saved);
      bad.state.zombie.blueprints[2].waitingFor = [id];
      assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok, false);
    }
    g.api.step(dt);
    assert.equal(span.workers, 0);
    assert.ok(g.z.civilians.every(c => c.work?.target?.blueprint !== span.id));
    a.progress = 1; g.api.step(dt);
    assert.deepEqual(span.waitingFor, [b.id]);
    b.progress = 1; g.api.step(dt);
    assert.equal(span.status, 'Waiting for builders');
    assert.equal(span.waitingFor, undefined);
    assert.ok(until(g, () => span.workers > 0, 60));
  }
});

test('blueprints: support conversions revalidate the span and cascade cancellation is one reversible payment', () => {
  const g = planner(), initial = g.state.salvage;
  ok(g.api.place('wall', 30, 40)); ok(g.api.place('wall', 33, 40));
  ok(g.api.placeBridge(30, 40, 33, 40, 'drawbridge'));
  const [a, b, span] = g.z.blueprints;
  ok(g.api.place('stairs', 30, 40, { dir: 'n' }));
  assert.deepEqual(span.waitingFor, [a.id, b.id]);
  const before = structuredClone(g.z.blueprints), paid = g.state.salvage;
  ok(g.api.place('highwall', 33, 40));
  assert.equal(g.z.blueprints.length, 2);
  assert.equal(g.state.salvage, paid + span.cost - (prices.highwall - prices.wall));
  assert.match(g.z.blueprintEvents.at(-1).message, /support was removed/);
  ok(g.api.undo());
  assert.deepEqual(g.z.blueprints, before);
  assert.equal(g.state.salvage, paid);
  ok(g.api.redo()); ok(g.api.undo());
  assert.equal(g.state.salvage, paid);
  ok(g.api.cancelBlueprint(b.id));
  assert.equal(g.z.blueprints.length, 1);
  ok(g.api.cancelBlueprint(a.id));
  assert.equal(g.state.salvage, initial);
  assert.equal(g.api.undo().ok, false);
});

test('blueprints: an upgraded support keeps its paid landing when the other end converts', () => {
  const g = planner();
  ok(g.api.place('highwall', 30, 40)); ok(g.api.place('wall', 33, 40));
  ok(g.api.placeBridge(30, 40, 33, 40));
  const [a, b, span] = g.z.blueprints;
  ok(g.api.place('stairs', 30, 40, { dir: 'n' }));
  assert.deepEqual(span.waitingFor, [a.id, b.id]);
  ok(g.api.place('highwall', 33, 40));
  assert.equal(g.z.blueprints.includes(span), false, 'the stored deck would be too low');
  ok(g.api.undo());
  assert.deepEqual(g.z.blueprints.at(-1), span);
});

test('blueprints: losing a completed support cancels a waiting bridge on demolition or destruction', () => {
  for (const destroy of [false, true]) {
    const g = planner();
    ok(g.api.place('wall', 30, 40)); ok(g.api.completeBlueprints());
    ok(g.api.place('wall', 33, 40)); ok(g.api.placeBridge(30, 40, 33, 40));
    const before = structuredClone(g.z.blueprints), paid = g.state.salvage;
    let refund = 0;
    if (destroy) {
      const anchor = g.z.structures.find(s => s.x === 30 && s.y === 40);
      anchor.hp = 0; anchor.destroyed = true;
      g.api.step(dt);
    } else refund = ok(g.api.demolish(30, 40)).refund;
    assert.equal(g.z.blueprints.length, 1);
    assert.equal(g.state.salvage, paid + before[1].cost + refund);
    assert.match(g.z.blueprintEvents.at(-1).message, /Bridge plan cancelled/);
    if (!destroy) {
      ok(g.api.undo());
      assert.deepEqual(g.z.blueprints, before);
      assert.equal(g.state.salvage, paid);
      ok(g.api.redo());
      assert.equal(g.z.blueprints.length, 1);
    }
  }
});

test('blueprints: placement plans a walkable, inert blueprint, charges at once and reserves the footprint', () => {
  const g = live(0), salvage = g.state.salvage, structures = g.z.structures.length;
  const r = ok(g.api.place('wall', 30, 40));
  assert.equal(g.state.salvage, salvage - CONFIG.zombie.prices.wall);
  assert.equal(g.z.structures.length, structures, 'nothing is built yet');
  const [bp] = g.api.blueprints();
  assert.deepEqual([bp.type, bp.tiles, bp.progress, bp.status, bp.cost], ['wall', [{ x: 30, y: 40 }], 0, 'Waiting for builders', CONFIG.zombie.prices.wall]);
  assert.deepEqual(r.blueprints, [bp.id]);
  assert.equal(graph(g.state).walk[tile(30, 40)], 1, 'a blueprint is walkable');
  assert.ok(!graph(g.state).walls[tile(30, 40)], 'a blueprint is not solid');
  assert.equal(g.api.place('wall', 30, 40).ok, false, 'reserved footprint refuses overlap');
});

test('blueprints: builders walk out, cap each site at min(4, tiles + 1) and progress at n^0.8 / seconds', () => {
  const g = live(4);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  assert.ok(until(g, () => bp.workers > 0, 60), 'builders arrive');
  assert.equal(bp.status, `Building (${bp.workers})`);
  const p0 = bp.progress, n = bp.workers;
  g.api.step(dt);
  if (bp.workers === n && bp.progress < 1) assert.ok(Math.abs(bp.progress - p0 - dt * n ** C.workerExponent / C.buildSeconds.wall) < 1e-9);
  assert.ok(until(g, () => !g.z.blueprints.length, 60), 'the wall completes');
  assert.ok(g.z.blueprints.every(b => b.workers <= 2));
  assert.equal(g.z.structures.find(s => s.x === 30 && s.y === 40)?.type, 'wall');
  assert.equal(graph(g.state).walls[tile(30, 40)]?.type, 'wall', 'complete: solid like instant placement');
});

test('blueprints: high priority goes first, then oldest; cancel refunds cost × (1 − 0.25 × progress)', () => {
  const g = live(0);
  ok(g.api.place('wall', 30, 40)); ok(g.api.place('wall', 34, 40));
  const [old, young] = g.z.blueprints;
  ok(g.api.setBlueprintPriority(young.id, true));
  ok(g.api.setBuilderCrew(1));
  assert.ok(until(g, () => young.workers > 0 || old.workers > 0, 60));
  assert.equal(young.workers, 1, 'the priority blueprint is worked first');
  for (const [progress, share] of [[0, 1], [.5, .875], [1, .75]]) {
    const before = g.state.salvage;
    ok(g.api.place('wall', 40, 44));
    const bp = g.z.blueprints.at(-1); bp.progress = progress;
    assert.equal(ok(g.api.cancelBlueprint(bp.id)).refund, Math.floor(CONFIG.zombie.prices.wall * share));
    assert.equal(g.state.salvage, before - CONFIG.zombie.prices.wall + Math.floor(CONFIG.zombie.prices.wall * share));
  }
});

test('blueprints: danger interrupts builders, and the alarm stops construction', () => {
  const g = live(3);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  assert.ok(until(g, () => bp.workers > 0, 60));
  zombie(g, 30, 43, { hp: 1e9, maxHp: 1e9, speed: 0 });
  assert.ok(until(g, () => bp.workers === 0, 5), 'builders retreat');
  const progress = bp.progress;
  g.api.step(2);
  assert.equal(bp.progress, progress, 'no progress while interrupted');
  for (const z of g.z.zombies) z.hp = 0;
  ok(g.api.soundEvacuation());
  g.api.step(30);
  assert.equal(bp.progress, progress, 'the alarm stops construction');
});

test('blueprints: completion waits for an occupant to step aside', () => {
  const g = live(0);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0], soldier = g.z.archers.find(a => a.hp > 0);
  Object.assign(soldier, { x: 30.5, y: 40.5, layer: 0, route: null }); delete soldier.node;
  soldier.post = { x: 30, y: 40, layer: 0 };
  bp.progress = 1;
  g.api.step(dt);
  assert.ok(!g.z.blueprints.length || bp.status === 'Waiting for footprint clearance');
  if (!g.z.blueprints.length) assert.notDeepEqual([Math.floor(soldier.x), Math.floor(soldier.y)], [30, 40], 'the soldier stepped aside');
});

test('blueprints: blueprints and the builder crew survive save, load and checkpoint restart', () => {
  const g = live(2);
  ok(g.api.place('wall', 30, 40)); ok(g.api.place('house', 36, 40, { dir: 'e' }));
  g.z.blueprints[0].progress = .4; g.z.blueprints[1].priority = true;
  const saved = g.api.saveZombie(), copy = live(0);
  ok(copy.api.loadZombie(saved));
  assert.equal(copy.z.builderCrew, 2);
  assert.deepEqual(copy.api.blueprints().map(b => [b.id, b.type, b.progress, b.priority]), g.api.blueprints().map(b => [b.id, b.type, b.progress, b.priority]));
  const bad = JSON.parse(saved); bad.state.zombie.blueprints[0].progress = 2;
  assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok, false, 'invalid blueprints are rejected');
  const noBlueprints = JSON.parse(saved); delete noBlueprints.state.zombie.blueprints; delete noBlueprints.state.zombie.builderCrew;
  ok(copy.api.loadZombie(JSON.stringify(noBlueprints)));
  assert.deepEqual([copy.z.blueprints, copy.z.builderCrew], [[], C.builderCrew], 'older v13 saves load with none');
});
