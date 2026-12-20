import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG, SIM_DT } from '../src/config.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { createZombieState, serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { autoAssignWorkers, workerCounts } from '../src/sim/zombie/civilians.js';
import { doorNodes, route } from '../src/sim/zombie/graph.js';
import { clearRubbleTile, isRubble, setRubbleTile } from '../src/sim/zombie/terrain.js';
import { startWork, stepWork, aftermathWork, workInfo } from '../src/sim/zombie/work.js';
import { stepCombat } from '../src/sim/zombie/combat.js';
import { tickGates } from '../src/sim/zombie/gates.js';
import { zombieGame, place, line, quietSiege, zombie, tile, node, built } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const designation = (x, y, mode = 'tile', to = { x, y }) => ({ mode, from: { x, y }, to });

function fixture(count = 1) {
  const g = zombieGame();
  g.z.fog?.explored.fill(1);
  g.z.civilians = g.z.civilians.slice(0, count);
  while (g.z.civilians.length < count) g.z.civilians.push({ id: g.state.nextId++, job: 'idle', site: null, home: 'keep' });
  return g;
}

function site(g, x = 38, y = 35, reserve = 20, id = 1) {
  const s = { id, variant: 'scrapyard', x, y, w: 3, h: 3, slots: R.sites.slots, reserve, discovered: true, target: 0 };
  g.z.sites.push(s);
  for (let yy = y; yy < y + s.h; yy++) for (let xx = x; xx < x + s.w; xx++) setRubbleTile(g.state, xx, yy, true);
  return s;
}

function clearJob(g, x = 38, y = 35, count = 1) {
  setRubbleTile(g.state, x, y, true);
  g.api.designateClearance(designation(x, y));
  ok(g.api.setClearCrew(count));
  return g.z.civilians.find(c => c.job === 'clear');
}

function begin(g) {
  // Exercise productive work in preparation; the siege now suspends it.
  g.state.phase = 'prep';
  g.z.command ??= { log: [], feed: [] };
  startWork(g.state);
}

function advance(g, seconds, threats = []) {
  for (let i = 0; i < Math.ceil(seconds / SIM_DT); i++) stepWork(g.state, SIM_DT, { zombies: threats });
}

function until(g, predicate, seconds = 120, threats = []) {
  for (let i = 0; i < Math.ceil(seconds / SIM_DT) && !predicate(); i++) stepWork(g.state, SIM_DT, { zombies: threats });
  assert.ok(predicate(), 'work reaches the expected state within the time budget');
}

test('work: tile, wall-rule line and rectangle designations only select rubble and skip permanent site tiles', () => {
  const g = fixture(), s = site(g, 23, 20);
  for (const [x, y] of [[20, 20], [21, 20], [22, 20], [20, 21], [21, 21]]) setRubbleTile(g.state, x, y, true);
  assert.deepEqual(g.api.previewClearance(designation(20, 20)).tiles, [tile(20, 20)]);
  assert.deepEqual(g.api.previewClearance(designation(19, 20)).tiles, []);
  const straight = g.api.previewClearance(designation(19, 20, 'line', { x: 24, y: 20 }));
  assert.deepEqual(straight.tiles, [tile(20, 20), tile(21, 20), tile(22, 20)]);
  assert.equal(straight.skipped, 3, 'one clear tile and two site tiles are skipped');
  const diagonal = designation(20, 20, 'line', { x: 22, y: 22 });
  const wallTiles = g.api.previewLine('wall', 20, 20, 22, 22).tiles;
  assert.deepEqual(g.api.previewClearance(diagonal).tiles, wallTiles.filter(p => isRubble(g.state, p.x, p.y)).map(p => tile(p.x, p.y)));
  const rect = designation(24, 21, 'rect', { x: 20, y: 20 });
  assert.deepEqual(new Set(g.api.previewClearance(rect).tiles), new Set([tile(20, 20), tile(21, 20), tile(22, 20), tile(20, 21), tile(21, 21)]));
  const salvage = g.state.salvage;
  g.api.designateClearance(rect);
  assert.equal(g.state.salvage, salvage, 'designation is free');
  assert.equal(Object.hasOwn(g.z.clearance, tile(s.x, s.y)), false);
  g.z.clearance[tile(20, 20)] = .6;
  g.api.cancelClearance(designation(20, 20));
  assert.equal(Object.hasOwn(g.z.clearance, tile(20, 20)), false);
  g.api.designateClearance(designation(20, 20));
  assert.equal(g.z.clearance[tile(20, 20)], 0, 'cancelled progress is discarded');
});

