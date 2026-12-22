import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, invalidate, nodeOf } from '../src/sim/zombie/graph.js';
import { accessReport } from '../src/sim/zombie/access.js';
import { destroyPiece, heightOf } from '../src/sim/zombie/combat.js';
import { zombieGameAt, place, quietSiege, zombie, position, tile, node } from './zombie-helpers.js';

const R = CONFIG.zombie;
const spanPieces = g => g.z.structures.filter(s => s.type === 'bridge');
const edge = (g, from, to) => graph(g.state).adj[from].find(e => e.node === to);

function anchors(lowType = 'wall', highType = 'highwall') {
  const g = zombieGameAt(7);
  const low = place(g, lowType, 20, 20);
  if (highType === 'highgate') {
    place(g, 'highwall', 24, 19); place(g, 'highwall', 24, 21);
  }
  const high = place(g, highType, 24, 20);
  return { g, low, high };
}

function mixed() {
  const fixture = anchors();
  const plan = fixture.g.api.placeBridge(20, 20, 24, 20);
  assert.equal(plan.ok, true, plan.reason);
  return { ...fixture, plan, from: node(23, 20, 1), to: node(24, 20, 1) };
}

test('bridge landings: equal decks keep their price, height and ordinary edges', () => {
  for (const type of ['wall', 'highwall']) {
    const { g } = anchors(type, type), expected = type === 'wall' ? 2 : 3;
    const plan = g.api.placeBridge(20, 20, 24, 20);
    assert.equal(plan.ok, true); assert.equal(plan.landing, null);
    assert.equal(plan.cost, 3 * R.prices.bridge);
    assert.deepEqual(graph(g.state).landings, []);
    for (const p of spanPieces(g)) assert.equal(graph(g.state).deckHeight[tile(p.x, p.y)], expected);
    assert.equal(edge(g, node(23, 20, 1), node(24, 20, 1)).transition, undefined);
    // Old spans without an explicit deck height still follow their anchors.
    for (const p of spanPieces(g)) delete p.height;
    invalidate(g.state);
    assert.equal(graph(g.state).deckHeight[tile(22, 20)], expected);
  }
});

test('bridge landings: previews, reverse drags and high anchor kinds share one geometry and whole price', () => {
  for (const type of ['highwall', 'highstairs', 'highgate']) {
    const { g, high } = anchors('wall', type), salvage = g.state.salvage;
    const forward = g.api.previewBridge(20, 20, 24, 20), reverse = g.api.previewBridge(24, 20, 20, 20);
    const landing = { x: 24, y: 20, dir: 'w', cost: R.bridgeLandingCost };
    assert.equal(forward.ok, true, forward.reason);
    assert.deepEqual(forward.landing, landing); assert.deepEqual(reverse.landing, landing);
    assert.deepEqual(forward.tiles, [...reverse.tiles].reverse());
    assert.equal(forward.cost, 3 * R.prices.bridge + R.bridgeLandingCost);
    assert.equal(reverse.cost, forward.cost);
    assert.deepEqual(g.api.previewLine('bridge', 20, 20, 24, 20).landing, landing);
    assert.equal(g.state.salvage, salvage, 'previews do not spend');
    const before = { type: high.type, hp: high.hp, maxHp: high.maxHp };
    const built = g.api.placeBridge(24, 20, 20, 20);
    assert.deepEqual(built.landing, landing); assert.equal(salvage - g.state.salvage, forward.cost);
    const nav = graph(g.state);
    assert.deepEqual(nav.landings, [{ span: built.span, bridge: tile(23, 20), anchor: tile(24, 20), dir: 'w' }]);
    for (const p of spanPieces(g)) assert.equal(nav.deckHeight[tile(p.x, p.y)], 2);
    assert.deepEqual({ type: high.type, hp: high.hp, maxHp: high.maxHp }, before);
    for (const [a, b] of [[node(23, 20, 1), node(24, 20, 1)], [node(24, 20, 1), node(23, 20, 1)]]) {
      assert.equal(edge(g, a, b).transition, 'landing'); assert.equal(edge(g, a, b).seconds, R.bridgeLandingSeconds);
      assert.deepEqual(route(g.state, a, b), [a, b]);
      assert.deepEqual(route(g.state, a, b, { hostile: true }), [a, b]);
    }
  }
});

