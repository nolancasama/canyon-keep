import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph } from '../src/sim/zombie/graph.js';
import { refreshLabour } from '../src/sim/zombie/construction.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, tile } from './zombie-helpers.js';

const ok=r=>{assert.equal(r.ok,true,r.reason);return r;};
const project=(g,...args)=>ok(g.api.plan(...args)).project;
const exhaust=g=>{g.z.labour.spent=g.z.labour.total;};

test('construction: free editable blueprints project their layout without physical effects or posts',()=>{
  const g=zombieGame(),salvage=g.state.salvage,p=project(g,'wall',30,35);
  assert.equal(g.state.salvage,salvage);assert.equal(g.z.structures.length,0);
  assert.equal(graph(g.state).walk[tile(30,35)],1);
  assert.equal(g.api.post(g.z.archers[0].id,30,35,1).ok,false);
  assert.equal(g.api.projectedState().zombie.structures[0].type,'wall');
  ok(g.api.editProject(p.id,{tiles:[{x:31,y:35}],name:'South wall'}));
  assert.equal(p.tiles[0].x,31);assert.equal(p.name,'South wall');
  assert.equal(ok(g.api.cancelProject(p.id)).refund,0);assert.equal(g.state.salvage,salvage);
});

test('construction: approval charges valid unique tiles only; cancel refunds unfinished shares',()=>{
  const g=zombieGame();place(g,'wall',30,35);const salvage=g.state.salvage;
  const result=ok(g.api.planLine('wall',30,35,32,35)),p=result.project;
  assert.equal(p.tiles.length,2);assert.equal(result.rejected.length,1);
  assert.equal(g.state.salvage,salvage);exhaust(g);
  assert.equal(ok(g.api.approveProject(p.id)).cost,20);assert.equal(g.state.salvage,salvage-20);
  assert.equal(ok(g.api.cancelProject(p.id)).refund,20);assert.equal(g.state.salvage,salvage);
  assert.equal(g.z.structures.length,1);
});

test('construction: bounded work completes tiles in drag order and refunds only unbuilt salvage',()=>{
  const g=zombieGame(),p=project(g,'wall',30,35);
  g.z.labour.spent=g.z.labour.total-1;const salvage=g.state.salvage;
  ok(g.api.approveProject(p.id));assert.equal(p.tiles[0].progress,1);assert.equal(p.tiles[0].done,false);
  assert.equal(g.z.structures.length,0);assert.equal(g.z.labour.spent,g.z.labour.total);
  assert.equal(g.api.constructionForecast()[0].finishesThisPreparation,false);
  assert.equal(ok(g.api.cancelProject(p.id)).refund,10);assert.equal(g.state.salvage,salvage);
  const q=ok(g.api.planLine('wall',30,35,32,35)).project;
  g.z.labour.spent=g.z.labour.total-3;ok(g.api.approveProject(q.id));
  assert.deepEqual(q.tiles.map(t=>[t.done,t.progress]),[[true,2],[false,1],[false,0]]);
  const finished=g.z.structures[0];assert.equal(finished.cost,10);
  assert.equal(ok(g.api.cancelProject(q.id)).refund,20);assert.equal(g.z.structures.length,1);
  assert.equal(ok(g.api.demolish(finished.x,finished.y)).refund,10);
});

test('construction: High beats Normal then queue order; builders alter remaining capacity',()=>{
  const g=zombieGameAt(4);ok(g.api.assignWorkers('construction',0));assert.equal(g.z.labour.total,64);
  exhaust(g);
  const low=ok(g.api.planLine('highwall',20,36,40,36)).project,high=project(g,'wall',34,35);
  ok(g.api.approveProject(low.id));ok(g.api.approveProject(high.id));ok(g.api.setPriority(high.id,'high'));
  refreshLabour(g.state,{newPreparation:true});
  assert.equal(high.tiles[0].done,true);assert.ok(low.tiles.some(t=>!t.done));assert.equal(g.z.labour.spent,64);
  ok(g.api.assignWorkers('construction',6));assert.equal(g.z.labour.total,100);
  assert.ok(low.tiles.every(t=>t.done));
  ok(g.api.moveProject(high.id,'up'));assert.equal(g.z.projects[0].id,high.id);
});

test('construction: distant sites pay the configured walking surcharge',()=>{
  const g=zombieGame(),p=project(g,'wall',20,20);ok(g.api.approveProject(p.id));
  assert.equal(p.tiles[0].progress,CONFIG.zombie.construction.work.wall*CONFIG.zombie.construction.distantFactor);
});