test('work: designation and crew controls are preparation-only and outside construction undo', () => {
  const g = fixture(3), s = site(g);
  place(g, 'wall', 20, 20);
  clearJob(g, 40, 30);
  ok(g.api.undo());
  assert.equal(Object.hasOwn(g.z.clearance, tile(40, 30)), true);
  assert.equal(g.z.clearCrew, 1);
  assert.equal(g.api.setClearCrew(-1).ok, false);
  assert.equal(g.api.setClearCrew(4).ok, false);
  assert.equal(g.api.setSiteTarget(s.id, R.sites.slots + 1).ok, false);
  begin(g);
  g.state.phase = 'siege';
  const before = structuredClone(g.z.clearance);
  assert.equal(g.api.designateClearance(designation(41, 30)).ok, false);
  assert.equal(g.api.cancelClearance(designation(40, 30)).ok, false);
  assert.equal(g.api.setClearCrew(0).ok, false);
  assert.equal(g.api.setSiteTarget(s.id, 1).ok, false);
  assert.deepEqual(g.z.clearance, before);
});

test('work: farms retain priority, clearance precedes discovered sites and valid jobs retain people', () => {
  const g = fixture(6), farm = place(g, 'farm', 38, 35), s = site(g, 44, 35);
  clearJob(g, 38, 30, 2);
  ok(g.api.setSiteTarget(s.id, 4));
  const farmers = g.z.civilians.filter(c => c.job === 'farm').map(c => c.id);
  const clearers = g.z.civilians.filter(c => c.job === 'clear').map(c => c.id);
  const counts = workerCounts(g.state);
  assert.deepEqual(counts.farms, [{ site: farm.building, count: 2 }]);
  assert.equal(counts.clear, 2);
  assert.equal(g.z.civilians.filter(c => c.job === 'salvage' && c.site === s.id).length, 2);
  assert.deepEqual(counts.sites, [{ site: s.id, count: 2 }]);
  autoAssignWorkers(g.state);
  assert.deepEqual(g.z.civilians.filter(c => c.job === 'farm').map(c => c.id), farmers);
  assert.deepEqual(g.z.civilians.filter(c => c.job === 'clear').map(c => c.id), clearers);
  ok(g.api.assignWorkers('farm', 1, farm.building));
  assert.equal(g.z.civilians.filter(c => c.job === 'salvage').length, 3);
  s.discovered = false;
  autoAssignWorkers(g.state);
  assert.equal(g.z.civilians.some(c => c.job === 'salvage'), false);
  ok(g.api.discoverSite(s.id));
  assert.equal(s.discovered, true);
});

test('work: preparation never advances physical labour or salvage', () => {
  const g = fixture(), c = clearJob(g), before = g.state.salvage;
  assert.equal(c.job, 'clear');
  advance(g, 60);
  assert.equal(g.z.clearance[tile(38, 35)], 0);
  assert.equal(g.state.salvage, before);
  assert.equal(isRubble(g.state, 38, 35), true);
});

