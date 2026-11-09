import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SIM_DT } from '../src/config.js';
import { structureAt, damageStructure, isWalkable } from '../src/sim/grid.js';
import { archerLineOfSight, castleRangeBonus } from '../src/sim/frontier/archers.js';
import { nextStep } from '../src/sim/pathing.js';
import { enemySpeedFactor } from '../src/sim/castle/modifiers.js';
import { castleGame, ring, standardCastle, playSiege } from './castle-helpers.js';

const find=(state,type,x,y)=>state.structures.find(s=>s.type===type&&(x===undefined||s.x===x&&s.y===y));
function battle(api,state) {
  assert.ok(api.startSiege().ok);
  for(const entry of state().schedule) entry.t+=1000;
}
function foe(state,x,y,extra={}) {
  if(typeof state!=='function') {const value=state;state=()=>value;}
  const e={id:state().nextId++,type:'foot',x,y,hp:400,maxHp:400,attackPhase:'moving',stunRemaining:0,slowRemaining:0,slamCooldown:0,chipClock:0,...extra};
  state().enemies.push(e);return e;
}
const run=(api,seconds)=>{for(let i=0;i<Math.round(seconds/SIM_DT);i++) api.tick();};

test('wall height governs sight: ground archers see over low walls, battlements over standard walls, nothing sees through high walls from below', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);
  api.place('lowwall',20,26);api.place('wall',20,28);api.place('highwall',20,30);
  api.place('wall',18,28);api.place('wall',18,30);
  const ground=(y)=>({x:19.5,y:y+.5}),target=(y)=>({x:21.5,y:y+.5});
  assert.equal(structureAt(state(),20,26).type,'lowwall');
  assert.ok(isWalkable(20,26,state()));
  assert.ok(archerLineOfSight(state(),{x:18.5,y:26.5},target(26)),'over a low wall from the ground');
  assert.equal(archerLineOfSight(state(),ground(28),target(28)),false,'a standard wall blocks ground archers');
  assert.ok(archerLineOfSight(state(),{x:18.5,y:28.5},target(28)),'a battlement archer sees over a standard wall');
  assert.equal(archerLineOfSight(state(),{x:18.5,y:30.5},target(30)),false,'a high wall hides targets from a standard wall');
  // Elevation adds range; high walls also shrug off part of every enemy blow.
  assert.equal(castleRangeBonus(state(),{x:20.5,y:30.5,wallNodeId:'20,30'}),CONFIG.castle.highRange);
  assert.equal(castleRangeBonus(state(),{x:18.5,y:28.5,wallNodeId:'18,28'}),0);
  assert.equal(castleRangeBonus(state(),{x:12.5,y:12.5}),CONFIG.castle.hillRange,'highland ground archers');
  const high=find(state(),'highwall'),wall=find(state(),'wall',20,28);
  damageStructure(state(),high,100,'enemy');damageStructure(state(),wall,100,'enemy');
  assert.equal(high.maxHp-high.hp,100*CONFIG.structures.highwall.enemyDamageFactor);
  assert.equal(wall.maxHp-wall.hp,100);
});

test('low walls slow and channel attackers who climb them; houses are cheaper to breach than walls', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);api.place('lowwall',20,20);api.place('house',22,22);
  const climber={x:20.5,y:20.5},walker={x:19.5,y:20.5};
  assert.ok(enemySpeedFactor(state(),climber)<enemySpeedFactor(state(),walker));
  state().phase='siege';
  assert.ok(nextStep(state(),19.5,20.5),'the low wall never seals a path');
  const climb=state().flow.distances[20*64+20]-state().flow.distances[20*64+21];
  assert.ok(Math.abs(climb)<CONFIG.structures.wall.hp*CONFIG.frontier.breachWeights.foot.hp,'climbing costs less than breaching a wall');
  assert.ok(CONFIG.structures.house.hp<CONFIG.structures.wall.hp,'houses are the weaker barrier');
  // Raiders commit to and destroy a nearby house.
  state().phase='prep';
  const {api:b,game:h}=castleGame(),s2=()=>h.state;
  b.place('keep',30,30);b.place('house',14,40);
  battle(b,s2);
  // Let the household flee first, so the raider is not drawn off chasing them.
  run(b,15);
  const raider=foe(s2,12.5,40.5,{hp:40,maxHp:40});
  let destroyed=false;
  for(let i=0;i<60*60&&!destroyed;i++) {b.tick();destroyed=find(s2(),'house').destroyed;}
  assert.ok(destroyed,'the raider tore the house down');
  run(b,.5);
  assert.ok(raider.propertyRaidComplete,'and then rejoins the assault');
  assert.ok(s2().rubble.some(r=>r.type==='house'));
});

