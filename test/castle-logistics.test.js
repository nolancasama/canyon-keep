import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SIM_DT } from '../src/config.js';
import { structureAt } from '../src/sim/grid.js';
import { navGraph, routeEstimate, adjacencyBonuses } from '../src/sim/castle/logistics.js';
import { castleGame, ring } from './castle-helpers.js';

const N=64*64;
const find=(state,type,x,y)=>state.structures.find(s=>s.type===type&&(x===undefined||s.x===x&&s.y===y));
// Freeze enemy arrivals so logistics are observed without a battle in the way.
function quietSiege(api,state) {
  assert.ok(api.startSiege().ok);
  for(const entry of state().schedule) entry.t+=1000;
  for(const p of state().porters) {p.status='idle';}
}
function run(api,seconds) {for(let i=0;i<Math.round(seconds/SIM_DT);i++) api.tick();}

test('porters reach an open courtyard quickly; a street maze of houses lengthens the same delivery', () => {
  const open=castleGame(),maze=castleGame();
  for(const g of [open,maze]) {
    g.api.place('keep',30,30);g.api.place('armory',26,26);g.api.place('tower',35,37);
  }
  // A terrace of houses south of the keep with one narrow gap at its west end.
  for(const x of [26,28,32,34,36]) assert.ok(maze.api.place('house',x,34).ok,`house ${x}`);
  assert.ok(maze.api.place('house',30,34).ok);
  for(const [x,y] of [[38,34],[38,35],[24,34]]) maze.api.place('wall',x,y);
  const eta=g=>g.api.supplyRoutes(find(g.state,'armory').id).routes.find(r=>r.type==='tower');
  const a=eta(open),b=eta(maze);
  assert.ok(a.reachable&&b.reachable);
  assert.ok(b.eta>a.eta+1,`maze ${b.eta}s should exceed open ${a.eta}s`);
  assert.ok(b.path.length>a.path.length);
  const graph=navGraph(maze.state);
  assert.ok(b.path.some(p=>graph.narrow[Math.floor(p.y)*64+Math.floor(p.x)]),'the maze route squeezes through a narrow street');
});

test('porters climb wall stairs and walk connected battlements; without stairs a wall post is unreachable', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);api.place('armory',26,27);
  api.placeLine('wall',22,26,22,34);
  assert.ok(api.place('oil',22,34).ok);
  const armory=find(state(),'armory'),oil=find(state(),'oil');
  assert.equal(routeEstimate(state(),armory,oil).reachable,false,'no access to the battlement yet');
  assert.ok(api.place('stairs',23,26).ok);
  const route=routeEstimate(state(),armory,oil);
  assert.ok(route.reachable);
  const wallNodes=route.nodes.filter(n=>n>=N);
  assert.ok(wallNodes.length>=8,'the porter walks the battlement');
  const firstWall=route.nodes.findIndex(n=>n>=N);
  assert.equal(route.nodes[firstWall-1],26*64+23,'it climbs exactly at the stairs');
  quietSiege(api,state);
  const station=find(state(),'oil');station.stock.ammo=0;
  let climbed=false;
  for(let i=0;i<60*25&&station.stock.ammo===0;i++) {api.tick();if(state().porters.some(p=>p.layer===1)) climbed=true;}
  assert.ok(climbed,'a porter was observed on the wall');
  assert.ok(station.stock.ammo>0,'the oil station was resupplied');
  // Porters never stand on a wall tile while on the ground layer.
  for(const p of state().porters) if(p.layer===0) assert.ok(!['wall','oil'].includes(structureAt(state(),Math.floor(p.x),Math.floor(p.y))?.type));
});

test('gates let porters through a closed ring; sealing the gate cuts the destination off', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);api.place('armory',27,27);
  ring(api,'wall',24,24,37,37);
  assert.equal(structureAt(state(),30,24).type,'gate');
  assert.ok(api.place('tower',33,21).ok,'a tower outside the north wall');
  const gate=()=>routeEstimate(state(),find(state(),'armory'),find(state(),'tower'));
  const open=gate();assert.ok(open.reachable);
  assert.ok(open.nodes.includes(24*64+30),'the route passes the gate');
  // Replace every gate with wall: the outside tower becomes unreachable.
  for(const g of state().structures.filter(s=>s.type==='gate')) assert.ok(api.place('wall',g.x,g.y).ok);
  assert.equal(gate().reachable,false);
  const routes=api.supplyRoutes(find(state(),'armory').id);
  assert.equal(routes.routes.find(r=>r.type==='tower').status,'blocked');
});

