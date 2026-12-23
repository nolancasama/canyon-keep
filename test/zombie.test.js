import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { stageFor } from '../src/data/stages.js';
import { graph, route, keepBaseNodes, keepRoofNodes } from '../src/sim/zombie/graph.js';
import { damageZombie } from '../src/sim/zombie/combat.js';
import { announcedEntries, hordeSize } from '../src/sim/zombie/zombie.js';
import { zombieGame, place, line, quietSiege, zombie, tile, node, postRoof, legacySave } from './zombie-helpers.js';

test('zombie: handcrafted map, fixed keep and seeded standalone state',()=>{
  const a=zombieGame(),b=zombieGame(),map=stageFor(a.state).map;
  assert.equal(a.state.stageId,'zombie');
  assert.equal(a.state.castle,undefined);
  assert.equal(a.state.frontierMap,undefined);
  assert.equal(map.map.length,64);
  assert.ok(map.map.every(row=>row.length===64));
  assert.ok(map.map.every(row=>!/[WBF]/.test(row)),'no river, bridge or ford');
  assert.ok(map.spawns.length>=8);
  const edges=new Set(map.spawns.map(p=>p.x===0?'W':p.x===63?'E':p.y===0?'N':'S'));
  assert.deepEqual([...edges].sort(),['E','N','S','W']);
  assert.deepEqual(a.state,b.state,'same seed gives identical state');
  assert.equal(a.state.salvage,1500);
  assert.equal(a.z.archers.length,12);
  assert.equal(a.z.keep.w,3);assert.equal(a.z.keep.h,3);
  assert.equal(a.z.keep.maxHp,2200);
  for(const entry of map.spawns) assert.ok(route(a.state,node(entry.x,entry.y),keepBaseNodes(a.state)),`entry ${entry.id} reaches the keep`);
  assert.ok(a.api.readiness().ok);
  assert.equal(a.api.place('keep',25,25).ok,false);
  assert.equal(a.api.place('wall',31,31).ok,false);
  assert.equal(a.api.demolish(31,31).ok,false);
  assert.equal(a.api.repair(31,31).ok,false);
  const other=createGame();
  assert.equal(other.api.selectStage('zombie'),true);
  assert.equal(other.state.stageId,'zombie');assert.ok(other.state.zombie);
});

test('zombie: preview, drag lines, proportional demolition refunds and safe live repairs',()=>{
  const g=zombieGame(),salvage=g.state.salvage;
  assert.equal(g.api.price('wall'),10);assert.equal(g.api.price('stairs'),15);assert.equal(g.api.price('connector'),30);
  assert.equal(g.api.price('house'),35);
  const preview=g.api.previewLine('wall',23,24,27,24);
  assert.equal(preview.ok,true);assert.equal(preview.tiles.length,5);assert.equal(preview.cost,50);
  assert.equal(g.state.salvage,salvage,'previews do not spend');
  line(g,'wall',23,24,27,24);
  assert.equal(g.state.salvage,salvage-50);
  const wall=g.z.structures.find(s=>s.x===25&&s.y===24);
  wall.hp=wall.maxHp/2;
  assert.equal(g.api.repairPrice(25,24),2.5);
  assert.deepEqual(g.api.repair(25,24),{ok:true,cost:2.5,action:'repair',label:'Repair Steel Wall'});
  assert.equal(wall.hp,wall.maxHp);
  const damaged=g.z.structures.find(s=>s.x===26&&s.y===24);
  damaged.hp=damaged.maxHp/2;
  const refund=g.api.demolish(26,24);
  assert.equal(refund.ok,true);assert.equal(refund.refund,3);
  assert.equal(g.state.salvage,salvage-50-2.5+3);
  const ruin=g.z.structures.find(s=>s.x===24&&s.y===24);
  ruin.hp=0;ruin.destroyed=true;g.z.structureRevision++;
  assert.equal(g.api.repairPrice(24,24),10);
  assert.equal(g.api.repair(24,24).ok,true);
  assert.equal(ruin.destroyed,false);assert.equal(ruin.hp,ruin.maxHp);
  quietSiege(g);
  const before=g.state.salvage;
  assert.equal(g.api.place('wall',24,26).ok,true);
  assert.equal(g.api.demolish(23,24).ok,true);
  wall.hp=wall.maxHp/2;
  assert.equal(g.api.repair(25,24).ok,true);
  assert.equal(wall.hp,wall.maxHp);
  assert.equal(g.state.salvage,before-10+7-2.5,'safe live construction, 75% refunds and repairs charge normally');
});