test('work: clearance physically walks, works only adjacent, restores buildable ground and pays each tile once', () => {
  const g = fixture(), c = clearJob(g), before = g.state.salvage;
  begin(g);
  const home = { x: c.x, y: c.y };
  assert.equal(tile(Math.floor(c.x), Math.floor(c.y)), doorNodes().ground);
  advance(g, .5);
  assert.ok(Math.hypot(c.x - home.x, c.y - home.y) > 0);
  assert.equal(g.z.clearance[tile(38, 35)], 0, 'walking consumes time without clearing remotely');
  until(g, () => g.z.clearance[tile(38, 35)] > 0);
  assert.ok(Math.hypot(c.x - 38.5, c.y - 35.5) <= 1.5, 'worker is on or next to the tile');
  until(g, () => !isRubble(g.state, 38, 35));
  assert.equal(Object.hasOwn(g.z.clearance, tile(38, 35)), false);
  assert.equal(c.work.load, R.rubbleSalvage);
  assert.equal(g.state.salvage, before, 'salvage waits for physical delivery');
  until(g, () => g.state.salvage > before);
  assert.equal(g.state.salvage - before, R.rubbleSalvage);
  advance(g, 30);
  assert.equal(g.state.salvage - before, R.rubbleSalvage);
  g.state.phase = 'prep';
  assert.deepEqual(g.api.designateClearance(designation(38, 35)).tiles, []);
  assert.equal(g.api.preview('wall', 38, 35).ok, true);
  place(g, 'wall', 38, 35);
});

test('work: undesignated rubble is untouched and concurrent clearers reserve distinct targets', () => {
  const g = fixture(2);
  clearJob(g, 38, 35, 2);
  setRubbleTile(g.state, 38, 36, true);
  g.api.designateClearance(designation(38, 36));
  setRubbleTile(g.state, 38, 37, true);
  begin(g); advance(g, SIM_DT);
  const targets = workInfo(g.state).workers.filter(c => c.job === 'clear').map(c => c.target);
  assert.equal(new Set(targets).size, 2);
  advance(g, 60);
  assert.equal(isRubble(g.state, 38, 35), false);
  assert.equal(isRubble(g.state, 38, 36), false);
  assert.equal(isRubble(g.state, 38, 37), true);
});

test('work: salvage gathering fills a load, carries it home, delivers immediately and exhausts the site', () => {
  const g = fixture(), s = site(g, 38, 35, R.work.load), before = g.state.salvage;
  ok(g.api.setSiteTarget(s.id, 1));
  const c = g.z.civilians[0];
  begin(g);
  advance(g, .5);
  assert.equal(s.reserve, R.work.load, 'no gathering from home');
  until(g, () => c.work.load === R.work.load);
  assert.equal(s.reserve, 0);
  assert.equal(g.state.salvage, before);
  advance(g, SIM_DT);
  assert.equal(c.work.state, 'carrying');
  until(g, () => g.state.salvage > before);
  assert.equal(g.state.salvage - before, R.work.load);
  assert.equal(c.work.load, 0);
  advance(g, SIM_DT);
  assert.equal(c.job, 'idle');
  advance(g, 30);
  assert.equal(g.state.salvage - before, R.work.load);
  assert.equal(clearRubbleTile(g.state, s.x, s.y), false, 'an exhausted site is still permanent rubble');
});

test('work: ground danger causes retreat with the load retained, then a continuous safe delay permits resume', () => {
  const g = fixture(), s = site(g), before = g.state.salvage;
  ok(g.api.setSiteTarget(s.id, 1));
  const c = g.z.civilians[0]; begin(g);
  until(g, () => c.work.load >= 1);
  const load = c.work.load, threat = { hp: 20, layer: 0, x: c.x + 2, y: c.y };
  stepWork(g.state, SIM_DT, { zombies: [threat] });
  assert.equal(c.work.state, 'retreating');
  assert.equal(c.work.load, load);
  until(g, () => c.work.state === 'sheltered', 30, [threat]);
  assert.equal(g.state.salvage, before, 'retreat keeps the cargo');
  advance(g, R.work.resumeSeconds - .2);
  assert.equal(c.work.state, 'sheltered');
  advance(g, .3);
  assert.notEqual(c.work.state, 'sheltered');
  until(g, () => g.state.salvage > before);
  assert.ok(s.reserve < 20);
});

