import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { CASTLE_MAP, CASTLE_SIZE } from '../src/data/castle/map.js';
import { isWalkable, structureAt } from '../src/sim/grid.js';
import { terrainSpeed } from '../src/sim/castle/modifiers.js';
import { stageFor } from '../src/data/stages.js';
import { castleGame, standardCastle, playSiege } from './castle-helpers.js';

test('the curated Castle Builder map is a fixed 64x64 square with every approach connected to the centre', () => {
  const {state}=castleGame(),map=stageFor(state).map.map;
  assert.equal(map.length,CASTLE_SIZE);
  assert.ok(map.every(row=>row.length===CASTLE_SIZE));
  assert.ok(map.every(row=>/^[.hT#WBFS]+$/.test(row)),'only known glyphs');
  assert.equal(state.stageId,'frontier');assert.ok(state.castle);assert.equal(stageFor(state).id,'castle');
  // Deterministic: two games share one map, unlike Frontier's seeded generator.
  assert.deepEqual(stageFor(castleGame().state).map.map,map);
  const zone=CASTLE_MAP.zone,centre={x:zone.x+zone.w/2|0,y:zone.y+zone.h/2|0};
  const seen=new Set([`${centre.x},${centre.y}`]),queue=[centre];
  for(let i=0;i<queue.length;i++) for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
    const x=queue[i].x+dx,y=queue[i].y+dy,k=`${x},${y}`;
    if(seen.has(k)||!isWalkable(x,y,state)) continue;seen.add(k);queue.push({x,y});
  }
  for(const spawn of CASTLE_MAP.spawns) assert.ok(seen.has(`${spawn.x},${spawn.y}`),`${spawn.name} reaches the centre`);
  const edges=new Set(CASTLE_MAP.spawns.map(p=>p.x===0?'W':p.x===63?'E':p.y===0?'N':'S'));
  assert.deepEqual([...edges].sort(),['E','N','S','W'],'exposed from all four sides');
  assert.ok(map.some(row=>row.includes('W'))&&map.some(row=>row.includes('B'))&&map.some(row=>row.includes('F')),'river, bridge and ford');
  assert.ok(map.some(row=>row.includes('h'))&&map.some(row=>row.includes('#')),'hills and obstacles');
  let open=0;for(let y=zone.y;y<zone.y+zone.h;y++) for(let x=zone.x;x<zone.x+zone.w;x++) if('.h'.includes(map[y][x])) open++;
  assert.equal(open,zone.w*zone.h,'the central zone is fully buildable');
});

test('the keep is placed first, only inside the central zone, once, and is permanent', () => {
  const {api,state}=castleGame();
  assert.equal(state.structures.length,0);
  assert.equal(api.place('house',30,30).reason,'Place the keep first');
  assert.equal(api.place('wall',30,30).reason,'Place the keep first');
  assert.equal(api.canStart().ok,false);
  assert.match(api.place('keep',5,5).reason,/central construction zone/);
  assert.match(api.place('keep',39,39).reason,/central construction zone/,'footprint must fit inside');
  const placed=api.place('keep',30,30);
  assert.ok(placed.ok);assert.equal(placed.structure.hp,CONFIG.castle.keep.hp);
  assert.match(api.place('keep',26,26).reason,/already placed/);
  assert.match(api.demolish(31,31).reason,/permanent/);
  assert.deepEqual(state.castle.roster,{footmen:2,archers:2,cavalry:0},'the keep brings its household guard');
  assert.equal(api.canStart().ok,true);
});

test('settlement buildings occupy real footprints and respect terrain, roads, collisions and street access', () => {
  const {api,state}=castleGame();
  api.place('keep',30,30);
  const gold=state.gold;
  assert.ok(api.place('house',26,26).ok);
  assert.equal(state.gold,gold-CONFIG.castle.buildings.house);
  assert.match(api.place('armory',27,27).reason,/occupies/,'overlap refused');
  assert.match(api.place('house',31,31).reason,/occupies/,'keep footprint refused');
  assert.match(api.place('farm',12,12).reason,/open, flat land/,'farms refuse highland');
  assert.ok(api.place('house',12,12).ok,'houses may stand on highland');
  assert.match(api.place('house',30,15).reason,/road/,'old roads must be cleared first');
  assert.match(api.place('house',24,10).reason,/rock|open ground/);
  assert.match(api.place('house',31,0).reason,/entry/,'map entries stay clear');
  // Boxing a house in with walls and houses is refused: every building keeps a door.
  const {api:a2,state:s2}=castleGame();
  a2.place('keep',30,30);a2.place('house',26,26);
  for(const [x,y] of [[25,26],[25,27],[28,26],[28,27],[26,25],[27,25]]) a2.place('wall',x,y);
  assert.match(a2.place('house',26,28).reason,/door/);
  assert.equal(structureAt(s2,26,28),null);
});

test('roads are real movement surfaces; walls dragged across a road become gates', () => {
  const {api,state}=castleGame();
  api.place('keep',30,30);
  assert.equal(terrainSpeed(state,20,20),1);
  const line=api.placeLine('paved',18,20,22,20);
  assert.ok(line.ok);assert.equal(line.placed,5);
  assert.equal(state.castle.roads['20,20'],'paved');
  assert.ok(terrainSpeed(state,20,20)>terrainSpeed(state,20,21));
  assert.ok(terrainSpeed(state,20,20,true)<terrainSpeed(state,20,20),'enemies gain less from roads');
  assert.ok(api.place('clearroad',20,20).ok);assert.equal(state.castle.roads['20,20'],undefined);
  const wall=api.placeLine('wall',26,24,34,24);
  assert.equal(wall.results.find(r=>r.x===30).type,'gate','the north road keeps a gate');
  assert.equal(structureAt(state,30,24).type,'gate');
  assert.equal(structureAt(state,29,24).type,'wall');
  assert.equal(state.castle.roads['30,24'],'dirt','the road runs under its gate');
  // Ford and bridge tiles cannot be paved; water and rock cannot be walked.
  assert.equal(api.place('dirt',46,50).ok,false);
});

test('castle saves round-trip through JSON and restore an identical preparation state', () => {
  const {game,api}=castleGame();
  standardCastle(api);
  api.placeLine('dirt',29,33,29,36);
  const before=structuredClone(game.state);
  const text=api.saveCastle();
  assert.equal(typeof text,'string');
  const restored=createGame({stage:'castle'});
  assert.ok(restored.api.loadCastle(text).ok);
  const after=restored.state;
  assert.equal(after.gold,before.gold);assert.equal(after.siegeIndex,before.siegeIndex);
  assert.deepEqual(after.castle.roads,before.castle.roads);
  assert.deepEqual(after.castle.roster,before.castle.roster);
  assert.deepEqual(after.structures.map(s=>[s.id,s.type,s.x,s.y,s.hp]),before.structures.map(s=>[s.id,s.type,s.x,s.y,s.hp]));
  assert.equal(restored.api.loadCastle('{"version":99}').ok,false);
  api.startSiege();
  assert.throws(()=>api.saveCastle(),/between sieges/);
});

test('the same castle persists from siege to siege with damage, survivors, income and progression', () => {
  const {api,game}=castleGame(),state=()=>game.state;
  standardCastle(api);
  const layout=state().structures.map(s=>`${s.id}@${s.x},${s.y}`).sort();
  const result=playSiege(api,state);
  assert.equal(result.result,'victory');
  const goldBefore=state().gold;
  const rosterBefore={...state().castle.rosterBefore};
  const damaged=state().structures.filter(s=>!s.destroyed&&s.hp<s.maxHp).map(s=>[s.id,s.hp]);
  assert.ok(api.continueCampaign());
  assert.equal(state().phase,'prep');assert.equal(state().siegeIndex,2);
  assert.equal(state().gold,goldBefore+result.payout,'income is paid between sieges');
  assert.ok(result.payout>=CONFIG.castle.income.base);
  assert.deepEqual(state().structures.map(s=>`${s.id}@${s.x},${s.y}`).sort(),layout,'every building keeps its position');
  for(const [id,hp] of damaged) assert.equal(state().structures.find(s=>s.id===id).hp,hp,'damage carries over until repaired');
  assert.equal(state().castle.skillPoints,1);
  assert.equal(state().castle.history.length,1);
  const r=state().castle.roster;
  for(const k of ['footmen','archers','cavalry']) assert.equal(r[k],rosterBefore[k]-result.losses[k],`${k} survivors persist`);
  assert.equal(state().scoutReport.siegeIndex,2);
  // Sieges keep coming after the authored three.
  assert.ok(api.castleSiege(4).groups.length>0);
  assert.ok(api.castleSiege(4).groups.reduce((n,g)=>n+g.count,0)>api.castleSiege(3).groups.reduce((n,g)=>n+g.count,0));
});

test('three authored sieges escalate in size, fronts and brutes', () => {
  const {api}=castleGame();
  const size=i=>api.castleSiege(i).groups.reduce((n,g)=>n+g.count,0),lanes=i=>new Set(api.castleSiege(i).groups.map(g=>g.lane)).size;
  assert.ok(size(1)<size(2)&&size(2)<size(3));
  assert.ok(lanes(1)>=2&&lanes(2)>lanes(1)&&lanes(3)>=lanes(2));
  const brutes=i=>api.castleSiege(i).groups.filter(g=>g.type==='boss').length;
  assert.deepEqual([brutes(1),brutes(2),brutes(3)],[0,1,2]);
});

test('Canyon and Frontier keep their own prices, tiles and rules', () => {
  const canyon=createGame();
  assert.equal(canyon.state.castle,undefined);assert.equal(canyon.api.price('wall'),20);assert.equal(canyon.api.price('tower'),120);
  assert.equal(canyon.state.structures.filter(s=>s.type==='keep').length,1);
  const frontier=createGame({stage:'frontier'});
  assert.equal(frontier.api.price('wall'),CONFIG.structures.wall.cost);
  assert.equal(stageFor(frontier.state).id,'frontier');
  const {api}=castleGame();
  assert.equal(api.price('wall'),CONFIG.castle.prices.wall);
});