test('zombie: readiness reports a sealed ring (advisory) and the horde hook still starts the horde',()=>{
  const g=zombieGame();
  for(const [x0,y0,x1,y1] of [[27,27,35,27],[35,28,35,35],[34,35,27,35],[27,34,27,28]]) line(g,'wall',x0,y0,x1,y1);
  const readiness=g.api.readiness();
  assert.equal(readiness.ok,false);assert.equal(readiness.blockedEntries.length,3);
  assert.equal(g.api.demolish(31,27).ok,true);
  assert.deepEqual(g.api.readiness().blockedEntries,[]);
  for(const [x0,y0,x1,y1] of [[31,27,31,27]]) line(g,'wall',x0,y0,x1,y1);
  assert.equal(g.api.startSiege().ok,true,'a sealed keep never holds the horde');assert.equal(g.z.horde.active,true);
});

test('zombie: stairs and keep-touching walls join layers; isolated battlements refuse preparation posts',()=>{
  const g=zombieGame(),archer=g.z.archers[0];
  line(g,'wall',23,27,23,31);
  assert.equal(route(g.state,node(22,27),[node(23,27,1)]),null);
  assert.equal(g.api.post(archer.id,23,31,1).ok,false);
  place(g,'stairs',24,27);
  const path=route(g.state,node(24,26),[node(23,31,1)]);
  assert.ok(path?.includes(node(24,27,1)),'stairs are an explicit access node');
  assert.equal(g.api.post(archer.id,23,31,1).ok,true);
  assert.equal(archer.layer,1);assert.equal(Math.floor(archer.x),23);assert.equal(Math.floor(archer.y),31);
  place(g,'wall',29,31);
  assert.ok(route(g.state,node(29,31,1),keepRoofNodes(g.state)),'wall touches the keep roof');
  assert.ok(!graph(g.state).adj[node(28,31)].some(edge=>keepRoofNodes(g.state).includes(edge.node)),'bare ground has no direct roof edge');
});

test('zombie: keep roof capacity is six and battle orders walk routes or refuse unreachable destinations',()=>{
  const g=zombieGame();
  place(g,'stairs',28,31);place(g,'wall',29,31);
  postRoof(g,g.z.archers.slice(0,6));
  assert.equal(g.api.post(g.z.archers[6].id,31,31,1).ok,false,'roof capacity');
  const archer=g.z.archers[7];
  assert.equal(g.api.post(archer.id,24,30,0).ok,true);
  assert.equal(g.api.setFallback([archer.id],24,30).ok,true);
  place(g,'wall',22,25);
  quietSiege(g);
  const failed=g.api.move([archer.id],22,25,1);
  assert.equal(failed.ok,false);assert.equal(typeof failed.reason,'string');
  assert.equal(g.api.move([archer.id],25,30,0).ok,true);
  assert.equal(Math.floor(archer.x),24,'issuing an order does not teleport');
  zombie(g,1,1,{hp:1e6});
  g.api.step(.1);
  assert.ok(archer.x>24.5&&archer.x<25.5,'walking advances along the real route');
  assert.equal(g.api.fallBack([archer.id]).ok,true);
  for(let i=0;i<100&&Math.floor(archer.x)!==24;i++)g.api.step(.1);
  assert.equal(Math.floor(archer.x),24);
  assert.equal(g.api.toKeep([archer.id]).ok,true);
});