test('an outer breach does not end the battle; enemies press on to the inner ring', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);
  ring(api,'wall',22,22,39,39);ring(api,'wall',27,27,35,35);
  battle(api,state);
  const outer=structureAt(state(),22,30);
  damageStructure(state(),outer,1e6,'enemy');
  assert.ok(outer.destroyed);
  assert.equal(state().phase,'siege','losing the outer wall is not defeat');
  const e=foe(state(),20.5,30.5);
  for(let i=0;i<60*8;i++) api.tick();
  assert.ok(e.x>22,'the attacker poured through the breach');
  const inner=state().structures.filter(s=>s.x===27||s.x===35||s.y===27||s.y===35).filter(s=>['wall','gate'].includes(s.type));
  assert.ok(inner.length>0&&state().structures.find(s=>s.type==='keep').hp===CONFIG.castle.keep.hp,'the inner ring still stands between them and the keep');
});

test('murder holes need a fortified gate and strike only the passage, with ammunition and a cooldown', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);
  api.place('gate',20,20);
  assert.match(api.place('murderholes',20,20).reason,/flanked/);
  api.place('wall',19,20);api.place('wall',21,20);
  assert.match(api.place('murderholes',22,20).reason,/gate/);
  const gold=state().gold,ok=api.place('murderholes',20,20);
  assert.ok(ok.ok);assert.equal(state().gold,gold-CONFIG.castle.murderHoles.cost);
  const gate=find(state(),'gate');assert.ok(gate.murderHoles);assert.equal(gate.maxHp,CONFIG.frontier.gateHp+CONFIG.castle.murderHoles.hp);
  battle(api,state);
  const under=foe(state(),20.5,21.4,{stunRemaining:99}),far=foe(state(),20.5,24.5,{stunRemaining:99});
  const ammo=gate.stock.ammo;
  const fired=api.activateMurderHoles(gate.id);
  assert.ok(fired.ok);assert.equal(fired.hits,1);
  assert.equal(under.hp,400-CONFIG.castle.murderHoles.damage);assert.equal(far.hp,400);
  assert.equal(gate.stock.ammo,ammo-CONFIG.castle.murderHoles.ammo);
  assert.match(api.activateMurderHoles(gate.id).reason,/Reloading/);
  run(api,CONFIG.castle.murderHoles.cooldown+.1);
  gate.stock.ammo=0;
  assert.match(api.activateMurderHoles(gate.id).reason,/porter/);
});

test('boiling oil pours with a visible delay, scalds an area, burns, and is limited by charges and cooldown', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);api.placeLine('wall',18,20,24,20);
  assert.ok(api.place('oil',21,20).ok);
  battle(api,state);
  const oil=find(state(),'oil');
  oil.stock.ammo=CONFIG.castle.supplies.oil.ammo;
  assert.equal(api.oilStatus(oil.id).charges,CONFIG.castle.oil.charges);
  assert.match(api.activateOil(oil.id).reason,/No enemy beneath/,'never wasted on empty ground');
  const a=foe(state(),21.5,21.5,{stunRemaining:99}),b=foe(state(),22.5,21.5,{stunRemaining:99}),c=foe(state(),21.5,26.5,{stunRemaining:99});
  assert.ok(api.activateOil(oil.id).ok);
  assert.equal(a.hp,400,'the cauldron is still tipping');
  assert.ok(state().events.some(e=>e.type==='oilPour'));
  run(api,CONFIG.castle.oil.pour+SIM_DT);
  assert.ok(a.hp<=400-CONFIG.castle.oil.damage&&b.hp<=400-CONFIG.castle.oil.damage);assert.equal(c.hp,400);
  assert.ok(a.burn>0);
  const scalded=a.hp;run(api,1);assert.ok(a.hp<scalded,'burning continues');
  assert.equal(api.oilStatus(oil.id).charges,CONFIG.castle.oil.charges-1);
  assert.match(api.activateOil(oil.id).reason,/Reheating/);
  for(let i=1;i<CONFIG.castle.oil.charges;i++) {run(api,CONFIG.castle.oil.cooldown+.1);a.hp=400;assert.ok(api.activateOil(oil.id).ok);run(api,1);}
  run(api,CONFIG.castle.oil.cooldown+.1);
  assert.match(api.activateOil(oil.id).reason,/empty/,'charges run out');
});