test('construction: siege, Continue and save reload preserve progress without replaying work',()=>{
  const g=zombieGameAt(4),p=project(g,'highwall',30,35);
  g.z.labour.spent=g.z.labour.total-1;ok(g.api.approveProject(p.id));
  const saved=g.api.saveZombie(),copy=zombieGame();ok(copy.api.loadZombie(saved));
  assert.deepEqual(copy.z.projects,g.z.projects);assert.deepEqual(copy.z.labour,g.z.labour);assert.equal(copy.z.structures.length,0);
  quietSiege(copy);copy.api.step(1/60);ok(copy.api.continue());
  assert.equal(copy.z.projects[0].tiles[0].done,true);assert.equal(copy.z.labour.spent,3);
  const after=copy.api.saveZombie(),again=zombieGame();ok(again.api.loadZombie(after));
  assert.equal(again.z.labour.spent,3);assert.equal(again.z.structures.length,1);
});

test('construction: span plans use queued anchors and wait until both anchors stand',()=>{
  const g=zombieGameAt(7);exhaust(g);
  const a=project(g,'wall',35,35),b=project(g,'wall',39,35);
  const span=ok(g.api.planBridge(35,35,39,35)).project;
  assert.equal(span.tiles.length,3);ok(g.api.approveProject(span.id));
  assert.match(g.api.constructionForecast().find(p=>p.id===span.id).status,/waiting: Anchors/);
  ok(g.api.approveProject(a.id));ok(g.api.approveProject(b.id));
  refreshLabour(g.state,{newPreparation:true});
  assert.ok(span.tiles.every(t=>t.done));
  const pieces=g.z.structures.filter(s=>s.type==='bridge');
  assert.equal(pieces.length,3);assert.equal(new Set(pieces.map(s=>s.span)).size,1);
  const copy=zombieGame();ok(copy.api.loadZombie(g.api.saveZombie()));
});

test('construction: unreachable sites wait without consuming work',()=>{
  const g=zombieGame();line(g,'wall',29,37,32,37);line(g,'wall',29,40,32,40);
  line(g,'wall',29,38,29,39);line(g,'wall',32,38,32,39);
  const p=project(g,'farm',30,38),spent=g.z.labour.spent;ok(g.api.approveProject(p.id));
  assert.equal(p.tiles[0].done,false);assert.equal(g.z.labour.spent,spent);
  assert.match(g.api.constructionForecast()[0].status,/unreachable/);
});

test('construction: atomic settlement footprints and planned stair rotation share instant placement rules',()=>{
  const g=zombieGame(),farm=project(g,'farm',30,35);ok(g.api.approveProject(farm.id));
  assert.equal(g.z.structures.filter(s=>s.type==='farm').length,4);
  const wall=project(g,'wall',35,35),stairs=project(g,'stairs',35,35,{dir:'n'});
  ok(g.api.rotateProject(stairs.id,'w'));ok(g.api.approveAllAffordable());
  assert.equal(wall.tiles[0].done,true);assert.equal(stairs.tiles[0].done,true);
  assert.equal(g.z.structures.find(s=>s.x===35&&s.y===35).dir,'w');
});

test('construction: real logistics preview responds to Locked and Automatic gates',()=>{
  const g=zombieGame();g.state.salvage=4000;
  line(g,'wall',25,36,37,36);const gate=place(g,'gate',31,36),farm=place(g,'farm',31,41);
  const before=g.api.saveZombie(),locked=g.api.logisticsPreview({id:gate.id,mode:'locked'});
  const a=locked.before.find(s=>s.building===farm.building),b=locked.after.find(s=>s.building===farm.building);
  assert.ok(b.steps>a.steps);assert.ok(b.factor<a.factor);assert.equal(g.api.saveZombie(),before);
  ok(g.api.setGateMode(gate.id,'locked'));
  const auto=g.api.logisticsPreview({id:gate.id,mode:'auto'});
  assert.ok(auto.after.find(s=>s.building===farm.building).steps<auto.before.find(s=>s.building===farm.building).steps);
});

