import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { keepDoor, W, N, graph, groundLayout, stairEntry } from './graph.js';
import { buildingAccess } from './logistics.js';
import { random } from '../rng.js';
import { isRubble, cityReserved } from './terrain.js';

const E = () => CONFIG.zombie.economy;
// A single habitable warehouse supplies the workshop, including an HQ warehouse.
export const constructionCost = (state, cost) => cost == null ? cost : cost *
  (state?.zombie?.city?.buildings.some(b => b.archetype === 'warehouse' && b.claimable && b.status === 'habitable')
    ? CONFIG.zombie.survival.city.functions.workshopCostFactor : 1);
const buildingSize = type => type==='farm'?E().farmSize:2;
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
  if(state.phase!=='live') return {ok:false,reason:'Live campaign only'};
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
  const cost=constructionCost(state,E().prices[type]), fail=reason=>({ok:false,reason,cost}), free=options?.starting===true;
  if(state.phase!=='live') return fail('Live campaign only');
  if(!isBuilding({type})) return fail('Choose a settlement building');
  if(!Number.isInteger(x)||!Number.isInteger(y)) return fail('Unbuildable ground');
  const k=state.zombie.keep,d=keepDoor(k),size=buildingSize(type);
  for(let dy=0;dy<size;dy++) for(let dx=0;dx<size;dx++) if(isRubble(state,x+dx,y+dy)) return fail('Rubble: clear it first');
  for(let dy=0;dy<size;dy++) for(let dx=0;dx<size;dx++) {
    const a=x+dx,b=y+dy;
    if(a<0||b<0||a>=W||b>=W||(state.zombie.map??ZOMBIE_MAP).map[b][a]!=='.'||cityReserved(state,a,b)||
      a>=k.x&&a<k.x+k.w&&b>=k.y&&b<k.y+k.h||a===d.x&&b===d.y||
      state.zombie.structures.some(s=>s.x===a&&s.y===b)) return fail(`Building needs ${size===2?'four':size*size} clear ground tiles outside the keep and door`);
  }
  const dir=options?.dir??'n';
  if(type==='house') {
    if(!['n','e','s','w'].includes(dir)) return fail('Choose a ladder direction');
    const corner=ladderCorner(x,y,dir);
    if(stairEntry(groundLayout(state),corner.y*W+corner.x,dir,CONFIG.zombie.wallHeight)===null) return fail('Ladder entrance needs clear ground outside the house');
  }
  return !free&&state.salvage<cost?fail('Not enough salvage'):{ok:true,cost,dir,free};
}
// `starting` places a free settlement building: nothing is charged, and its
// investment ledger is zero, so demolition refunds nothing. `cost` still
// prices repairs and rebuilding like any other building.
export function placeBuilding(state,type,x,y,options) {
  const check=previewBuilding(state,type,x,y,options); if(!check.ok) return check;
  const building=state.nextId++,hp=E().hp[type],size=buildingSize(type),tileCount=size*size;
  const ladder=type==='house'?ladderCorner(x,y,check.dir):null;
  for(let dy=0;dy<size;dy++) for(let dx=0;dx<size;dx++) state.zombie.structures.push({
    id:state.nextId++,building,type,x:x+dx,y:y+dy,hp,maxHp:hp,cost:check.cost/tileCount,destroyed:false,rubble:false,
    invest:[check.free?{prep:0,salvage:0}:{prep:state.siegeIndex,salvage:check.cost/tileCount}],
    ...(type==='farm'?{crop:1}:{}),...(type==='house'?{ladder:x+dx===ladder.x&&y+dy===ladder.y,...(x+dx===ladder.x&&y+dy===ladder.y?{dir:check.dir}:{})}:{}),
    ...(type==='granary'&&dx===0&&dy===0?{food:0}:{})});
  if(!check.free) state.salvage-=check.cost;
  const placed=state.zombie.structures.slice(-tileCount);
  return {ok:true,id:(type==='house'?placed.find(s=>s.ladder):placed[0]).id,building,cost:check.free?0:check.cost};
}