test('bridge landings: ground access still needs real stairs and access reports name only those stairs', () => {
  const { g, low, high, from, to } = mixed();
  for (const hostile of [false, true]) {
    assert.equal(route(g.state, node(22, 21), to, { hostile }), null);
    assert.equal(route(g.state, to, node(22, 21), { hostile }), null);
  }
  assert.equal(accessReport(g.state, to).ok, false);
  for (const n of [from, to]) assert.ok(graph(g.state).adj[n].every(e => e.node >= 4096), 'landing never meets ground');
  assert.equal(g.api.place('stairs', 20, 20, { dir: 's' }).ok, true);
  const report = accessReport(g.state, to);
  assert.equal(report.ok, true); assert.ok(report.stairs.includes(low.id));
  assert.ok(!report.stairs.includes(high.id), 'the high wall has no staircase of its own');
});

test('bridge landings: soldiers and zombies cross both ways over the full timed, continuous height change', () => {
  for (const faction of ['soldier', 'zombie']) for (const reverse of [false, true]) {
    const { g, from, to } = mixed(), source = reverse ? to : from, target = reverse ? from : to;
    const a = g.z.archers[0]; g.z.archers = faction === 'soldier' ? [a] : [];
    quietSiege(g);
    zombie(g, 60, 60, { speed: 0, hp: 1e9, maxHp: 1e9 });
    const unit = faction === 'soldier' ? a : zombie(g, source % 64, Math.floor(source % 4096 / 64), { layer: 1 });
    position(unit, source % 64, Math.floor(source % 4096 / 64), 1);
    if (faction === 'soldier') {
      unit.cooldown = 1e9; unit.stance = 'hold';
      assert.equal(g.api.move([unit.id], target % 64, Math.floor(target % 4096 / 64), 1).ok, true);
    } else unit._moveTo = target;
    const start = reverse ? 3 : 2, end = reverse ? 2 : 3;
    let elapsed = 0, intermediate = false;
    while (nodeOf(unit) !== target && elapsed < R.bridgeLandingSeconds + 1) {
      g.api.step(1 / 60); elapsed += 1 / 60;
      const height = heightOf(g.state, unit);
      assert.ok(height >= 2 && height <= 3);
      if (unit.climb) {
        assert.equal(unit.climb.transition, 'landing');
        assert.equal(unit.climb.total, R.bridgeLandingSeconds);
        const expected = start + (end - start) * (1 - unit.climb.remaining / unit.climb.total);
        assert.ok(Math.abs(height - expected) < 1e-9); intermediate ||= height > 2 && height < 3;
      }
    }
    assert.equal(nodeOf(unit), target, `${faction}, reverse ${reverse}`);
    assert.ok(elapsed + 1e-9 >= R.bridgeLandingSeconds); assert.ok(intermediate);
    assert.equal(heightOf(g.state, unit), end);
  }
});

test('bridge landings: span or anchor loss cancels a unit midway without changing the surviving high wall', () => {
  for (const loss of ['bridge', 'anchor']) for (const reverse of [false, true]) {
    const { g, low, high, from, to } = mixed();
    const a = g.z.archers[0]; g.z.archers = [a]; quietSiege(g);
    zombie(g, 60, 60, { speed: 0, hp: 1e9, maxHp: 1e9 });
    const source = reverse ? to : from, target = reverse ? from : to;
    position(a, source % 64, Math.floor(source % 4096 / 64), 1); a.cooldown = 1e9; a.stance = 'hold';
    assert.equal(g.api.move([a.id], target % 64, Math.floor(target % 4096 / 64), 1).ok, true);
    g.api.step(.3); assert.equal(a.climb?.transition, 'landing');
    const saved = { type: high.type, hp: high.hp, maxHp: high.maxHp };
    destroyPiece(g.state, loss === 'bridge' ? spanPieces(g)[0] : low);
    assert.equal(graph(g.state).landings.length, 0); assert.equal(edge(g, from, to), undefined);
    assert.equal(a.climb, null, 'no climb survives its edge');
    assert.deepEqual({ type: high.type, hp: high.hp, maxHp: high.maxHp }, saved);
    assert.equal(graph(g.state).deckHeight[tile(high.x, high.y)], 3);
    g.api.step(.2); assert.equal(a.climb, null);
  }
});