test('towers stop firing when empty and porters replenish them from the armory', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);api.place('armory',26,27);api.place('tower',34,27);
  quietSiege(api,state);
  const tower=find(state(),'tower'),armory=find(state(),'armory');
  assert.equal(tower.stock.ammo,CONFIG.castle.supplies.tower.ammo,'stocked during preparation');
  tower.stock.ammo=0;
  const enemy={id:9999,type:'foot',x:34.5,y:24.5,hp:500,maxHp:500,stunRemaining:999,attackPhase:'stunned'};
  state().enemies.push(enemy);
  run(api,.2);
  assert.equal(enemy.hp,500,'an empty tower holds fire');assert.ok(tower.outOfAmmo);
  const stock=armory.stock.ammo;
  run(api,12);
  assert.ok(tower.stock.ammo>0||enemy.hp<500,'resupplied');
  assert.ok(enemy.hp<500,'and shooting again');
  assert.ok(state().castle.stats.deliveries>=1);
  assert.ok(state().castle.supplyLog.some(l=>l.structureId===tower.id&&l.resource==='ammo'));
  assert.ok(armory.stock.ammo<stock+CONFIG.castle.supplies.armory.produce.ammo*12,'stock left the armory');
});

test('enemies flooding the route cut supply off with a reason; deliveries resume when the route clears', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);api.place('armory',26,27);api.place('tower',36,36);
  quietSiege(api,state);
  const tower=find(state(),'tower');tower.stock.ammo=0;
  const blockers=[];
  for(let x=26;x<=38;x+=2) for(let y=26;y<=38;y+=2) {
    const e={id:5000+blockers.length,type:'foot',x:x+.5,y:y+.5,hp:1e6,maxHp:1e6,stunRemaining:1e6,attackPhase:'stunned'};
    blockers.push(e);state().enemies.push(e);
  }
  for(const p of state().porters) {p.hp=1e9;p.maxHp=1e9;}
  run(api,1);
  const request=state().castle.requests[`${tower.id}|ammo`];
  assert.equal(request?.status,'cutoff');
  assert.match(request.reason,/safe route|cut off/);
  assert.equal(tower.supplyStatus,'cutoff');
  for(const e of blockers) {e.hp=0;e.dead=true;}
  run(api,14);
  assert.ok(tower.stock.ammo>0,'supply resumes once the danger passes');
});

test('adjacent buildings create visible synergies: depot feed, stable carts and barracks quivers', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  api.place('keep',30,30);
  api.place('armory',26,27);api.place('depot',26,29);api.place('barracks',33,27);api.place('armory',33,25);
  api.place('tower',36,36);
  const depot=find(state(),'depot',26,29),armory=find(state(),'armory',26,27);
  assert.ok(adjacencyBonuses(state(),depot).some(b=>/adjacent armory/.test(b)));
  assert.ok(adjacencyBonuses(state(),find(state(),'barracks')).some(b=>/quivers/.test(b)));
  const before=routeEstimate(state(),armory,find(state(),'tower'));
  assert.ok(api.place('stables',23,27).ok);
  const after=routeEstimate(state(),armory,find(state(),'tower'));
  assert.ok(after.cart&&!before.cart);assert.ok(after.eta<before.eta,'carts are faster');
  api.recruit();
  quietSiege(api,state);
  assert.ok(state().archers.some(a=>a.quiver===CONFIG.castle.barracksQuiver),'barracks beside an armory fills reserve quivers');
  state().porters=[];depot.stock.ammo=0;
  const lone=state().structures.find(s=>s.type==='armory'&&s.x===33);
  run(api,5);
  assert.ok(depot.stock.ammo>=CONFIG.castle.adjacencyTransfer*4.5,'the adjacent armory fed the depot with no porter');
  assert.ok(lone.stock.ammo>=CONFIG.castle.supplies.armory.ammo-1e-6,'a non-adjacent armory transfers nothing');
});
