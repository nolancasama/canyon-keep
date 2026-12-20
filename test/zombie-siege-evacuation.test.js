import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SIM_DT } from '../src/config.js';
import { doorNodes } from '../src/sim/zombie/graph.js';
import { tickGates } from '../src/sim/zombie/gates.js';
import { setRubbleTile } from '../src/sim/zombie/terrain.js';
import { startPrepWork, startSiegeEvacuation, stepWork, aftermathWork } from '../src/sim/zombie/work.js';
import { zombieGame, place, tile, quietSiege } from './zombie-helpers.js';

const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const position = (c, x, y) => Object.assign(c, { x: x + .5, y: y + .5, layer: 0, node: tile(x, y), sheltered: false });
const tick = (g, seconds, zombies = []) => {
  for (let i = 0; i < Math.ceil(seconds / SIM_DT); i++) {
    tickGates(g.state, SIM_DT);
    stepWork(g.state, SIM_DT, { zombies });
  }
};
const waitFor = (g, condition, seconds = 60) => {
  for (let i = 0; i < Math.ceil(seconds / SIM_DT) && !condition(); i++) tick(g, SIM_DT);
  assert.ok(condition(), 'expected civilian state reached');
};
function isolated() {
  const g = zombieGame();
  g.z.civilians = g.z.civilians.slice(0, 1);
  startPrepWork(g.state);
  return g;
}
function enclosed(g) {
  for (let y = 33; y <= 39; y++) for (let x = 42; x <= 48; x++) {
    if ((x === 42 || x === 48 || y === 33 || y === 39) && !(x === 42 && y === 36)) place(g, 'wall', x, y);
  }
  return place(g, 'gate', 42, 36);
}

for (const start of ['countdown', 'finishPreparation']) test(`siege evacuation: all occupations and manual orders use ${start}`, () => {
  const g = zombieGame(), farm = place(g, 'farm', 38, 35);
  g.z.fog?.explored.fill(1);
  setRubbleTile(g.state, 40, 30, true);
  ok(g.api.designateClearance({ mode: 'tile', from: { x: 40, y: 30 } }));
  ok(g.api.setClearCrew(1));
  const site = { id: 900, variant: 'scrapyard', x: 44, y: 35, w: 3, h: 3, slots: CONFIG.zombie.sites.slots, reserve: 20, discovered: true, target: 0 };
  g.z.sites.push(site);
  ok(g.api.setSiteTarget(site.id, 1));
  const manual = g.z.civilians.find(c => c.job === 'idle');
  ok(g.api.orderCivilian(manual.id, { kind: 'move', x: 36, y: 34 }));
  assert.ok(g.z.civilians.some(c => c.job === 'farm' && c.site === farm.building));
  assert.ok(g.z.civilians.some(c => c.job === 'clear'));
  assert.ok(g.z.civilians.some(c => c.job === 'salvage'));
  assert.ok(g.z.civilians.some(c => c.job === 'idle' && !c.order));
  startPrepWork(g.state);
  for (const c of g.z.civilians) position(c, 36, 34);
  const assignments = g.z.civilians.map(({ id, job, site, order }) => ({ id, job, site, order: structuredClone(order) }));
  g.z.prepRemaining = 0;
  ok(start === 'countdown' ? g.api.prepTick(SIM_DT) : g.api.finishPreparation());
  assert.equal(g.state.phase, 'siege');
  for (const saved of assignments) {
    const c = g.z.civilians.find(person => person.id === saved.id);
    assert.deepEqual({ id: c.id, job: c.job, site: c.site, order: c.order }, saved);
    assert.ok(['evacuating', 'sheltered', 'blocked'].includes(g.api.civilianInfo(c.id).status));
  }
  assert.match(g.api.orderCivilian(manual.id, { kind: 'auto' }).reason, /shelter/i);
  assert.deepEqual(manual.order, assignments.find(c => c.id === manual.id).order);
});