test('bridge landings: exact prices cover affordability, weighted repair, rebuilding and demolition', () => {
  const { g } = anchors();
  const total = 3 * R.prices.bridge + R.bridgeLandingCost;
  g.state.salvage = total - 1;
  assert.match(g.api.previewBridge(20, 20, 24, 20).reason, /salvage/i);
  assert.equal(g.api.placeBridge(20, 20, 24, 20).ok, false); assert.equal(spanPieces(g).length, 0);
  g.state.salvage = 1000;
  assert.equal(g.api.placeBridge(20, 20, 24, 20).ok, true);
  const pieces = spanPieces(g), end = pieces.find(p => p.x === 23);
  assert.equal(pieces.reduce((sum, p) => sum + p.cost, 0), total);
  assert.equal(end.cost, R.prices.bridge + R.bridgeLandingCost);
  end.hp = end.maxHp / 2;
  assert.equal(g.api.refundOf(22, 20).refund, Math.floor((total - end.cost / 2) * R.refunds.earlier));
  const repair = end.cost * R.repairRate / 2, before = g.state.salvage;
  assert.equal(g.api.repairPrice(22, 20), repair); assert.equal(g.api.repair(22, 20).cost, repair);
  assert.equal(before - g.state.salvage, repair);
  g.state.siegeIndex++;
  destroyPiece(g.state, pieces[0]);
  assert.equal(g.api.repairPrice(22, 20), total); assert.equal(g.api.repair(22, 20).cost, total);
  assert.equal(graph(g.state).landings.length, 1);
  assert.equal(g.api.demolish(22, 20).refund, Math.floor(total * R.refunds.earlier), 'a rebuilt span refunds 75% of what it cost');
  assert.equal(graph(g.state).landings.length, 0);
});

test('bridge landings: fallen spans refuse missing, incompatible or unpaid rebuilt anchors', () => {
  for (const change of ['missing', 'both-high', 'swapped']) {
    const { g, low, high } = mixed(), pieces = spanPieces(g);
    destroyPiece(g.state, low);
    const salvage = g.state.salvage;
    assert.equal(g.api.repair(22, 20).ok, false); assert.equal(g.state.salvage, salvage);
    if (change === 'missing') continue;
    assert.equal(g.api.repair(20, 20).ok, true);
    low.type = 'highwall';
    if (change === 'swapped') high.type = 'wall';
    invalidate(g.state);
    const before = g.state.salvage, result = g.api.repair(22, 20);
    assert.equal(result.ok, false); assert.match(result.reason, /height|landing/i);
    assert.equal(g.state.salvage, before); assert.ok(pieces.every(p => p.destroyed));
  }
});

test('bridge landings: save/load preserves deck height, price and derived edges', () => {
  const { g, from, to } = mixed(), copy = zombieGameAt(7), saved = g.api.saveZombie();
  assert.equal(copy.api.loadZombie(saved).ok, true);
  assert.deepEqual(copy.z.structures, g.z.structures);
  assert.deepEqual(graph(copy.state).landings, graph(g.state).landings);
  assert.equal(edge(copy, from, to).transition, 'landing');
  assert.equal(copy.api.demolish(22, 20).refund, Math.floor((3 * R.prices.bridge + R.bridgeLandingCost) * R.refunds.earlier));
});

test('bridge landings: an unrelated high wall alongside the span never acquires an edge', () => {
  const { g } = mixed(); place(g, 'highwall', 22, 19);
  assert.equal(edge(g, node(22, 20, 1), node(22, 19, 1)), undefined);
  assert.equal(edge(g, node(22, 19, 1), node(22, 20, 1)), undefined);
  assert.equal(graph(g.state).landings.length, 1);
});

test('bridge landings: mixed drawbridges and anchor differences beyond one are refused clearly', () => {
  const { g } = anchors(), salvage = g.state.salvage;
  assert.match(g.api.previewBridge(20, 20, 24, 20, 'drawbridge').reason, /height/i);
  assert.equal(g.api.placeBridge(20, 20, 24, 20, 'drawbridge').ok, false);
  const old = R.highWallHeight;
  try {
    R.highWallHeight = R.wallHeight + 2;
    assert.match(g.api.previewBridge(20, 20, 24, 20).reason, /height|level/i);
    assert.equal(g.api.placeBridge(20, 20, 24, 20).ok, false);
  } finally { R.highWallHeight = old; }
  assert.equal(g.state.salvage, salvage); assert.equal(spanPieces(g).length, 0);
});