test('Rally the Keep is available only under threat, once per siege, and never heals or revives', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  standardCastle(api);
  battle(api,state);
  assert.match(api.rallyStatus().reason,/threatened/);
  assert.equal(api.rallyKeep().ok,false);
  const dead=state().guards[0];dead.hp=0;dead.status='dead';
  const hurt=state().guards[1];hurt.hp=10;
  foe(state(),31.5,28.5,{stunRemaining:99});
  assert.ok(api.rallyStatus().ready);
  assert.ok(api.rallyKeep().ok);
  assert.ok(state().events.some(e=>e.type==='rally'));
  assert.equal(dead.hp,0,'no resurrection');assert.equal(hurt.hp,10,'no healing');
  assert.ok(hurt.rallied);
  const keep=find(state(),'keep');
  assert.ok(Math.hypot(hurt.postX-(keep.x+1.5),hurt.postY-(keep.y+1.5))<3,'footmen regroup on the keep');
  assert.match(api.rallyKeep().reason,/Rallied/);
  run(api,CONFIG.castle.rally.duration+.1);
  assert.equal(state().castle.rally.active,false);
  assert.match(api.rallyStatus().reason,/Already used/);
  // A fresh siege restores the single use.
  api.retrySiege();battle(api,state);
  assert.equal(state().castle.rally.used,false);
});

test('autonomous garrison: footmen hold the gates, archers climb the stairs, hunger weakens soldiers', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  standardCastle(api);
  const cap=api.garrisonCapacity();
  assert.deepEqual(cap,{footmen:6,archers:4,cavalry:0});
  assert.deepEqual(state().castle.roster,{footmen:6,archers:4,cavalry:0});
  assert.ok(api.place('stables',20,40).ok);
  assert.equal(api.garrisonCapacity().cavalry,3);
  api.recruit();
  battle(api,state);
  assert.equal(state().guards.length,6);assert.equal(state().archers.length,4);assert.equal(state().cavalry.length,3);
  assert.ok(state().guards.some(g=>/Gate/.test(g.station)),'footmen are posted at gates');
  run(api,15);
  assert.ok(state().archers.some(a=>a.wallNodeId),'archers reached the battlements');
  // Hunger: a famished garrison keeps fighting with less strength.
  const {api:h,game:hg}=castleGame();
  h.place('keep',30,30);for(const [x,y] of [[26,26],[26,22],[33,22],[36,26],[36,34]]) h.place('house',x,y);
  assert.ok(h.foodBalance().factor<1);
  h.startSiege();
  const guard=hg.state.guards[0];
  assert.ok(guard.maxHp<CONFIG.frontier.guards.hp&&guard.maxHp>=CONFIG.frontier.guards.hp*CONFIG.castle.hunger.minHp);
});

test('a standard castle survives the first siege with every special system exercised', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  standardCastle(api);
  api.place('oil',30,37);
  const result=playSiege(api,state);
  assert.equal(result.result,'victory');
  assert.equal(result.enemiesDefeated,api.castleSiege(1).groups.reduce((n,g)=>n+g.count,0));
  assert.ok(result.deliveries>=1,'porters supplied the defenses');
  assert.ok(state().eventLog.some(e=>e.type==='castleFront'),'attack directions were announced');
});
