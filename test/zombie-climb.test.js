import test from 'node:test';
import assert from 'node:assert/strict';
import { runScenario, runRampPursuitScenario } from './zombie-climb-probe.js';
import { ClimbTracker } from './zombie-climb-tracker.js';
import { zombieGame, quietSiege, zombie, node } from './zombie-helpers.js';

function healthy(r) {
  const s=r.summary, failures=[...r.tracker.units.values()].filter(u=>u.restarts||u.stuck||u.stale||u.exempt);
  assert.deepEqual(failures.map(u=>u.events), [], `${r.name}: invalid climb lifecycle`);
  assert.equal(s.aborts,0,`${r.name}: unexpected cancelled climb`);
  assert.equal(s.repeats,0,`${r.name}: unexplained repeated edge`);
  assert.equal(s.reclimbs,0,`${r.name}: unexplained roof cycling`);
  assert.ok(s.climbers>0,`${r.name}: fixture must exercise climbs`);
}

test('tracker distinguishes an uninterrupted completion, a reset and a stale climb', () => {
  const g=zombieGame(); quietSiege(g); const u=zombie(g,31,33), t=new ClimbTracker();
  const from=node(31,33), to=node(31,32,1);
  u.climb={from,to,total:3,remaining:2.9,stair:true}; t.sample(g.state);
  g.state.time++; u.climb.remaining=1.9; t.sample(g.state);
  g.state.time++; u.climb=null; u.node=to; u.layer=1; t.sample(g.state);
  assert.equal(t.summary().completions,1); assert.equal(t.summary().restarts,0);
  u.climb={from:to,to:from,total:3,remaining:2}; t.sample(g.state);
  u.climb={from:to,to:from,total:3,remaining:2.9}; t.sample(g.state);
  u.hp=0; t.sample(g.state);
  assert.equal(t.summary().restarts,1); assert.equal(t.summary().stale,1);
});

for(const name of ['A','D','E','F','G','H']) test(`climb lifecycle: scenario ${name}`, () => {
  const r=runScenario(name,{count: name==='A'?10:name==='E'?50:20}); healthy(r);
  assert.ok(r.time>=60-1e-8);
  if(name==='H') { assert.ok(r.changed); assert.equal(r.changeResult.move.ok,true); assert.equal(r.changeResult.gate.ok,true); }
});
test('climb lifecycle: bounded 200-zombie congestion', () => healthy(runScenario('C',{count:200,seconds:35})));
for(const approach of ['A','D']) for(const speed of ['1/60','1/20','2x','4x']) test(`climb lifecycle: ${approach} ${speed}`, () => healthy(runScenario(`I-${approach}-${speed}`,{count:10})));

for (const high of [false, true]) for (const rubble of [false, true]) {
  test(`ramp pursuit: ${high ? 'high' : 'standard'} wall and walkway on ${rubble ? 'rubble' : 'cleared ground'}`, () => {
    const r = runRampPursuitScenario({ high, rubble });
    const unit = r.units.get(r.climber.id);
    assert.ok(unit?.up > 0, 'fixture completes a corpse-ramp ascent');
    assert.equal(unit.reversals, 0, `same zombie repeats ramp: ${JSON.stringify({ id: r.climber.id, up: unit.up, down: unit.down, reversals: unit.reversals, transitions: r.transitions })}`);
    assert.ok(r.maxElevatedX > 24, 'climber pursues along the connected elevated network');
    assert.equal(r.melee, true, 'climber reaches and attacks the soldier acquired from ground');
  });
}