test('work: unsafe jobs stop departure even when the worker at home is outside threat radius', () => {
  const g = fixture(), c = clearJob(g, 44, 35), target = tile(44, 35);
  begin(g);
  const threat = { hp: 20, layer: 0, x: 44.5, y: 35.5 };
  advance(g, 10, [threat]);
  assert.equal(g.z.clearance[target], 0);
  assert.equal(c.work.state, 'sheltered');
  advance(g, R.work.resumeSeconds + 1);
  assert.notEqual(c.work.state, 'sheltered');
});

test('work: civilians cross rubble on walkway stairs and decks and ignore a ground zombie beneath the deck', () => {
  const g = fixture();
  line(g, 'walkway', 32, 34, 44, 34);
  ok(g.api.place('stairs', 32, 34, { dir: 'w' }));
  ok(g.api.place('stairs', 44, 34, { dir: 'e' }));
  // Enclose every ground work spot. The west wall joins the walkway deck,
  // and its inner stair is the only way down to this site's ground tiles.
  // Without this enclosure a cheaper ground route can bypass the rubble.
  for (let y = 31; y <= 37; y++) for (let x = 43; x <= 49; x++) {
    if (x === 43 || x === 49 || y === 31 || y === 37) place(g, 'wall', x, y);
  }
  for (let y = 33; y <= 37; y++) for (let x = 32; x <= 49; x++) setRubbleTile(g.state, x, y, true);
  const s = site(g, 45, 33, 100);
  ok(g.api.setSiteTarget(s.id, 1));
  const c = g.z.civilians[0]; begin(g);
  until(g, () => c.layer === 1, 30);
  const threat = { hp: 20, layer: 0, x: c.x, y: c.y };
  const x = c.x, y = c.y;
  stepWork(g.state, SIM_DT, { zombies: [threat] });
  assert.notEqual(c.work.state, 'retreating');
  assert.notEqual(c.work.state, 'sheltered');
  assert.notEqual(c.alive, false);
  assert.ok(Math.hypot(c.x - x, c.y - y) > 0);
  until(g, () => c.work.load > 0, 60);
  assert.ok(isRubble(g.state, 36, 34), 'deck travel preserves rubble underneath');
  assert.ok(route(g.state, node(31, 34), node(40, 34, 1)));
});

test('work: an unreachable site leaves its worker home and emits one blocked warning', () => {
  const g = fixture(), s = site(g, 44, 35);
  for (let y = 33; y <= 39; y++) for (let x = 42; x <= 48; x++) if (x === 42 || x === 48 || y === 33 || y === 39) place(g, 'wall', x, y);
  ok(g.api.setSiteTarget(s.id, 1));
  begin(g); advance(g, 20);
  assert.equal(g.z.civilians[0].work.state, 'sheltered');
  assert.equal(s.reserve, 20);
  assert.equal(g.z.command.feed.length, 1);
  assert.match(g.z.command.feed[0].text, /reach|blocked/i);
  advance(g, 20);
  assert.equal(g.z.command.feed.length, 1);
});

test('work: contact deaths lose cargo without delivering salvage', () => {
  const g = fixture(), s = site(g), before = g.state.salvage;
  ok(g.api.setSiteTarget(s.id, 1));
  const c = g.z.civilians[0]; begin(g);
  until(g, () => c.work.load > 0);
  for (let i = 0; i < Math.ceil(R.civilians.contactSeconds / SIM_DT) + 1 && c.alive !== false; i++) {
    stepWork(g.state, SIM_DT, { zombies: [{ hp: 20, layer: c.layer, x: c.x, y: c.y }] });
  }
  assert.equal(c.alive, false);
  assert.equal(c.work.load, 0);
  advance(g, 60);
  assert.equal(g.state.salvage, before);
});

