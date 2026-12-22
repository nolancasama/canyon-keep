// Retractable drawbridges (SPEC §16.6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, route, flow, nodeOf } from '../src/sim/zombie/graph.js';
import { zombieGameAt, place, line, quietSiege, zombie, node, position, until } from './zombie-helpers.js';

const R = CONFIG.zombie;
const keepAlive = g => zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
const SPAN = [23, 24, 25];
const onSpan = u => u.layer === 1 && Math.floor(u.y) === 14 && SPAN.includes(Math.floor(u.x));
// West wall 14..22 (stairs 13), east wall 26..28 (stairs 29), a drawbridge
// over 23..25, all on row 14. The ground below and around stays open.
function castle(g, type = 'drawbridge') {
  place(g, 'stairs', 13, 14); line(g, 'wall', 14, 14, 22, 14);
  line(g, 'wall', 26, 14, 28, 14); place(g, 'stairs', 29, 14);
  const r = g.api.placeBridge(22, 14, 26, 14, type);
  assert.equal(r.ok, true, r.reason);
  return g.z.structures.filter(s => s.type === type);
}

test('drawbridge: built like a flying bridge but dearer and shorter, lowered when built, saved after its timed motion', () => {
  const g = zombieGameAt(7), salvage = g.state.salvage, span = castle(g);
  assert.equal(span.length, 3); assert.equal(span.reduce((sum, s) => sum + s.cost, 0), 3 * R.prices.drawbridge); assert.ok(salvage > g.state.salvage);
  assert.ok(R.prices.drawbridge > R.prices.bridge);
  assert.ok(span.every(s => s.raised === false && s.hp === R.pieceHp.drawbridge));
  assert.equal(g.api.previewLine('drawbridge', 30, 20, 30, 20).ok, false);
  line(g, 'wall', 30, 20, 30, 20); line(g, 'wall', 36, 20, 36, 20);
  const long = g.api.previewLine('drawbridge', 30, 20, 36, 20);
  assert.equal(long.ok, false); assert.match(long.reason, /Longest drawbridge span is 4/);
  assert.equal(g.api.previewLine('bridge', 30, 20, 36, 20).ok, true, 'a flying bridge spans it');
  assert.equal(g.api.place('drawbridge', 40, 40).ok, false);
  assert.equal(g.api.operateDrawbridge(span[0].id, true).ok, true);
  assert.ok(span.every(s => !s.raised && s.motion?.to === 'raised'), 'the whole span starts a timed raise');
  assert.ok(until(g, () => span.every(s => s.raised && !s.motion), R.drawbridgeSeconds + .1));
  const copy = createGame({ stage: 'zombie' });
  assert.equal(copy.api.zombie.loadZombie(g.api.saveZombie()).ok, true);
  assert.ok(copy.state.zombie.structures.filter(s => s.type === 'drawbridge').every(s => s.raised === true));
  const bad = JSON.parse(g.api.saveZombie()); bad.state.zombie.structures.find(s => s.type === 'drawbridge').raised = 'up';
  assert.equal(createGame({ stage: 'zombie' }).api.zombie.loadZombie(JSON.stringify(bad)).ok, false);
});