test('zombie: preparation coverage exposes cover counts, announced entry routes and warnings',()=>{
  const g=zombieGame();
  g.z.archers.forEach((archer,i)=>assert.equal(g.api.post(archer.id,24+i%3,28+Math.floor(i/3)).ok,true));
  const overlay=g.api.coverage();
  assert.ok(overlay.counts instanceof Uint8Array);assert.equal(overlay.counts.length,4096);
  assert.equal(overlay.counts[tile(25,28)],12,'actual overlapping cover count');
  assert.equal(overlay.counts[tile(1,1)],0);
  assert.equal(overlay.routes.length,3);
  for(const route of overlay.routes) {
    assert.ok(route.entryId!==undefined);assert.ok(route.points.length>2);
    assert.ok(route.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&[0,1].includes(p.layer)));
    assert.ok(route.uncovered.length>0);
    assert.ok(route.uncovered.every(index=>overlay.counts[index]===0));
  }
  assert.deepEqual(g.api.coverage(),overlay,'unchanged preparation gives identical cached coverage');
  const readOnly=g.api.coverage();readOnly.counts.fill(99);
  assert.deepEqual(g.api.coverage(),overlay,'observations cannot mutate the cached coverage');
  place(g,'wall',24,28);
  assert.notDeepEqual(g.api.coverage().counts,overlay.counts,'a structural revision invalidates coverage');
});

test('zombie: text saves preserve calm state exactly and defeat retry restores the campaign checkpoint',()=>{
  const g=zombieGame();
  place(g,'stairs',25,27);line(g,'wall',26,27,29,27);
  assert.equal(g.api.post(g.z.archers[0].id,27,27,1).ok,true);
  const wall=g.z.structures.find(s=>s.x===28);wall.hp-=27;
  const saved=g.api.saveZombie();assert.equal(typeof saved,'string');
  const loaded=zombieGame(8);
  assert.equal(loaded.api.loadZombie(saved).ok,true);
  assert.equal(loaded.api.saveZombie(),saved);
  assert.ok(loaded.z.corpses instanceof Float32Array);
  const before=loaded.api.saveZombie();
  assert.equal(loaded.api.loadZombie('{bad json').ok,false);
  const invalid=JSON.parse(saved);invalid.state.salvage=-1;
  assert.equal(loaded.api.loadZombie(JSON.stringify(invalid)).ok,false);
  invalid.state.salvage=100;invalid.state.zombie.keep.x++;
  assert.equal(loaded.api.loadZombie(JSON.stringify(invalid)).ok,false);
  assert.equal(loaded.api.saveZombie(),before,'invalid saves are atomic');
  const checkpoint=structuredClone(loaded.state.checkpoint.state);
  assert.equal(loaded.api.startSiege().ok,true);
  assert.equal(loaded.api.saveZombie(),null,'save is refused during a horde');
  loaded.z.keep.hp=0;loaded.api.step(1/60);
  assert.equal(loaded.state.phase,'defeat');
  assert.equal(loaded.api.retry().ok,true);
  const restored=structuredClone(loaded.state);delete restored.checkpoint;
  assert.deepEqual(restored,checkpoint,'retry restores the complete last checkpoint');
});

test('zombie: keep levels migrate and validate without repairing damage',()=>{
  const g=zombieGame(), saved=legacySave(g,9), keep=saved.state.zombie.keep;
  saved.version=9;delete keep.level;keep.hp-=123;keep.door.hp-=17;
  const copy=zombieGame();
  assert.equal(copy.api.loadZombie(JSON.stringify(saved)).ok,true);
  assert.equal(copy.z.keep.level,1);
  assert.equal(copy.z.keep.hp,keep.hp);assert.equal(copy.z.keep.door.hp,keep.door.hp);
  const upgraded=JSON.parse(copy.api.saveZombie()), next=upgraded.state.zombie.keep;
  next.level=3;next.maxHp=Math.round(CONFIG.zombie.keepHp*CONFIG.zombie.keepLevels[2].hpMult);
  next.door.maxHp=Math.round(CONFIG.zombie.doorHp*CONFIG.zombie.keepLevels[2].doorMult);
  assert.equal(copy.api.loadZombie(JSON.stringify(upgraded)).ok,true);
  assert.equal(copy.z.keep.level,3);assert.equal(copy.z.keep.hp,keep.hp);
  for(const invalid of [0,6,1.5,'2']) {
    const bad=structuredClone(upgraded);bad.state.zombie.keep.level=invalid;
    assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok,false);
  }
  for(const field of ['keep','door']) {
    const bad=structuredClone(upgraded), target=field==='keep'?bad.state.zombie.keep:bad.state.zombie.keep.door;
    target.maxHp++;
    assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok,false);
  }
  const badLegacy=structuredClone(saved);badLegacy.state.zombie.keep.maxHp++;
  assert.equal(copy.api.loadZombie(JSON.stringify(badLegacy)).ok,false);
});

