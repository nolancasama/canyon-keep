import { applyKeepLevel } from '../src/sim/zombie/blueprints.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createZombieState } from '../src/sim/zombie/zombie.js';
import { assignHomes } from '../src/sim/zombie/civilians.js';
import { totalFood } from '../src/sim/zombie/economy.js';
import { zombieGame, place } from './zombie-helpers.js';

const E=CONFIG.zombie.economy;
const ok=r=>{assert.equal(r.ok,true,r.reason);return r;};
const workers=(g,f)=>g.z.civilians.filter(c=>c.job==='farm'&&c.site===f.building);
const pieces=(g,f)=>g.z.structures.filter(p=>p.building===f.building);

test('automatic staffing, targets, saves and construction replay',()=>{
  const start=createZombieState(1,{settlementSeed:7});
  assert.equal(start.zombie.civilians.filter(c=>c.job==='farm').length,E.workersPerFarm);
  const g=zombieGame(),a=place(g,'farm',35,35),b=place(g,'farm',40,35);
  assert.equal(workers(g,a).length,E.workersPerFarm);
  assert.equal(workers(g,b).length,E.workersPerFarm);
  const retained=workers(g,b).map(c=>c.id);
  ok(g.api.assignWorkers('farm',0,a.building));
  assert.deepEqual(workers(g,b).map(c=>c.id),retained);
  ok(g.api.assignWorkers('farm',1,a.building));
  const saved=g.api.saveZombie(),copy=zombieGame();ok(copy.api.loadZombie(saved));
  assert.equal(copy.z.farmTargets[a.building],1);
  assert.equal(workers(copy,a).length,1);
  for(const p of pieces(copy,a)) Object.assign(p,{hp:0,destroyed:true,crop:0});
  assignHomes(copy.state);assert.equal(workers(copy,a).length,0);
  ok(copy.api.repair(a.x,a.y));assert.equal(workers(copy,a).length,1);
  assert.equal(copy.z.farmTargets[a.building],1);
  ok(g.api.undo());assert.equal(workers(g,b).length,0);
  ok(g.api.redo());assert.equal(workers(g,b).length,E.workersPerFarm);
  const bad=JSON.parse(saved);bad.state.zombie.farmTargets[a.building]=3;
  assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok,false);
});

test('farm restoration prices, history, refund and Repair All',()=>{
  const g=zombieGame(),f=place(g,'farm',35,35),ps=pieces(g,f);
  assert.equal(g.api.repair(f.x,f.y).reason,'Nothing to repair');
  ps[0].crop=0.5;
  const partial=Math.ceil(E.replantCost*(0.5/E.farmSize**2)-1e-9);
  assert.equal(g.api.repairPrice(f.x,f.y),partial);
  assert.equal(ok(g.api.repair(f.x,f.y)).action,'replant');
  ok(g.api.undo());assert.equal(pieces(g,f)[0].crop,0.5);
  ok(g.api.redo());
  for(const p of pieces(g,f)) Object.assign(p,{hp:0,destroyed:true,crop:0});
  assignHomes(g.state);
  assert.equal(g.api.repairQuote(f.x,f.y).action,'restoreFarm');
  assert.equal(g.api.repairAllQuote().structures[0].type,'farm');
  g.state.salvage=E.replantCost;
  assert.equal(ok(g.api.repairAll({partial:true})).cost,E.replantCost);
  const paid=g.z.structures.filter(s=>s.building===f.building).reduce((sum,s)=>sum+s.invest.reduce((a,i)=>a+i.salvage,0),0);
  assert.ok(ok(g.api.demolish(f.x,f.y)).refund<=Math.floor(paid*CONFIG.zombie.refunds.earlier));
});

test('recruit quotes match costs and new civilians fill vacancies',()=>{
  const g=zombieGame();
  for(const kind of ['archer','sniper','flamer','survivor']) {
    const q=g.api.recruitQuote(kind);
    assert.equal(q.food,E.foodCosts[kind]);assert.equal(q.housing,1);
    if(kind==='sniper'||kind==='flamer') assert.match(q.reason,/^Locked: .* requires Keep Level/);
  }
  const f=place(g,'farm',35,35);
  for(const c of workers(g,f)) {c.job='idle';c.site=null;}
  g.z.civilians=g.z.civilians.filter(c=>c.job!=='idle');
  const food=totalFood(g.state),salvage=g.state.salvage;
  ok(g.api.takeInSurvivor());assert.equal(workers(g,f).length,1);
  assert.equal(totalFood(g.state),food-E.foodCosts.survivor);assert.equal(g.state.salvage,salvage);
  ok(g.api.convertToCivilian([g.z.archers[0].id]));assert.equal(workers(g,f).length,2);
});

test('recruit quotes explain refusals and recruiting deducts the quoted costs',()=>{
  const g=zombieGame();ok(g.api.dismiss([g.z.archers[0].id]));const q=g.api.recruitQuote('archer');
  assert.equal(q.ok,true);assert.equal(q.salvage,CONFIG.zombie.recruitCost);
  const salvage=g.state.salvage,food=totalFood(g.state);
  ok(g.api.recruit(1,'archer'));
  assert.equal(g.state.salvage,salvage-q.salvage);assert.equal(totalFood(g.state),food-q.food);
  ok(g.api.dismiss([g.z.reserve[0].id]));
  g.state.siegeIndex=5;applyKeepLevel(g.state,3);g.state.salvage=CONFIG.zombie.sniper.cost-1;assert.equal(g.api.recruitQuote('sniper').reason,'Not enough salvage');
  g.state.salvage=10000;g.z.keep.food=0;assert.equal(g.api.recruitQuote('archer').reason,'Not enough food');
  g.z.keep.food=E.keepCapacity;g.z.legacyHousing=0;
  while(g.api.recruitQuote('survivor').ok) ok(g.api.takeInSurvivor());
  assert.equal(g.api.recruitQuote('survivor').reason,'Housing full');
  assert.equal(g.api.recruitQuote('archer').ok,true,'civilian housing does not limit soldiers');
  // Keep level 3 holds 20 soldiers: fill it.
  for(;;){g.z.keep.food=E.keepCapacity;if(!g.api.recruitQuote('archer').ok)break;ok(g.api.recruit(1,'archer'));}
  assert.equal(g.api.recruitQuote('archer').reason,'Military capacity reached - upgrade the keep');
  assert.equal([...g.z.archers,...g.z.reserve].filter(a=>a.hp>0).length,CONFIG.zombie.keepLevels[2].military);
});