test('drawbridge: lowered it joins the walls for both sides; raised it parts them; the ground beneath stays open either way', () => {
  const g = zombieGameAt(7), [s] = castle(g);
  const across = () => route(g.state, node(20, 14, 1), [node(27, 14, 1)]);
  const deckOnly = () => { const nav = graph(g.state); return nav.components[node(20, 14, 1)] === nav.components[node(27, 14, 1)]; };
  const under = () => route(g.state, node(24, 12), [node(24, 16)]);
  assert.ok(across()?.includes(node(24, 14, 1)) && deckOnly() && under());
  assert.equal(g.api.operateDrawbridge(s.id, true).ok, true);
  assert.ok(until(g, () => s.raised && !s.motion, R.drawbridgeSeconds + .1));
  assert.equal(deckOnly(), false, 'separate walkways');
  assert.ok(!across()?.some(n => SPAN.map(x => node(x, 14, 1)).includes(n)), 'no route over the gap');
  assert.ok(under(), 'the ground passage is unaffected');
  assert.equal(route(g.state, node(20, 14, 1), [node(27, 14, 1)], { hostile: true })?.includes(node(24, 14, 1)) ?? false, false);
  // A posted archer is ordered off a rising span in the live campaign.
  assert.equal(g.api.operateDrawbridge(s.id, false).ok, true);
  assert.ok(until(g, () => !s.raised && !s.motion, R.drawbridgeSeconds + .1));
  const a = g.z.archers[0];
  assert.equal(g.api.post(a.id, 24, 14, 1).ok, true);
  assert.equal(g.api.operateDrawbridge(s.id, true).ok, true);
  assert.ok(a.route?.length, 'the posted archer heads off the rising span');
  assert.ok(until(g, () => s.raised && !s.motion, R.drawbridgeSeconds + .1));
  assert.ok(!onSpan(a) && a.layer === 1, 'the posted archer reaches a supported end');
});

test('drawbridge: in battle it takes seconds; a rising span can be left but not entered; whoever stays on it falls', () => {
  const g = zombieGameAt(7), [s] = castle(g), a = g.z.archers[0], b = g.z.archers[1];
  g.z.archers = [a, b]; quietSiege(g); keepAlive(g);
  position(a, 24, 14, 1); position(b, 20, 14, 1); a.cooldown = b.cooldown = 1e9; // hold fire
  const stuck = zombie(g, 23, 14, { layer: 1, speed: 0, hp: 30, maxHp: 30 });
  assert.equal(g.api.operateDrawbridge(s.id, true).seconds, R.drawbridgeSeconds);
  assert.equal(s.motion.to, 'raised');
  assert.equal(g.api.operateDrawbridge(s.id, false).ok, false, 'it must finish moving first');
  assert.ok(a.route?.length, 'the archer on the span heads for an end');
  assert.ok(route(g.state, node(24, 14, 1), [node(27, 14, 1)]), 'off the span: allowed');
  assert.equal(route(g.state, node(22, 14, 1), [node(24, 14, 1)]), null, 'onto the span: refused');
  g.api.step(R.drawbridgeSeconds / 2); assert.equal(s.raised, false, 'still moving');
  assert.ok(until(g, () => s.raised, R.drawbridgeSeconds, 1 / 60));
  assert.ok(!onSpan(a) && a.layer === 1, 'the archer got off in time, not down');
  assert.equal(stuck.layer, 0, 'the zombie left on it fell'); assert.equal(stuck.hp, 30 - R.fallDamage);
  assert.equal(Math.floor(stuck.x), 23, 'straight down, not elsewhere');
  // Lowering: no deck until it is down.
  assert.equal(g.api.operateDrawbridge(s.id, false).ok, true);
  assert.equal(route(g.state, node(20, 14, 1), [node(27, 14, 1)])?.includes(node(24, 14, 1)) ?? false, false);
  assert.ok(until(g, () => !s.raised && !s.motion, R.drawbridgeSeconds + .1, 1 / 60));
  assert.ok(route(g.state, node(20, 14, 1), [node(27, 14, 1)]).includes(node(24, 14, 1)));
});

test('drawbridge: the horde field follows it — zombies cross while lowered and are turned back when raised', () => {
  const g = zombieGameAt(7), [s] = castle(g);
  // Only the east stairs lead down, so a zombie on the west wall must cross.
  g.z.structures = g.z.structures.filter(p => !(p.x === 13 && p.y === 14)); g.z.structureRevision++;
  quietSiege(g); keepAlive(g); g.z.archers = [];
  assert.ok(Number.isFinite(flow(g.state).dist[node(18, 14, 1)]), 'lowered: a way down');
  assert.equal(g.api.operateDrawbridge(s.id, true).ok, true); g.api.step(R.drawbridgeSeconds + .1);
  assert.equal(flow(g.state).dist[node(18, 14, 1)], Infinity, 'raised: none over the gap');
  const z = zombie(g, 18, 14, { layer: 1, hp: 1e6, maxHp: 1e6 });
  g.api.step(4);
  assert.ok(z.layer === 1 && z.x < 23, 'it never crosses the gap or teleports');
  assert.equal(g.api.operateDrawbridge(s.id, false).ok, true);
  assert.ok(until(g, () => z.layer === 0 || z.x > 26, 20), 'lowered again, it crosses');
});