test('work: aftermath shares real walking and work time, so distant jobs produce less', () => {
  const production = x => {
    const g = fixture(2), s = site(g, x, 35, 1000);
    clearJob(g, x, 31, 1);
    ok(g.api.setSiteTarget(s.id, 1));
    g.state.phase = 'victory';
    const before = g.state.salvage;
    aftermathWork(g.state);
    const delivered = g.state.salvage - before;
    const cleared = !isRubble(g.state, x, 31);
    aftermathWork(g.state);
    assert.equal(g.state.salvage - before, delivered, 'shift guard prevents a second run');
    return { delivered, cleared };
  };
  const near = production(35), far = production(53);
  assert.ok(near.delivered > far.delivered, `${near.delivered} near versus ${far.delivered} far`);
  assert.equal(near.cleared, true);
  assert.ok(far.delivered >= 0);
});

test('work: Continue runs aftermath once before harvest and saving/reloading cannot repeat it', () => {
  const g = fixture(2), s = site(g, 35, 35, 1000);
  clearJob(g, 35, 31);
  ok(g.api.setSiteTarget(s.id, 1));
  const before = g.state.salvage;
  quietSiege(g); g.api.step(SIM_DT);
  assert.equal(g.state.phase, 'victory');
  const result = g.api.results();
  for (const key of ['salvageDelivered', 'rubbleCleared', 'aftermathSalvage', 'aftermathCleared']) assert.equal(typeof result[key], 'number', key);
  ok(g.api.continue());
  assert.ok(g.state.salvage > before + R.victorySalvage);
  assert.equal(isRubble(g.state, 35, 31), false);
  const saved = g.api.saveZombie(), copy = fixture();
  ok(copy.api.loadZombie(saved));
  const salvage = copy.state.salvage, reserve = copy.z.sites[0].reserve;
  assert.equal(copy.api.continue().ok, false);
  aftermathWork(copy.state);
  assert.equal(copy.state.salvage, salvage);
  assert.equal(copy.z.sites[0].reserve, reserve);
});

test('work: defeat retry restores rubble, progress and site reserves after evacuation', () => {
  const g = fixture(2), s = site(g, 35, 35, 100);
  clearJob(g, 35, 31);
  g.z.clearance[tile(35, 31)] = .4;
  ok(g.api.setSiteTarget(s.id, 1));
  const before = { salvage: g.state.salvage, clearance: structuredClone(g.z.clearance), sites: structuredClone(g.z.sites) };
  ok(g.api.startSiege());
  advance(g, 45);
  assert.equal(g.state.salvage, before.salvage, 'siege evacuation does not produce salvage');
  assert.deepEqual(g.z.clearance, before.clearance);
  assert.deepEqual(g.z.sites, before.sites);
  g.z.keep.hp = 0; g.api.step(SIM_DT);
  assert.equal(g.state.phase, 'defeat');
  ok(g.api.retry());
  assert.equal(g.state.salvage, before.salvage);
  assert.deepEqual(g.z.clearance, before.clearance);
  assert.deepEqual(g.z.sites, before.sites);
  assert.ok(g.z.civilians.every(c => !Object.hasOwn(c, 'work')));
});