test('siege evacuation: a locked route holds position until a revision and an automatic gate opens', () => {
  const g = isolated(), gate = enclosed(g), c = g.z.civilians[0];
  ok(g.api.setGateMode(gate.id, 'locked'));
  position(c, 43, 36);
  g.state.phase = 'siege'; startSiegeEvacuation(g.state);
  assert.equal(g.api.civilianInfo(c.id).status, 'blocked');
  const before = { x: c.x, y: c.y, revision: c.work.revision, path: c.work.path };
  tick(g, 3);
  assert.deepEqual({ x: c.x, y: c.y, revision: c.work.revision, path: c.work.path }, before);
  ok(g.api.setGateMode(gate.id, 'auto'));
  let opened = false;
  for (let i = 0; i < 60 / SIM_DT && !c.sheltered; i++) { tick(g, SIM_DT); opened ||= gate.open; }
  assert.ok(opened, 'automatic gate opened for the evacuee');
  assert.equal(c.sheltered, true);
  assert.equal(c.node, doorNodes().ground);
});

test('siege evacuation: exposed civilians can die and lose their carried load', () => {
  const g = isolated(), c = g.z.civilians[0], before = g.state.salvage;
  position(c, 38, 35); c.work.load = 7;
  g.state.phase = 'siege'; startSiegeEvacuation(g.state);
  const threat = { hp: 1, layer: 0, x: c.x, y: c.y };
  for (let i = 0; i < Math.ceil(CONFIG.zombie.civilians.contactSeconds / SIM_DT) + 1 && c.alive !== false; i++) {
    threat.x = c.x; threat.y = c.y; tick(g, SIM_DT, [threat]);
  }
  assert.equal(c.alive, false);
  assert.equal(c.work.load, 0);
  g.state.phase = 'victory'; aftermathWork(g.state);
  assert.equal(g.state.salvage, before);
  assert.equal(c.alive, false);
});

test('siege evacuation: work, cargo and clearance progress are held until aftermath', () => {
  const g = isolated(), c = g.z.civilians[0], rubble = tile(38, 35), before = g.state.salvage;
  setRubbleTile(g.state, 38, 35, true);
  g.z.clearance[rubble] = .4;
  c.job = 'clear'; c.site = null; c.order = { kind: 'clear', tile: rubble };
  position(c, 36, 35); c.work.load = 7;
  g.state.phase = 'siege'; startSiegeEvacuation(g.state);
  tick(g, 20);
  assert.equal(g.z.clearance[rubble], .4);
  assert.equal(c.work.load, 7);
  assert.equal(g.state.salvage, before);
  assert.equal(c.sheltered, true);
  const shelter = { x: c.x, y: c.y };
  tick(g, 20, [{ hp: 0, layer: 0, x: c.x, y: c.y }]);
  assert.equal(c.sheltered, true);
  assert.deepEqual({ x: c.x, y: c.y }, shelter);
  assert.deepEqual(c.order, { kind: 'clear', tile: rubble });
  g.state.phase = 'victory'; aftermathWork(g.state);
  assert.equal(g.state.salvage - before + c.work.load, 7 + (g.z.workTotals.rubbleCleared * CONFIG.zombie.rubbleSalvage));
  assert.ok(g.z.clearance[rubble] > .4 || !Object.hasOwn(g.z.clearance, rubble));
});

test('siege evacuation: aftermath begins at the current position and walks carried salvage home', () => {
  const g = isolated(), c = g.z.civilians[0], before = g.state.salvage;
  position(c, 55, 35); c.work.load = 7;
  g.state.phase = 'siege'; startSiegeEvacuation(g.state);
  tick(g, SIM_DT);
  const from = { x: c.x, y: c.y };
  g.state.phase = 'victory'; stepWork(g.state, 0, { zombies: [] });
  assert.deepEqual({ x: c.x, y: c.y }, from);
  assert.equal(c.work.load, 7);
  assert.equal(g.state.salvage, before);
  aftermathWork(g.state);
  assert.equal(g.state.salvage - before + c.work.load, 7);
});

