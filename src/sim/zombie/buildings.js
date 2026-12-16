import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { W, N, graph, groundLayout, stairEntry } from './graph.js';

const E = () => CONFIG.zombie.economy;
export const isBuilding = s => ['house','farm','granary'].includes(s?.type);
export const standing = s => !s.destroyed && s.hp > 0;
export const buildingPieces = (state,s) => s.building == null ? [s] : state.zombie.structures.filter(p=>p.building===s.building);
export function buildings(state,type) {
  const seen=new Set();
  return state.zombie.structures.filter(s=>isBuilding(s)&&(!type||s.type===type)&&!seen.has(s.building)&&seen.add(s.building));
}
// Clockwise exterior corners keep every ladder direction outside the 2x2
// footprint, including when an existing house is rotated.
function ladderCorner(x,y,dir) {
  return {n:{x,y},e:{x:x+1,y},s:{x:x+1,y:y+1},w:{x,y:y+1}}[dir];
}
export function rotateHouseLadder(state,s,dir) {
  if(state.phase!=='prep') return {ok:false,reason:'Preparation only'};
  if(s?.type!=='house'||!standing(s)||!s.ladder) return {ok:false,reason:'Choose an intact house ladder'};
  if(!['n','e','s','w'].includes(dir)) return {ok:false,reason:'Choose a ladder direction'};
  const pieces=buildingPieces(state,s),corner=ladderCorner(Math.min(...pieces.map(p=>p.x)),Math.min(...pieces.map(p=>p.y)),dir);
  const ladder=pieces.find(p=>p.x===corner.x&&p.y===corner.y);
  if(!ladder||stairEntry(graph(state),ladder.y*W+ladder.x,dir,CONFIG.zombie.wallHeight)===null) return {ok:false,reason:'Ladder entrance needs walkable ground or a deck exactly one level lower'};
  for(const p of pieces) {p.ladder=p===ladder;delete p.dir;}
  ladder.dir=dir;
  return {ok:true,dir,id:ladder.id};
}
export function previewBuilding(state,type,x,y,options={}) {
  const cost=E().prices[type], fail=reason=>({ok:false,reason,cost});
  if(state.phase!=='prep') return fail('Preparation only');
  if(!isBuilding({type})) return fail('Choose a settlement building');
  if(!Number.isInteger(x)||!Number.isInteger(y)) return fail('Unbuildable ground');
  const k=state.zombie.keep,d=CONFIG.zombie.keepDoor;
  for(let dy=0;dy<2;dy++) for(let dx=0;dx<2;dx++) {
    const a=x+dx,b=y+dy;
    if(a<0||b<0||a>=W||b>=W||ZOMBIE_MAP.map[b][a]!=='.'||
      a>=k.x&&a<k.x+k.w&&b>=k.y&&b<k.y+k.h||a===d.x&&b===d.y||
      state.zombie.structures.some(s=>s.x===a&&s.y===b)) return fail('Building needs four clear ground tiles outside the keep and door');
  }
  const dir=options?.dir??'n';
  if(type==='house') {
    if(!['n','e','s','w'].includes(dir)) return fail('Choose a ladder direction');
    const corner=ladderCorner(x,y,dir);
    if(stairEntry(groundLayout(state),corner.y*W+corner.x,dir,CONFIG.zombie.wallHeight)===null) return fail('Ladder entrance needs clear ground outside the house');
  }
  return state.salvage<cost?fail('Not enough salvage'):{ok:true,cost,dir};
}
export function placeBuilding(state,type,x,y,options) {
  const check=previewBuilding(state,type,x,y,options); if(!check.ok) return check;
  const building=state.nextId++,hp=E().hp[type];
  const ladder=type==='house'?ladderCorner(x,y,check.dir):null;
  for(let dy=0;dy<2;dy++) for(let dx=0;dx<2;dx++) state.zombie.structures.push({
    id:state.nextId++,building,type,x:x+dx,y:y+dy,hp,maxHp:hp,cost:check.cost/4,destroyed:false,rubble:false,
    invest:[{prep:state.siegeIndex,salvage:check.cost/4}],
    ...(type==='farm'?{crop:1}:{}),...(type==='house'?{ladder:x+dx===ladder.x&&y+dy===ladder.y,...(x+dx===ladder.x&&y+dy===ladder.y?{dir:check.dir}:{})}:{}),
    ...(type==='granary'&&dx===0&&dy===0?{food:0}:{})});
  state.salvage-=check.cost;
  const placed=state.zombie.structures.slice(-4);
  return {ok:true,id:(type==='house'?placed.find(s=>s.ladder):placed[0]).id,building,cost:check.cost};
}
export function damageBuilding(state,s,damage) {
  const hp=Math.max(0,s.hp-damage);
  for(const p of buildingPieces(state,s)) p.hp=hp;
  return hp;
}
export function collapseBuilding(state,s) {
  const pieces=buildingPieces(state,s);
  for(const p of pieces) {p.hp=0;p.destroyed=true;p.rubble=false;p.burning=0;if(p.type==='farm') p.crop=0;if(p.food!==undefined) p.food*=1-E().lossOnDestroyed;}
  return pieces.map(p=>p.y*W+p.x);
}
export function burnFarmTile(state,s) {
  if(s.type!=='farm'||!standing(s)||s.crop===0) return;
  s.crop=0;
  if(buildingPieces(state,s).every(p=>p.crop===0)) {collapseBuilding(state,s);state.zombie.structureRevision++;}
}
const farmCache=new WeakMap();
export function trampleFarms(state,dt) {
  const z=state.zombie;
  let cached=farmCache.get(z);
  if(!cached||cached.revision!==z.structureRevision) {
    const tiles=new Array(N),groups=new Map();
    for(const s of z.structures) if(s.type==='farm'&&standing(s)) {
      tiles[s.y*W+s.x]=s;
      const group=groups.get(s.building)??[];group.push(s);groups.set(s.building,group);
    }
    cached={revision:z.structureRevision,tiles,groups};farmCache.set(z,cached);
  }
  if(!cached.groups.size) return;
  let burningPieces=null;
  for(const u of z.zombies) if(u.hp>0&&u.layer===0) {
    const s=cached.tiles[Math.floor(u.y)*W+Math.floor(u.x)];if(!s||!standing(s)) continue;
    const crop=s.crop;
    s.crop=Math.max(0,crop-E().tramplePerSecond*(u.kind==='brute'?E().bruteTrample:1)*dt);
    if(u.burning>0 && !(s.burning>0)) {
      burningPieces??=z.structures.filter(p=>p.burning>0&&standing(p)).length;
      if(burningPieces<CONFIG.zombie.fire.maxBurningPieces) {s.burning=CONFIG.zombie.fire.pieceSeconds;s.burnedFor=0;s.spread=false;burningPieces++;burnFarmTile(state,s);}
    }
    if(crop>0&&s.crop===0&&standing(s)&&cached.groups.get(s.building).every(p=>p.crop===0)) {collapseBuilding(state,s);z.structureRevision++;}
  }
}
export function replant(state,s) {
  if(state.phase!=='prep'||s?.type!=='farm') return {ok:false,reason:'Choose a farm in preparation'};
  const pieces=buildingPieces(state,s),missing=1-pieces.reduce((sum,p)=>sum+p.crop,0)/pieces.length;
  const cost=Math.ceil(E().replantCost*missing-1e-9);
  if(state.salvage<cost) return {ok:false,reason:'Not enough salvage',cost};
  state.salvage-=cost;
  for(const p of pieces) {p.crop=1;p.hp=p.maxHp;p.destroyed=false;p.burning=0;delete p.exposure;delete p.burnedFor;delete p.spread;}
  return {ok:true,cost};
}