// ---- Starting settlement (DESIGN_DECISIONS 2026-12-19) ----
// Gap in tiles between two rectangles (0 = touching or overlapping).
const gap=(a,b)=>Math.max(0,a.x-(b.x+b.w),b.x-(a.x+a.w),a.y-(b.y+b.h),b.y-(a.y+a.h));
// Its own generator, salted from the seed, so state.rng (encounters, battle
// randomness) is untouched and older seeds play exactly as before.
const SETTLEMENT_SALT=0x5e771e;
function shuffled(list,rng) {
  for(let i=list.length-1;i>0;i--) {const j=Math.floor(random(rng)*(i+1));[list[i],list[j]]=[list[j],list[i]];}
  return list;
}
// The one-tile ring keeps room for future walls after any rubble is cleared;
// nothing is wedged against a rock, a forest, an entry or the map edge.
function ringClear(state,x,y,size) {
  const k=state.zombie.keep,d=keepDoor(k);
  for(let b=y-1;b<=y+size;b++) for(let a=x-1;a<=x+size;a++) {
    if(a<0||b<0||a>=W||b>=W||ZOMBIE_MAP.map[b][a]!=='.'||a>=k.x&&a<k.x+k.w&&b>=k.y&&b<k.y+k.h||a===d.x&&b===d.y) return false;
    if(a>=x&&a<x+size&&b>=y&&b<y+size&&isRubble(state,a,b)) return false;
    if(state.zombie.structures.some(s=>s.x===a&&s.y===b)) return false;
  }
  return true;
}
function tryStarting(state,type,x,y,dir) {
  const z=state.zombie,count=z.structures.length,nextId=state.nextId;
  const result=placeBuilding(state,type,x,y,{dir,starting:true});
  if(!result.ok) return null;
  z.structureRevision++;
  if(buildingAccess(state,z.structures.slice(count))[0]) return result;
  z.structures.length=count;state.nextId=nextId;z.structureRevision++;
  return null;
}
/** One complete House and Farm around the keep, chosen from `seed`. The
 * distance is drawn first, evenly over the range, then a site at that
 * distance: outer rings hold more tiles, and drawing sites directly would
 * favour the edge of the range. A range with no valid site widens by
 * `expandStep` up to `maxRange`; a building still without one is left out
 * rather than placed badly. Returns the placed building ids by type. */
export function placeStartingSettlement(state,seed) {
  const cfg=E().startingSettlement,k=state.zombie.keep,rng={seed:(seed^SETTLEMENT_SALT)>>>0},placed={},sites=[];
  for(const type of ['house','farm']) {
    const {min}=cfg[type],size=buildingSize(type);let found=null,tried=min-1;
    for(let max=cfg[type].max;!found&&max<=Math.max(cfg[type].max,cfg.maxRange);max+=cfg.expandStep) {
      const rings=new Map();
      for(let y=0;y<=W-size;y++) for(let x=0;x<=W-size;x++) {
        const box={x,y,w:size,h:size},d=gap(box,k);
        if(d>tried&&d<=max&&sites.every(s=>gap(box,s)>=cfg.clearance)&&ringClear(state,x,y,size)) rings.set(d,[...(rings.get(d)??[]),box]);
      }
      tried=Math.max(tried,max);
      search: for(const d of shuffled([...rings.keys()].sort((a,b)=>a-b),rng)) for(const box of shuffled(rings.get(d),rng)) {
        for(const dir of type==='house'?shuffled(['n','e','s','w'],rng):['n']) if((found=tryStarting(state,type,box.x,box.y,dir))) {sites.push(box);break search;}
      }
    }
    if(found) placed[type]=found.building;
  }
  return placed;
}
export function damageBuilding(state,s,damage) {
  const hp=Math.max(0,s.hp-damage);
  for(const p of buildingPieces(state,s)) {
    if(hp<p.hp) p.damagedAt=state.time;
    p.hp=hp;
  }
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
  if(state.phase!=='live'||s?.type!=='farm') return {ok:false,reason:'Choose a farm in a live campaign'};
  const pieces=buildingPieces(state,s),missing=1-pieces.reduce((sum,p)=>sum+p.crop,0)/pieces.length;
  const cost=Math.ceil(E().replantCost*missing-1e-9);
  if(state.salvage<cost) return {ok:false,reason:'Not enough salvage',cost};
  state.salvage-=cost;
  for(const p of pieces) {p.crop=1;p.hp=p.maxHp;p.destroyed=false;p.burning=0;delete p.exposure;delete p.burnedFor;delete p.spread;}
  return {ok:true,cost};
}
