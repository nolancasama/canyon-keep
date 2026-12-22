import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { assignWorkers, assignHomes, workerCounts, commuteRoutes, evacuationForecast,
  startEvacuation, stepCivilians, resetCivilians, civilianRecords, validateCivilians } from '../src/sim/zombie/civilians.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { doorNodes } from '../src/sim/zombie/graph.js';
import { startSiegeEvacuation, stepWork } from '../src/sim/zombie/work.js';
import { zombieGame, place, quietSiege } from './zombie-helpers.js';

const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
function enclosedFarm(g) {
  const farm = place(g, 'farm', 44, 35);
  for(let y=34;y<=39;y++) for(let x=43;x<=48;x++) if(x===43||x===48||y===34||y===39) place(g,'wall',x,y);
  ok(assignWorkers(g.state, 'farm', 2, farm.building));
  return farm;
}

test('civilians: exact assignments choose deterministic people and keep one job per person', () => {
  const g = zombieGame(), farm = place(g, 'farm', 38, 35), ids = g.z.civilians.map(c => c.id).sort((a,b) => a-b);
  const result = ok(assignWorkers(g.state, 'farm', 2, farm.building));
  assert.deepEqual(result.ids, ids.slice(0,2));
  assert.deepEqual(ok(assignWorkers(g.state, 'farm', 2, farm.building)).ids, result.ids);
  assert.equal(assignWorkers(g.state, 'farm', 3, farm.building).ok, false);
  assert.equal(assignWorkers(g.state, 'farm', 1, -1).ok, false);
  ok(assignWorkers(g.state, 'farm', 1, farm.building));
  assert.equal(g.z.civilians.find(c => c.id === ids[1]).job, 'idle');
  assert.equal(assignWorkers(g.state, 'construction', 5).ok, false);
  const counts = workerCounts(g.state);
  assert.equal(counts.total, 6);
  assert.deepEqual(counts.farms, [{site:farm.building,count:1}]);
  assert.equal(counts.idle, 5);
  assert.equal(new Set(g.z.civilians.map(c => c.id)).size, 6);
});

test('civilians: automatic homes use nearest supported house capacity and cached ground commutes', () => {
  const g = zombieGame(), near = place(g, 'house', 34, 34), far = place(g, 'house', 39, 35);
  assignHomes(g.state);
  assert.equal(g.z.civilians.filter(c => c.home === near.building).length, 4);
  assert.equal(g.z.civilians.filter(c => c.home === far.building).length, 2);
  const farm = place(g, 'farm', 42, 35);
  const [worker] = ok(assignWorkers(g.state, 'farm', 1, farm.building)).ids;
  const first = commuteRoutes(g.state), second = commuteRoutes(g.state);
  assert.deepEqual(first, second);
  const commute = first.find(c => c.id === worker);
  assert.ok(commute.path.length > 1);
  assert.equal(commute.path.at(-1), 35 * 64 + 42);
  assert.ok(first.filter(c => c.id !== worker).every(c => c.path.length === 1));
  assert.ok(first.every(c => c.path.every(n => n >= 0 && n < 4096)));
  commute.path.length = 0;
  assert.ok(commuteRoutes(g.state).find(c => c.id === worker).path.length > 1, 'render caller cannot corrupt cached route');
  for (let i=0;i<CONFIG.zombie.civilians.commuteCap;i++) g.z.civilians.push({id:g.state.nextId++,job:'idle',site:null,home:'keep'});
  assert.equal(commuteRoutes(g.state).length, CONFIG.zombie.civilians.commuteCap);
  assert.equal(workerCounts(g.state).total, CONFIG.zombie.economy.startingCivilians + CONFIG.zombie.civilians.commuteCap);
});

test('civilians: evacuation starts at work, follows ground route and shelters on arrival', () => {
  const g = zombieGame(), farm = place(g, 'farm', 38, 35);
  ok(assignWorkers(g.state, 'farm', 2, farm.building));
  assert.equal(evacuationForecast(g.state).blocked, 0);
  assert.equal(startEvacuation(g.state).blocked, 0);
  const farmers = g.z.civilians.filter(c => c.job === 'farm');
  assert.equal(farmers[0].x, 38.5); assert.equal(farmers[0].y, 35.5);
  assert.equal(farmers[0].sheltered, false);
  const route = farmers[0].evacuation.path;
  stepCivilians(g.state, 0.5);
  assert.ok(Math.abs(farmers[0].x - 38.5) + Math.abs(farmers[0].y - 35.5) > 0);
  assert.equal(farmers[0].evacuation.path, route, 'ticks retain the route');
  for (let i=0;i<100;i++) stepCivilians(g.state, 0.1);
  assert.ok(g.z.civilians.every(c => c.sheltered));
  assert.equal(farmers[0].x, CONFIG.zombie.keepDoor.x + .5);
  assert.equal(farmers[0].y, CONFIG.zombie.keepDoor.y + .5);
});

