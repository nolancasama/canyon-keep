// Keep upgrades built by civilians over simulation time (DESIGN_DECISIONS
// 2026-12-23). Benefits and technologies arrive only on completion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph } from '../src/sim/zombie/graph.js';
import { garrisonCap, unlocked } from '../src/sim/zombie/progression.js';
import { zombieGame } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = r => { assert.equal(r?.ok, true, r?.reason); return r; };
const project = g => g.z.blueprints.find(bp => bp.kind === 'keep');

function siege3({ builders = 3 } = {}) {
  const g = zombieGame(123, { instant: false, builders });
  g.state.siegeIndex = 3; g.z.survived = 2; g.state.salvage = 2000;
  return g;
}
function runUntil(g, predicate, seconds) {
  for (let t = 0; t < seconds; t += 0.25) { if (predicate()) return true; ok(g.api.tick(0.25)); }
  return predicate();
}

test('keep construction: starting an upgrade commits scrap but grants nothing until builders finish', () => {
  const g = siege3();
  const salvage = g.state.salvage, cap = garrisonCap(g.state), maxHp = g.z.keep.maxHp;
  const r = ok(g.api.upgradeKeep());
  assert.equal(r.target, 2);
  assert.equal(g.state.salvage, salvage - R.keepLevels[1].cost);
  assert.equal(g.z.keep.level, 1);
  assert.equal(g.z.keep.maxHp, maxHp);
  assert.equal(garrisonCap(g.state), cap);
  assert.equal(unlocked(g.state, 'highwall'), false);
  assert.match(g.api.preview('highwall', 20, 20).reason, /keep upgrade under construction/);
  assert.equal(g.api.upgradeKeep().reason, 'Keep upgrade under construction', 'no duplicate project');
  assert.equal(g.z.blueprints.filter(bp => bp.kind === 'keep').length, 1);
  const quote = g.api.keepUpgradeQuote();
  assert.equal(quote.project.level, 2);
  assert.equal(quote.next.seconds, 30);
});

test('keep construction: builders walk to the keep, the work takes time, and completion unlocks the level', () => {
  const g = siege3();
  g.z.keep.hp -= 300;
  const missing = g.z.keep.maxHp - g.z.keep.hp;
  ok(g.api.upgradeKeep());
  ok(g.api.tick(5));
  assert.equal(g.z.keep.level, 1, 'not instant');
  assert.ok(runUntil(g, () => project(g)?.workers > 0, 60), 'builders reach the site');
  const builders = g.z.civilians.filter(c => c.job === 'builder' && c.work?.target?.kind === 'build' && c.work.state === 'working');
  assert.ok(builders.length > 0, 'civilians physically work at the keep');
  const kx = g.z.keep.x, ky = g.z.keep.y, kw = g.z.keep.w, kh = g.z.keep.h;
  for (const c of builders) assert.ok(c.x >= kx - 1.5 && c.x <= kx + kw + 1.5 && c.y >= ky - 1.5 && c.y <= ky + kh + 1.5, 'beside the keep');
  assert.ok(runUntil(g, () => g.z.keep.level === 2, 120), 'the upgrade completes');
  assert.equal(project(g), undefined);
  assert.equal(g.z.keep.maxHp, Math.round(R.keepHp * R.keepLevels[1].hpMult));
  assert.equal(g.z.keep.maxHp - g.z.keep.hp, missing, 'damage is kept: an upgrade is never a repair');
  assert.equal(garrisonCap(g.state), R.keepLevels[1].military);
  assert.equal(unlocked(g.state, 'highwall'), true);
});

test('keep construction: the alarm and keep damage pause the work; progress is kept', () => {
  const g = siege3();
  ok(g.api.upgradeKeep());
  assert.ok(runUntil(g, () => project(g).progress > 0.1, 90));
  ok(g.api.soundEvacuation());
  ok(g.api.tick(1));
  const held = project(g).progress;
  ok(g.api.tick(10));
  assert.equal(project(g).progress, held, 'no progress while the alarm sounds');
  assert.equal(project(g).status, 'Paused by the alarm');
  ok(g.api.allClear());
  assert.ok(runUntil(g, () => project(g).progress > held, 60), 'work resumes after the all-clear');
  g.z.keepHitAt = g.state.time;
  ok(g.api.tick(0.25));
  const struck = project(g).progress;
  ok(g.api.tick(3));
  assert.equal(project(g).progress, struck);
  assert.equal(project(g).status, 'Keep under attack');
  assert.ok(runUntil(g, () => project(g).progress > struck, 60), 'resumes once the keep is left alone');
});

test('keep construction: an upgrade needs builders; builders withdrawn mid-way means no progress', () => {
  const g = siege3({ builders: 0 }), salvage = g.state.salvage;
  assert.equal(g.api.keepUpgradeQuote().reason, 'No builders assigned (Economy tab)');
  assert.equal(g.api.upgradeKeep().ok, false);
  assert.equal(g.state.salvage, salvage, 'a refused upgrade costs nothing');
  ok(g.api.setBuilderCrew(2));
  ok(g.api.upgradeKeep());
  ok(g.api.setBuilderCrew(0));
  ok(g.api.tick(60));
  assert.equal(project(g).progress, 0);
  assert.equal(project(g).status, 'Waiting for builders');
  assert.equal(g.z.keep.level, 1);
});