test('work: saves round-trip designations, progress, crews, complete site fields and job identities without runtime', () => {
  const g = fixture(3), s = site(g, 44, 35, 453);
  clearJob(g, 38, 35, 2);
  g.z.clearance[tile(38, 35)] = .375;
  ok(g.api.setSiteTarget(s.id, 1));
  const jobs = g.z.civilians.map(({ id, job, site, home }) => ({ id, job, site, home }));
  const text = serializeZombie(g.state), loaded = deserializeZombie(text);
  assert.deepEqual(loaded.zombie.clearance, g.z.clearance);
  assert.equal(loaded.zombie.clearCrew, 2);
  assert.deepEqual(loaded.zombie.sites, g.z.sites);
  assert.deepEqual(loaded.zombie.civilians, jobs);
  assert.equal(serializeZombie(loaded), text);
  begin(g); advance(g, 4); g.state.phase = 'prep';
  const runtimeSave = JSON.parse(serializeZombie(g.state));
  for (const c of runtimeSave.state.zombie.civilians) {
    for (const key of ['x', 'y', 'layer', 'node', 'work', 'evacuation', 'contactSeconds']) assert.equal(Object.hasOwn(c, key), false, key);
  }
});

test('work: seeded sites are deterministic, spread in the prescribed annuli and never overlap features or structures', () => {
  const a = createZombieState(74, { settlementSeed: 904 }), b = createZombieState(74, { settlementSeed: 904 });
  assert.deepEqual(a.zombie.sites, b.zombie.sites);
  assert.deepEqual(createZombieState(74).zombie.sites, []);
  assert.equal(a.zombie.sites.length, R.sites.count);
  const k = a.zombie.keep, cx = k.x + k.w / 2, cy = k.y + k.h / 2, occupied = new Set();
  for (const [i, s] of a.zombie.sites.entries()) {
    const dx = Math.max(s.x + .5 - cx, 0, cx - (s.x + s.w - .5));
    const dy = Math.max(s.y + .5 - cy, 0, cy - (s.y + s.h - .5));
    const d = Math.hypot(dx, dy);
    assert.ok(d >= (i ? R.sites.farMin : R.sites.nearMin) && d <= (i ? R.sites.farMax : R.sites.nearMax));
    assert.equal(s.reserve, i ? R.sites.farReserve : R.sites.nearReserve);
    assert.equal(s.discovered, i === 0); assert.equal(s.target, i ? 0 : 2);
    assert.equal(s.slots, R.sites.slots);
    for (let y = s.y; y < s.y + 3; y++) for (let x = s.x; x < s.x + 3; x++) {
      assert.equal(occupied.has(tile(x, y)), false); occupied.add(tile(x, y));
      assert.equal(ZOMBIE_MAP.map[y][x], '.');
      assert.equal(built(a.zombie.structures).some(p => p.x === x && p.y === y), false);
      assert.equal(isRubble(a, x, y), true);
    }
  }
});

test('work: legacy saves gain default crews, empty designations and deterministic seeded sites', () => {
  const state = createZombieState(123, { settlementSeed: 42 }), saved = JSON.parse(serializeZombie(state));
  saved.version = 7;
  for (const key of ['clearance', 'clearCrew', 'sites', 'rubble', 'rubbleRevision']) delete saved.state.zombie[key];
  const loaded = deserializeZombie(JSON.stringify(saved));
  assert.deepEqual(loaded.zombie.clearance, {});
  assert.equal(loaded.zombie.clearCrew, R.work.clearCrew);
  assert.equal(loaded.zombie.sites.length, R.sites.count);
  assert.deepEqual(deserializeZombie(JSON.stringify(saved)).zombie.sites, loaded.zombie.sites);
});

test('work: debug reveal and instant clearance obey permanent sites and pay only completed designated tiles', () => {
  const g = fixture(), s = site(g);
  clearJob(g, 40, 30);
  setRubbleTile(g.state, 41, 30, true);
  assert.equal(g.api.instantClearDesignated().ok, false);
  ok(g.api.debugEnter()); ok(g.api.debugSet('unlimitedSalvage', false));
  const before = g.state.salvage;
  g.z.sites[0].discovered = false;
  ok(g.api.revealSites()); assert.equal(g.z.sites[0].discovered, true);
  ok(g.api.instantClearDesignated());
  assert.equal(g.state.salvage - before, R.rubbleSalvage);
  assert.equal(isRubble(g.state, 40, 30), false);
  assert.equal(isRubble(g.state, 41, 30), true);
  assert.equal(isRubble(g.state, s.x, s.y), true);
  ok(g.api.instantClearDesignated());
  assert.equal(g.state.salvage - before, R.rubbleSalvage);
  const info = g.api.workInfo();
  assert.ok(Array.isArray(info.workers));
  for (const c of info.workers) for (const key of ['id', 'job', 'target', 'state', 'load']) assert.ok(Object.hasOwn(c, key), key);
});