test('zombie: kills pay no salvage, horde defeat pays its reward once, authored encounters change entries and replacements grow with survival',()=>{
  const g=zombieGame();
  const wall=place(g,'wall',25,27);wall.hp=70;
  quietSiege(g);
  const enemy=zombie(g,1,1);const salvage=g.state.salvage;
  damageZombie(g.state,enemy,100);
  assert.equal(g.state.salvage,salvage,'no kill bounty');assert.equal(g.z.killed,1);
  g.z.corpses[tile(20,20)]=9;
  g.z.archers[0].hp=0;
  g.api.step(1/60);
  assert.equal(g.state.phase,'live');assert.equal(g.z.horde.active,false);assert.equal(g.state.salvage,salvage+300);
  const results=g.api.results();assert.ok(results);assert.equal(results.recoverySalvage,0,'corpse recovery pays no salvage');assert.equal(results.victorySalvage,300);assert.equal(results.salvagePayout,300);
  const paid=g.state.salvage;g.api.step(1);assert.equal(g.state.salvage,paid,'payout occurs once');
  assert.equal(g.api.continue().ok,true);
  assert.equal(g.state.salvage,salvage+300,'dismissing the report never pays again');
  assert.equal(g.api.continue().ok,false);
  assert.equal(g.state.phase,'live');assert.equal(g.state.siegeIndex,2);
  assert.equal(g.z.totalZombies,250);assert.equal(g.z.entries.length,2);
  assert.equal(g.z.structures.find(s=>s.id===wall.id).hp,70);
  assert.equal(g.z.corpses.reduce((sum,n)=>sum+n,0),0,'corpses are burned');
  assert.equal(g.api.observations().archerCap,12,'military capacity does not grow with sieges');
  const beforeRecruit=g.state.salvage;
  assert.equal(g.api.recruit(1).ok,true);assert.equal(g.state.salvage,beforeRecruit);
  assert.equal([...g.z.archers,...g.z.reserve].filter(a=>a.hp>0).length,12);
  assert.equal(g.api.recruit().reason,'Military capacity reached - upgrade the keep');
  assert.equal(hordeSize(1),180);assert.equal(hordeSize(3),330);assert.equal(hordeSize(20),900);
  assert.equal(announcedEntries(3).length,3);
  assert.notDeepEqual(announcedEntries(1).map(e=>e.id),announcedEntries(3).map(e=>e.id),'authored approaches change');
});

test('zombie: pause holds the simulation and equal running time is deterministic across speeds',()=>{
  const a=zombieGame(),b=zombieGame();quietSiege(a);quietSiege(b);
  zombie(a,1,1);zombie(b,1,1);
  assert.equal(a.api.setSpeed(3),false);assert.equal(a.api.setSpeed(4),true);
  assert.equal(b.api.pause(),true);
  a.api.tick(1);b.api.tick(1);
  assert.equal(b.state.tick,0,'paused simulation does not advance scent or combat');
  assert.equal(b.api.pause(),true);b.api.tick(4);
  assert.equal(a.state.tick,b.state.tick);assert.deepEqual(a.z.zombies,b.z.zombies);
  assert.equal(a.api.returnToTitle(),true);assert.equal(a.state.phase,'title');
});