test('keep construction: cancelling refunds once with the progress penalty and grants nothing', () => {
  const g = siege3();
  const before = g.state.salvage;
  ok(g.api.upgradeKeep());
  assert.ok(runUntil(g, () => project(g).progress > 0.2, 90));
  const bp = project(g), expected = Math.floor(bp.cost * (1 - R.construction.cancelPenalty * bp.progress));
  const r = ok(g.api.cancelBlueprint(bp.id));
  assert.equal(r.refund, expected);
  assert.equal(g.api.cancelBlueprint(bp.id).ok, false, 'no second refund');
  assert.ok(g.state.salvage <= before, 'cancelling never makes scrap');
  assert.equal(g.z.keep.level, 1);
  assert.equal(unlocked(g.state, 'highwall'), false);
  ok(g.api.upgradeKeep());
});

test('keep construction: progress survives save and load; corrupt projects are refused', () => {
  const g = siege3();
  ok(g.api.upgradeKeep());
  assert.ok(runUntil(g, () => project(g).progress > 0.15, 90));
  const text = g.api.saveZombie(), progress = project(g).progress;
  const h = siege3();
  ok(h.api.loadZombie(text));
  assert.equal(project(h).progress, progress);
  assert.equal(h.z.keep.level, 1);
  const bad = JSON.parse(text);
  bad.state.zombie.blueprints.find(bp => bp.kind === 'keep').level = 4;
  assert.equal(h.api.loadZombie(JSON.stringify(bad)).ok, false, 'a project must be for the next level');
  const twice = JSON.parse(text), copy = structuredClone(twice.state.zombie.blueprints.find(bp => bp.kind === 'keep'));
  copy.id = 99999; twice.state.zombie.blueprints.push(copy);
  assert.equal(h.api.loadZombie(JSON.stringify(twice)).ok, false, 'one keep project at most');
});

test('keep construction: the keep, its door and its roof stay usable during the work', () => {
  const g = siege3();
  const nav = () => { const n = graph(structuredClone(g.state)); return JSON.stringify({ adj: n.adj, walk: [...n.walk], roof: [...n.roof], doorSecure: n.doorSecure }); };
  const before = nav();
  ok(g.api.upgradeKeep());
  assert.equal(nav(), before);
  const soldier = g.z.archers[0];
  assert.equal(g.api.previewPost(soldier.id, 31, 31, 1).ok, true, 'the roof still takes soldiers');
  ok(g.api.soundEvacuation());
  assert.ok(runUntil(g, () => g.z.civilians.filter(c => c.alive !== false).every(c => c.sheltered), 60), 'civilians still shelter in the keep');
});

// Resource-based keep (DESIGN_DECISIONS 2026-12-23): no siege requirement, and
// the horde never depends on the keep level.
test('resource-based keep: keep level 2 before the first horde; the horde is unchanged', () => {
  const g = zombieGame(123, { instant: false, builders: 3 }), control = zombieGame(123, { instant: false, builders: 3 });
  assert.equal(g.state.siegeIndex, 1);
  assert.equal(g.z.horde.active, false);
  const quote = g.api.keepUpgradeQuote();
  assert.equal(quote.ok, true, quote.reason);
  assert.equal(quote.eligible, true);
  ok(g.api.upgradeKeep());
  assert.equal(unlocked(g.state, 'highwall'), false, 'nothing unlocks when construction begins');
  assert.equal(garrisonCap(g.state), R.keepLevels[0].military);
  assert.ok(runUntil(g, () => g.z.keep.level === 2, 150), 'the upgrade completes');
  assert.equal(g.z.horde.active, false, 'before the first horde');
  assert.equal(g.state.siegeIndex, 1);
  assert.equal(unlocked(g.state, 'highwall'), true);
  assert.equal(g.api.preview('highwall', 20, 20).locked, undefined, 'high walls are buildable at once');
  assert.equal(garrisonCap(g.state), R.keepLevels[1].military);
  ok(control.api.tick(g.state.time - control.state.time));
  assert.equal(g.z.horde.countdown, control.z.horde.countdown, 'the upgrade does not move the countdown');
  assert.ok(runUntil(g, () => g.z.horde.active, 400));
  assert.ok(runUntil(control, () => control.z.horde.active, 400));
  const horde = x => ({ number: x.z.horde.number, startedAt: x.z.horde.startedAt, total: x.z.totalZombies,
    schedule: x.z.schedule.map(s => [s.t, s.kind, s.entry]), announcement: x.z.announcement });
  assert.deepEqual(horde(g), horde(control), 'horde size, composition and timing ignore the keep level');
});

test('resource-based keep: the quote needs only the previous level and salvage, at any siege', () => {
  for (const siege of [1, 2, 4, 9]) {
    const g = zombieGame(123, { instant: false, builders: 3 });
    g.state.siegeIndex = siege; g.z.survived = siege - 1; g.state.salvage = 349;
    assert.equal(g.api.keepUpgradeQuote().reason, 'Not enough salvage');
    g.state.salvage = 350;
    assert.equal(g.api.keepUpgradeQuote().ok, true, `siege ${siege}`);
  }
});