test('work: zombie kills still grant zero salvage', () => {
  const g = fixture(0); quietSiege(g);
  const enemy = zombie(g, 35, 33, { hp: 1, maxHp: 1, speed: 0 });
  const before = g.state.salvage;
  for (let i = 0; i < 120 && enemy.hp > 0; i++) stepCombat(g.state, SIM_DT);
  assert.ok(enemy.hp <= 0);
  assert.equal(g.state.salvage, before);
});

test('work: the aftermath shift with twelve workers and one hundred designations stays below 100 ms', t => {
  const prepared = () => {
    const g = fixture(12);
    for (let y = 35; y < 45; y++) for (let x = 33; x < 43; x++) setRubbleTile(g.state, x, y, true);
    g.api.designateClearance(designation(33, 35, 'rect', { x: 42, y: 44 }));
    ok(g.api.setClearCrew(12));
    g.state.phase = 'victory';
    return g;
  };
  aftermathWork(prepared().state);
  // Best of three: the suite runs four files at once, so one sample measures load.
  let g, elapsed = Infinity;
  for (let run = 0; run < 3; run++) {
    const candidate = prepared(), start = performance.now();
    aftermathWork(candidate.state);
    const time = performance.now() - start;
    if (time < elapsed) { elapsed = time; g = candidate; }
  }
  t.diagnostic(`${CONFIG.zombie.work.aftermathSeconds} second shift: ${elapsed.toFixed(1)} ms, ${g.z.workTotals.rubbleCleared} tiles cleared`);
  assert.ok(elapsed < 100, `aftermath took ${elapsed.toFixed(1)} ms`);
  assert.ok(Object.keys(g.z.clearance).length < 100, 'profile performs real clearance');
});

test('work: automatic gates open physically for workers and locked work resumes after navigation changes', () => {
  const g = fixture(), s = site(g, 44, 35);
  for (let y=33;y<=39;y++) for (let x=42;x<=48;x++) if(x===42||x===48||y===33||y===39) place(g,'wall',x,y);
  const gate=place(g,'gate',42,36);
  ok(g.api.setGateMode(gate.id,'locked'));
  ok(g.api.setSiteTarget(s.id,1)); begin(g); advance(g,10);
  const c=g.z.civilians[0];
  assert.equal(c.work.state,'sheltered'); assert.equal(s.reserve,20);
  ok(g.api.setGateMode(gate.id,'auto'));
  let requested=false, opened=false;
  for(let i=0;i<60/SIM_DT&&c.work.load===0;i++) {
    tickGates(g.state,SIM_DT); stepWork(g.state,SIM_DT);
    if(gate.motion?.to==='open') {
      requested=true;
      assert.notEqual(c.node,tile(gate.x,gate.y),'worker waits outside the shut passage');
    }
    opened ||= gate.open;
  }
  assert.ok(requested); assert.ok(opened); assert.ok(c.work.load>0);
});

test('work: delivery chooses the nearest provided drop-off away from the original keep', () => {
  const g=fixture(), s=site(g,48,35,10),before=g.state.salvage;
  g.z.dropOffPoints=[tile(47,35),doorNodes().ground];
  ok(g.api.setSiteTarget(s.id,1)); begin(g);
  until(g,()=>g.state.salvage>before);
  assert.equal(g.z.civilians[0].node,tile(47,35));
  assert.equal(g.state.salvage-before,10);
});