test('drawbridge: a Keep Distance withdrawal planned over it replans by the ground when it is raised', () => {
  const g = zombieGameAt(7), [s] = castle(g), a = g.z.archers[0];
  // A second way down from the west wall, behind the archer's line of retreat.
  place(g, 'stairs', 20, 15);
  assert.equal(g.api.post(a.id, 15, 14, 1).ok, true);
  assert.equal(g.api.setFallback([a.id], 27, 14, 27, 14, 1).ok, true);
  g.z.archers = [a]; g.api.stance([a.id], 'distance'); quietSiege(g); keepAlive(g); a.hp = 1e6;
  zombie(g, 14, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  g.api.step(.3);
  assert.equal(a.withdrawKind, 'fallback'); assert.ok(a.route.includes(node(24, 14, 1)), 'planned over the drawbridge');
  assert.equal(g.api.operateDrawbridge(s.id, true).ok, true);
  let crossed = false;
  assert.ok(until(g, () => { crossed ||= onSpan(a); return nodeOf(a) === node(27, 14, 1); }, 40, 1 / 30), 'still reaches its fallback');
  assert.equal(crossed, false, 'never stepped onto the rising or raised span');
});

test('drawbridge: zombies on its deck wear it, the winch jams, the span falls; repairs restore it', () => {
  const g = zombieGameAt(7), [s] = castle(g), span = g.z.structures.filter(p => p.type === 'drawbridge');
  quietSiege(g); keepAlive(g); g.z.archers = [];
  const crowd = SPAN.map(x => zombie(g, x, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 }));
  const total = () => span.reduce((sum, p) => sum + p.hp, 0), full = total();
  g.api.step(5);
  assert.ok(Math.abs(full - total() - 5 * 3 * R.drawbridgeWear) < 1e-6, 'worn by each zombie on it');
  span.forEach(p => { p.hp = p.maxHp * .3; });
  assert.match(g.api.operateDrawbridge(s.id, true).reason, /jammed/);
  assert.ok(until(g, () => s.destroyed, 60), 'worn through');
  assert.ok(crowd.every(z => z.layer === 0), 'everyone on it fell');
  assert.match(g.api.operateDrawbridge(s.id, true).reason, /fallen/);
  // Preparation repair restores a jammed winch.
  const h = zombieGameAt(7), [t] = castle(h);
  h.z.structures.filter(p => p.type === 'drawbridge').forEach(p => { p.hp = p.maxHp * .2; });
  assert.equal(h.api.operateDrawbridge(t.id, true).ok, false);
  assert.equal(h.api.repair(24, 14).ok, true);
  assert.equal(h.api.operateDrawbridge(t.id, true).ok, true);
});

test('drawbridge: losing an anchor drops it like a flying bridge', () => {
  const g = zombieGameAt(7);
  place(g, 'stairs', 13, 14); line(g, 'wall', 14, 14, 21, 14); place(g, 'connector', 22, 14);
  line(g, 'wall', 26, 14, 28, 14); place(g, 'stairs', 29, 14);
  assert.equal(g.api.placeBridge(22, 14, 26, 14, 'drawbridge').ok, true);
  quietSiege(g); keepAlive(g); g.z.archers = [];
  const z = zombie(g, 24, 14, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  const connector = g.z.structures.find(p => p.type === 'connector');
  assert.equal(g.api.detonate(connector.id).ok, true); g.api.step(1.1);
  assert.ok(g.z.structures.filter(p => p.type === 'drawbridge').every(p => p.destroyed));
  assert.equal(z.layer, 0);
});