test('construction: v5 Order A defaults and strict project/labour validation',()=>{
  const g=zombieGame(),legacy=JSON.parse(g.api.saveZombie());delete legacy.state.zombie.projects;delete legacy.state.zombie.labour;
  const copy=zombieGame();ok(copy.api.loadZombie(JSON.stringify(legacy)));assert.equal(copy.z.labour.total,100);
  const p=project(g,'wall',30,35),saved=JSON.parse(g.api.saveZombie());
  for(const corrupt of [s=>s.zombie.projects[0].tiles[0].progress=-1,s=>s.zombie.projects[0].id=s.zombie.civilians[0].id,s=>s.zombie.labour.spent=-1,
    s=>{s.zombie.projects[0].tiles[0].cost=10000;s.zombie.projects[0].salvage=10000;}]) {
    const bad=structuredClone(saved);corrupt(bad.state);assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok,false);
  }
  assert.equal(p.tiles[0].done,false);
});

test('construction: debug instant completion, labour bypass and campaign isolation',()=>{
  const g=zombieGame(),campaign=g.api.saveZombie();ok(g.api.debugEnter());exhaust(g);
  const p=project(g,'wall',30,35);ok(g.api.approveProject(p.id));assert.equal(p.tiles[0].done,false);
  ok(g.api.debugCompleteConstruction());assert.equal(p.tiles[0].done,true);
  exhaust(g);const q=project(g,'wall',31,35);ok(g.api.approveProject(q.id));ok(g.api.debugSet('ignoreLabour',true));assert.equal(q.tiles[0].done,true);
  assert.equal(g.api.saveZombie(),null);ok(g.api.debugExit());assert.equal(g.api.saveZombie(),campaign);
});

test('construction: supply previews leave homes untouched and planned forecasts include affordable work',()=>{
  const g=zombieGame(),p=project(g,'house',34,35),before=g.api.saveZombie();
  assert.equal(g.api.constructionForecast()[0].finishesThisPreparation,true);
  ok(g.api.logisticsPreview({type:'granary',x:40,y:35}));
  assert.equal(g.api.saveZombie(),before);assert.equal(p.status,'planned');
});

test('construction: an approved conversion waits if demolition removes its paid base structure',()=>{
  const g=zombieGameAt(4),wall=place(g,'wall',30,35);exhaust(g);
  const p=project(g,'highwall',30,35);assert.equal(p.salvage,18);ok(g.api.approveProject(p.id));
  ok(g.api.demolish(wall.x,wall.y));refreshLabour(g.state,{newPreparation:true});
  assert.equal(g.z.structures.length,0);assert.equal(p.tiles[0].progress,0);
  assert.match(g.api.constructionForecast()[0].status,/Placement cost changed/);
  assert.equal(ok(g.api.cancelProject(p.id)).refund,18);
});

test('construction: priority spans revisit newly finished anchors within the same preparation',()=>{
  const g=zombieGameAt(7);exhaust(g);
  project(g,'wall',35,35);project(g,'wall',39,35);
  const p=ok(g.api.planBridge(35,35,39,35)).project;ok(g.api.setPriority(p.id,'high'));
  ok(g.api.approveAllAffordable());refreshLabour(g.state,{newPreparation:true});
  assert.ok(p.tiles.every(t=>t.done));
});

test('construction: sandbox economy tools add people, preserve food toggles and damage whole buildings',()=>{
  const g=zombieGame();ok(g.api.debugEnter());
  ok(g.api.debugSet('unlimitedFood',false));ok(g.api.debugSet('unlimitedSalvage',false));
  const food=g.z.keep.food;ok(g.api.takeInSurvivor());assert.equal(g.z.keep.food,food-CONFIG.zombie.economy.foodCosts.survivor);
  ok(g.api.debugSet('unlimitedFood',true));assert.equal(g.z.keep.food,CONFIG.zombie.economy.keepCapacity);
  ok(g.api.debugAddCivilians(3,'construction'));assert.equal(g.z.civilians.length,10);
  const farm=place(g,'farm',35,35),house=place(g,'house',38,35),granary=place(g,'granary',41,35);
  ok(g.api.debugDamageBuilding(house.building,20));assert.ok(g.z.structures.filter(s=>s.building===house.building).every(s=>s.hp===140));
  for(const s of [farm,house,granary]) {ok(g.api.debugDestroyBuilding(s.building));assert.ok(g.z.structures.filter(p=>p.building===s.building).every(p=>p.destroyed));}
  ok(g.api.debugEvacuate());assert.ok(g.z.civilians.every(c=>c.evacuation));
});