test('siege evacuation: salvage assignment and site reserve remain intact until aftermath', () => {
  const g = isolated(), c = g.z.civilians[0];
  const site = { id: 900, variant: 'scrapyard', x: 38, y: 35, w: 3, h: 3, slots: CONFIG.zombie.sites.slots, reserve: 100, discovered: true, target: 1 };
  g.z.sites.push(site);
  c.job = 'salvage'; c.site = site.id; c.order = { kind: 'salvage', site: site.id };
  position(c, 37, 35);
  const before = g.state.salvage;
  g.state.phase = 'siege'; startSiegeEvacuation(g.state);
  tick(g, 30);
  assert.equal(site.reserve, 100);
  assert.equal(g.state.salvage, before);
  assert.equal(c.sheltered, true);
  assert.deepEqual(c.order, { kind: 'salvage', site: site.id });
  g.state.phase = 'victory'; aftermathWork(g.state);
  assert.equal(c.job, 'salvage');
  assert.equal(c.site, site.id);
  assert.deepEqual(c.order, { kind: 'salvage', site: site.id });
  assert.ok(site.reserve < 100, 'the preserved assignment resumes work');
});

test('siege evacuation: legacy civilian runtime without work is migrated on stepping', () => {
  const g = isolated(), c = g.z.civilians[0];
  position(c, 36, 35); delete c.work;
  c.carry = 3;
  c.evacuation = { path: null, index: 1, home: 'keep', blocked: true };
  g.state.phase = 'siege';
  stepWork(g.state, SIM_DT, { zombies: [] });
  assert.equal(c.work.load, 3);
  assert.equal(Object.hasOwn(c, 'evacuation'), false);
  assert.ok(['blocked', 'evacuating', 'sheltered'].includes(g.api.civilianInfo(c.id).status));
});

test('siege evacuation: invalid jobs and orders fall back after victory', () => {
  const g = zombieGame(), farm = place(g, 'farm', 38, 35);
  g.z.civilians = g.z.civilians.slice(0, 4);
  startPrepWork(g.state);
  const [farmer, salvager, clearer, manual] = g.z.civilians;
  const site = { id: 900, variant: 'scrapyard', x: 44, y: 35, w: 3, h: 3, slots: CONFIG.zombie.sites.slots, reserve: 0, discovered: true, target: 1 };
  g.z.sites.push(site);
  Object.assign(farmer, { job: 'farm', site: farm.building });
  Object.assign(salvager, { job: 'salvage', site: site.id, order: { kind: 'salvage', site: site.id } });
  Object.assign(clearer, { job: 'clear', site: null, order: { kind: 'clear', tile: tile(40, 30) } });
  Object.assign(manual, { job: 'idle', site: null, order: { kind: 'move', node: tile(36, 34) } });
  for (const piece of g.z.structures.filter(s => s.building === farm.building)) piece.hp = 0;
  g.state.phase = 'siege'; startSiegeEvacuation(g.state);
  g.state.phase = 'victory'; stepWork(g.state, 0, { zombies: [] });
  for (const c of [farmer, salvager, clearer]) {
    assert.equal(c.job, 'idle'); assert.equal(c.site, null); assert.equal(c.order, undefined);
  }
  assert.deepEqual(manual.order, { kind: 'move', node: tile(36, 34) });
});

test('siege evacuation: an undeliverable load and position survive Continue', () => {
  const g = isolated(), c = g.z.civilians[0];
  position(c, 38, 35); c.work.load = 7; g.z.dropOffPoints = [];
  quietSiege(g); g.api.step(SIM_DT);
  assert.equal(g.state.phase, 'victory');
  const before = g.state.salvage;
  ok(g.api.continue());
  assert.equal(g.state.salvage, before + CONFIG.zombie.victorySalvage);
  assert.equal(c.work.load, 7);
  const positionAfterShift = { x: c.x, y: c.y };
  startPrepWork(g.state);
  assert.deepEqual({ x: c.x, y: c.y }, positionAfterShift);
  assert.equal(c.work.load, 7);
});