test('civilians: blocked evacuation warns once and separated zombie contact accumulates to death', () => {
  const g = zombieGame(); enclosedFarm(g);
  g.z.command = {log:[],feed:[]};
  assert.equal(evacuationForecast(g.state).blocked, 2);
  startEvacuation(g.state);
  const civilian = g.z.civilians.find(c => c.job === 'farm');
  const threat = {hp:1,layer:0,x:civilian.x,y:civilian.y};
  assert.equal(g.z.command.feed.length, 1);
  assert.equal(g.z.command.feed[0].text, '2 civilians cannot reach shelter');
  g.z.zombies = [threat];
  stepCivilians(g.state, .4);
  assert.notEqual(civilian.alive, false);
  threat.neutralised = true; stepCivilians(g.state, 2);
  assert.equal(civilian.contactSeconds, .4);
  threat.neutralised = false; threat.hp = 0; stepCivilians(g.state, 2);
  assert.equal(civilian.contactSeconds, .4);
  threat.hp = 1; stepCivilians(g.state, .6);
  assert.equal(civilian.alive, false);
  assert.equal(g.z.command.feed.length, 1);
  assert.equal(civilianRecords(g.state).length, 4, 'both workers at the same workplace were exposed');
  resetCivilians(g.state);
  assert.equal(g.z.civilians.length, 4);
  assert.ok(g.z.civilians.every(c => !Object.hasOwn(c,'evacuation')));
});

test('civilians: locking a gate blocks an alarm evacuation without moving through it', () => {
  const g = zombieGame(), farm = place(g, 'farm', 44, 35);
  for(let y=34;y<=39;y++) for(let x=43;x<=48;x++) if((x===43||x===48||y===34||y===39)&&!(x===43&&y===35)) place(g,'wall',x,y);
  const gate = place(g, 'gate', 43, 35);
  ok(assignWorkers(g.state, 'farm', 2, farm.building));
  const c = g.z.civilians.find(p => p.job === 'farm');
  Object.assign(c, { x: 44.5, y: 35.5, layer: 0, node: 35 * 64 + 44, sheltered: false });
  ok(g.api.soundEvacuation());
  assert.equal(c.work.path[1], 35 * 64 + 43);
  ok(g.api.setGateMode(gate.id, 'locked'));
  stepWork(g.state, .1, { zombies: [] });
  assert.equal(c.work.state, 'blocked');
  assert.equal(c.work.path, null);
  assert.equal(c.x, 44.5); assert.equal(c.y, 35.5);
  const revision = c.work.revision;
  stepWork(g.state, .1, { zombies: [] });
  assert.equal(c.work.state, 'blocked');
  assert.equal(c.work.revision, revision);
  assert.equal(c.x, 44.5); assert.equal(c.y, 35.5);
});

test('civilians: collapse releases sheltered residents onto ground and re-evacuates to keep', () => {
  const g = zombieGame(), home = place(g, 'house', 35, 35);
  assignHomes(g.state); startEvacuation(g.state);
  for (let i=0;i<100;i++) stepCivilians(g.state, .1);
  const resident = g.z.civilians.find(c => c.home === home.building);
  assert.ok(resident.sheltered);
  destroyPiece(g.state, home);
  stepCivilians(g.state, 0);
  assert.equal(resident.sheltered, false);
  assert.equal(resident.evacuation.home, 'keep');
  assert.equal(resident.layer, 0);
  for (let i=0;i<100;i++) stepCivilians(g.state, .1);
  assert.equal(resident.sheltered, true);
  assert.equal(resident.evacuation.path.at(-1), doorNodes().ground);
});

test('civilians: defeat restart restores checkpoint roster, jobs and homes', () => {
  const g = zombieGame(), farm = place(g, 'farm', 38, 35);
  ok(assignWorkers(g.state, 'farm', 2, farm.building));
  const before = civilianRecords(g.state.checkpoint.state);
  ok(g.api.startSiege());
  g.z.civilians[0].alive = false;
  g.z.keep.hp = 0;
  g.api.step(1/60);
  assert.equal(g.state.phase, 'defeat');
  ok(g.api.retry());
  assert.deepEqual(civilianRecords(g.state), before);
  assert.ok(g.z.civilians.every(c => !Object.hasOwn(c,'evacuation')));
});

test('civilians: horde defeat removes losses and saves preserve assignments without evacuation runtime', () => {
  const g = zombieGame(), farm = place(g, 'farm', 38, 35);
  ok(assignWorkers(g.state, 'farm', 2, farm.building));
  quietSiege(g);
  g.z.civilians[0].alive = false;
  g.api.step(1/60);
  assert.equal(g.api.results().civiliansLost, 1);
  assert.equal(g.z.civilians.length, 5, 'losses are applied before report dismissal');
  ok(g.api.continue());
  assert.equal(g.z.civilians.length, 5);
  const saved = g.api.saveZombie(), copy = zombieGame();
  ok(copy.api.loadZombie(saved));
  assert.deepEqual(civilianRecords(copy.state), civilianRecords(g.state));
  assert.doesNotThrow(() => validateCivilians(JSON.parse(saved).state), 'canonical save records validate before v11 source runtime is restored');
  assert.ok(copy.z.civilians.every(c => !Object.hasOwn(c,'evacuation')));
  const invalid = JSON.parse(saved);
  invalid.state.zombie.civilians[0].job = 'construction';
  invalid.state.zombie.civilians[0].site = farm.building;
  assert.equal(copy.api.loadZombie(JSON.stringify(invalid)).ok, false);
});
