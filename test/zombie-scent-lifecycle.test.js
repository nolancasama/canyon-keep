import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { deserializeZombie, stepZombie } from '../src/sim/zombie/zombie.js';
import { zombieGame, place, quietSiege } from './zombie-helpers.js';

const ok=result=>assert.equal(result?.ok,true,result?.reason);
const emptyInvestigation=siege=>({siege,spent:{},log:[]});

test('scent lifecycle: running preparation advances fixed steps and pauses hold the grid',()=>{
  const g=zombieGame();
  assert.deepEqual(g.z.scent,{cells:{},accumulator:0,revision:0});
  ok(g.api.prepTick(CONFIG.zombie.scent.step));
  assert.equal(g.z.scent.revision,1);
  const before=structuredClone(g.z.scent);
  g.api.pause();
  assert.equal(g.api.prepTick(10).ran,0);
  assert.deepEqual(g.z.scent,before);
  g.api.setAutoPause(['menu']);g.api.pause();
  assert.equal(g.api.prepTick(10).ran,0);
  assert.deepEqual(g.z.scent,before);
  g.api.setAutoPause([]);
  ok(g.api.prepTick(CONFIG.zombie.scent.step));
  assert.equal(g.z.scent.revision,2);
});

test('scent lifecycle: finishPreparation includes the same scent as the countdown',()=>{
  const natural=zombieGame(),fast=zombieGame();
  for(const g of [natural,fast]) {
    g.z.prepRemaining=1;
    g.z.scent.cells={'7':70};
  }
  assert.equal(natural.api.prepTick(1).started,true);
  assert.equal(fast.api.finishPreparation().started,true);
  assert.deepEqual(fast.z.scent,natural.z.scent);
  assert.deepEqual(fast.state.snapshot.zombie.scent,natural.state.snapshot.zombie.scent);
  assert.equal(fast.z.scent.revision,2);
});

test('scent lifecycle: v11 saves preserve scent remainder and investigation records exactly',()=>{
  const g=zombieGame();
  g.z.scent={cells:{'0':40,'1023':0.5},accumulator:0.125,revision:27};
  g.z.investigation={siege:1,spent:{'farm:99':0.2},log:[{key:'farm:99',kind:'farm',building:99,amount:0.2,reference:1}]};
  const saved=g.api.saveZombie();
  assert.equal(JSON.parse(saved).version,12);
  const copy=zombieGame(5);ok(copy.api.loadZombie(saved));
  assert.equal(copy.api.saveZombie(),saved);
  assert.deepEqual(copy.z.scent,g.z.scent);
  assert.deepEqual(copy.z.investigation,g.z.investigation);
  const legacy=JSON.parse(saved);legacy.version=10;
  const migrated=deserializeZombie(JSON.stringify(legacy));
  assert.deepEqual(migrated.zombie.scent,{cells:{},accumulator:0,revision:0});
  assert.deepEqual(migrated.zombie.investigation,emptyInvestigation(1));
});

test('scent lifecycle: save-load resumes moving sources through the next partial scent step',()=>{
  const natural=zombieGame();
  for(const c of natural.z.civilians) ok(natural.api.orderCivilian(c.id,{kind:'move',x:39,y:36,layer:0}));
  ok(natural.api.prepTick(2.25));
  assert.ok(natural.z.civilians.some(c=>c.work?.state==='moving'));
  assert.ok(natural.z.scent.accumulator>0);
  const saved=natural.api.saveZombie(),copy=zombieGame(8);
  ok(copy.api.loadZombie(saved));
  assert.equal(copy.api.saveZombie(),saved);
  assert.deepEqual(copy.z.civilians.map(c=>[c.x,c.y,c.work]),natural.z.civilians.map(c=>[c.x,c.y,c.work]));
  ok(natural.api.prepTick(0.25));ok(copy.api.prepTick(0.25));
  assert.deepEqual(copy.z.scent,natural.z.scent);
  assert.deepEqual(copy.z.civilians.map(c=>[c.x,c.y,c.work]),natural.z.civilians.map(c=>[c.x,c.y,c.work]));
});

test('scent lifecycle: runtime restores the original carried-load split once',()=>{
  const g=zombieGame();ok(g.api.prepTick(0.25));
  const c=g.z.civilians[0];c.work.load=1.5;c.carry=0.5;
  const saved=g.api.saveZombie(),copy=zombieGame();ok(copy.api.loadZombie(saved));
  const restored=copy.z.civilians.find(person=>person.id===c.id);
  assert.equal(restored.work.load,1.5);assert.equal(restored.carry,0.5);
  assert.equal(copy.api.saveZombie(),saved);
});

test('scent lifecycle: malformed v11 grids and budgets are rejected atomically',()=>{
  const g=zombieGame(),saved=g.api.saveZombie();
  const corrupt=[
    z=>delete z.scent,
    z=>z.scent.cells={'1024':50},
    z=>z.scent.cells={'-1':50},
    z=>z.scent.cells={'0':101},
    z=>z.scent.accumulator=CONFIG.zombie.scent.step,
    z=>z.scent.revision=-1,
    z=>z.investigation.spent={'house:1':-1},
    z=>z.investigation.spent={'house:1':1},
    z=>z.investigation={siege:1,spent:{'farm:1':0.5},log:[{key:'farm:1',kind:'farm',building:1,amount:0.5,reference:1}]},
  ];
  for(const change of corrupt) {
    const bad=JSON.parse(saved);change(bad.state.zombie);
    assert.equal(g.api.loadZombie(JSON.stringify(bad)).ok,false);
    assert.equal(g.api.saveZombie(),saved);
  }
});

test('scent lifecycle: siege resets budgets, pause freezes scent and Retry restores its preparation snapshot',()=>{
  const g=zombieGame();
  g.z.scent={cells:{'0':70},accumulator:0.125,revision:6};
  g.z.investigation={siege:1,spent:{'farm:99':0.2},log:[{key:'farm:99',kind:'farm',building:99,amount:0.2,reference:1}]};
  const before=g.api.saveZombie();
  ok(g.api.startSiege());
  assert.deepEqual(g.z.investigation,emptyInvestigation(1));
  const scent=structuredClone(g.z.scent);
  g.api.pause();stepZombie(g.state,1);g.api.step(1);
  assert.deepEqual(g.z.scent,scent);
  assert.equal(g.state.time,0);
  g.api.pause();g.api.step(0.5);
  assert.ok(g.z.scent.revision>scent.revision);
  assert.equal(g.api.saveZombie(),null,'siege saves remain unavailable');
  g.z.keep.hp=0;g.api.step(1/60);
  assert.equal(g.state.phase,'defeat');
  ok(g.api.retry());
  assert.equal(g.api.saveZombie(),before);
});

test('scent lifecycle: victory reports investigative damage separately and exposes read-only state',()=>{
  const g=zombieGame(),house=place(g,'house',24,24);
  quietSiege(g);
  const pieces=g.z.structures.filter(p=>p.building===house.building);
  for(const piece of pieces) piece.hp-=15;
  const key=`house:${house.building}`;
  g.z.investigation={siege:1,spent:{[key]:10},log:[{key,kind:'house',building:house.building,amount:10,reference:house.maxHp}]};
  const status=g.api.investigationStatus();
  status.spent[key]=999;
  assert.equal(g.z.investigation.spent[key],10);
  g.api.step(1/60);
  assert.equal(g.state.phase,'victory');
  const results=g.api.results();
  assert.equal(results.defenceDamage,5*pieces.length);
  assert.deepEqual(results.investigation,[{kind:'house',building:house.building,damageFraction:10/house.maxHp}]);
});
