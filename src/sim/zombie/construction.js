import { CONFIG } from '../../config.js';
import { zombieApi, projection, finishConstruction } from './zombie.js';
import { W, N, isSpan, isGate } from './graph.js';
import { buildings, buildingPieces } from './buildings.js';
import { logistics, buildingAccess } from './logistics.js';

const rules = () => CONFIG.zombie.construction;
const fail = reason => ({ok:false,reason});
const priority = {high:0,normal:1,low:2};
const instant = state => zombieApi(()=>state,()=>{},()=>{});
const projections = new WeakMap();
const invalidateProjects = state => projections.delete(state.zombie);
// Copy only branches touched by placement. Never copy a battle snapshot/cache.
function layout(state) {
  const next={...state,phase:'prep',salvage:Number.MAX_SAFE_INTEGER,
    zombie:{...state.zombie,debug:undefined,structures:state.zombie.structures.map(s=>({...s})),
      archers:state.zombie.archers.map(a=>({...a})),civilians:state.zombie.civilians.map(c=>({...c})),projects:[]}};
  Object.defineProperty(next,projection,{value:true});
  return next;
}
export function workCapacity(state) {
  return rules().garrisonLabour + rules().civilianLabour * state.zombie.civilians.filter(c=>c.alive!==false&&c.job==='construction').length;
}
export function initializeConstruction(state) {
  state.zombie.projects=[];
  state.zombie.labour={preparation:state.siegeIndex,total:workCapacity(state),spent:0};
}
function execute(state,p,t) {
  const api=instant(state);
  return isSpan(p)?api.buildBridge(...p.ends.flatMap(t=>[t.x,t.y]),p.type):api.build(t.type??p.type,t.x,t.y,
    isGate(p)?new Set(p.tiles.map(t=>t.y*W+t.x)):{dir:t.dir??'n'});
}
function addProjected(state,p) {
  if(isSpan(p)) {
    // Re-create the whole span on the clone, including already finished tiles.
    state.zombie.structures=state.zombie.structures.filter(s=>s.project!==p.id);
    state.zombie.structureRevision++;
    execute(state,p,p.tiles[0]);
  } else for(const t of p.tiles) if(!t.done) execute(state,p,t);
}
function projectedLayout(state) {
  const z=state.zombie,cached=projections.get(z);
  if(cached&&cached.revision===z.structureRevision&&cached.siegeIndex===state.siegeIndex&&cached.rampRevision===z.rampRevision) {
    cached.next.nextId=Math.max(cached.next.nextId,state.nextId);
    return cached.next;
  }
  const next=projectedState(state);
  projections.set(z,{revision:z.structureRevision,rampRevision:z.rampRevision,siegeIndex:state.siegeIndex,next});
  return next;
}
export function projectedState(state) {
  // Public views retain fresh ids and non-layout branches, and never expose
  // the incrementally appended placement cache to callers.
  const next=layout(state);
  for(const p of state.zombie.projects??[]) addProjected(next,p);
  return next;
}
function coordinates(x0,y0,x1,y1) {
  if(![x0,y0,x1,y1].every(n=>Number.isInteger(n)&&n>=0&&n<W)) return null;
  const out=[{x:x0,y:y0}];let x=x0,y=y0;
  while(x!==x1) {x+=Math.sign(x1-x);out.push({x,y});}
  while(y!==y1) {y+=Math.sign(y1-y);out.push({x,y});}
  return out;
}
function makePlan(state,type,coords,options={},base) {
  if(state.phase!=='prep') return fail('Preparation only');
  if(!Object.hasOwn(rules().work,type)||!coords?.length) return fail('Invalid project');
  const api=instant(base),tiles=[],rejected=[];
  let ends;
  if(isSpan({type})) {
    ends=[coords[0],coords.at(-1)];
    const check=api.previewBridge(...ends.flatMap(t=>[t.x,t.y]),type);
    if(!check.ok) return check;
    for(const t of check.tiles) tiles.push({x:t.x,y:t.y,cost:t.cost,work:rules().work[type],progress:0,done:false});
  } else {
    const gateLine=isGate({type})?new Set(coords.map(t=>t.y*W+t.x)):null;
    for(const t of coords) {
      const check=api.build(type,t.x,t.y,gateLine??{dir:options.dir??'n'});
      if(check.ok) {const actual=base.zombie.structures.find(s=>s.id===check.id)?.type??type;
        tiles.push({x:t.x,y:t.y,type:actual,dir:options.dir??'n',cost:check.cost,work:rules().work[actual],progress:0,done:false});}
      else rejected.push({...t,reason:check.reason});
    }
  }
  if(!tiles.length) return {...fail(rejected[0]?.reason??'No valid tiles'),rejected};
  return {ok:true,project:{type,name:options.name??type,tiles,priority:'normal',status:'planned',salvage:tiles.reduce((n,t)=>n+t.cost,0),...(ends?{ends}: {})},rejected};
}
export function plan(state,type,x,y,options={}) { return planLine(state,type,x,y,x,y,options); }
export function planLine(state,type,x0,y0,x1,y1,options={}) {
  const base=projectedLayout(state),result=makePlan(state,type,coordinates(x0,y0,x1,y1),options??{},base);
  if(!result.ok) return result;
  const p=result.project;p.id=state.nextId++;state.zombie.projects.push(p);
  // Ordinary placement already appended its tiles while validating the plan.
  if(isSpan(p)) addProjected(base,p);
  return {ok:true,id:p.id,project:p,rejected:result.rejected};
}
function siteDistance(state,p,t) {
  const supply=logistics(state),dist=supply.stores[0].dist;
  let best=Infinity;
  const size=['farm','house','granary'].includes(p.type)?2:1;
  for(let dy=0;dy<size;dy++) for(let dx=0;dx<size;dx++) {
    const n=(t.y+dy)*W+t.x+dx;
    for(const m of [n,n%W>0?n-1:-1,n%W<W-1?n+1:-1,n-W,n+W])
      if(m>=0&&m<N&&supply.walk[m]) best=Math.min(best,dist[m]+(m===n?0:1));
  }
  return best;
}
function readyTile(state,p,t) {
  const distance=siteDistance(state,p,t);
  if(!Number.isFinite(distance)) return fail('Site unreachable from keep');
  const next=isSpan(p)?layout(state):{...state,salvage:Number.MAX_SAFE_INTEGER};
  if(isSpan(p)) {
    next.zombie.structures=next.zombie.structures.filter(s=>s.project!==p.id);
    next.zombie.structureRevision++;
  }
  const api=instant(next),check=isSpan(p)?api.previewBridge(...p.ends.flatMap(t=>[t.x,t.y]),p.type):
    api.preview(t.type??p.type,t.x,t.y,isGate(p)?new Set(p.tiles.map(t=>t.y*W+t.x)):{dir:t.dir??'n'});
  if(!check.ok) return fail(isSpan(p)?`Anchors missing or invalid: ${check.reason}`:check.reason);
  const cost=isSpan(p)?check.tiles.find(tile=>tile.x===t.x&&tile.y===t.y)?.cost:check.cost;
  if(cost!==t.cost) return fail('Placement cost changed; cancel and plan again');
  return {ok:true,distance,needed:t.work*(distance>rules().distantAfter?rules().distantFactor:1)};
}
export function spendLabour(state,{instantComplete=false}={}) {
  if(state.phase!=='prep') return fail('Preparation only');
  const z=state.zombie,l=z.labour;
  let completed=false;
  const unlimited=instantComplete||z.debug?.ignoreLabour;
  const ordered=[...z.projects].sort((a,b)=>priority[a.priority]-priority[b.priority]);
  // Each additional pass must finish a tile; dependencies cannot spin forever.
  const limit=ordered.reduce((n,p)=>n+p.tiles.filter(t=>!t.done).length,0)+1;
  for(let pass=0;pass<limit;pass++) {
  let completedThisPass=false;
  for(const p of ordered) {
    if(p.status!=='approved') continue;
    for(const t of p.tiles) {
      if(t.done) continue;
      const check=readyTile(state,p,t);t.waiting=check.ok?null:check.reason;
      if(!check.ok) continue;
      const needed=Math.max(t.progress,check.needed),amount=unlimited?needed-t.progress:Math.min(needed-t.progress,Math.max(0,l.total-l.spent));
      t.progress+=amount;if(!unlimited) l.spent+=amount;
      if(t.progress+1e-9<needed) continue;
      const next=layout(state);
      if(isSpan(p)) {next.zombie.structures=next.zombie.structures.filter(s=>s.project!==p.id);next.zombie.structureRevision++;}
      const before=new Set(next.zombie.structures.map(s=>s.id)),placed=execute(next,p,t);
      // Placement ran quietly on the isolated clone using the instant path. Copy
      // its result without charging again; conversions retain their old cost.
      const pieces=isSpan(p)?next.zombie.structures.filter(s=>s.type===p.type&&!before.has(s.id)&&s.x===t.x&&s.y===t.y):
        next.zombie.structures.filter(s=>!before.has(s.id)||s.id===placed.id);
      if(!pieces.length) continue;
      // A replacing placement (a gate cut into a wall) removes the old piece
      // on the clone: remove it here too, or two pieces share the tile.
      const kept=new Set(next.zombie.structures.map(s=>s.id)),gone=new Set([...before].filter(id=>!kept.has(id)));
      if(gone.size) z.structures=z.structures.filter(s=>!gone.has(s.id));
      for(const s of pieces) {
        const existing=z.structures.findIndex(old=>old.id===s.id);
        const piece={...s,project:p.id,...(isSpan(p)?{span:p.id}:{})};
        if(existing>=0) z.structures[existing]=piece;else z.structures.push(piece);
      }
      state.nextId=Math.max(state.nextId,next.nextId);z.structureRevision++;z.postingRevision++;
      t.done=true;t.waiting=null;
      completed=true;
      completedThisPass=true;
    }
  }
  if(!completedThisPass||!unlimited&&l.spent>=l.total) break;
  }
  if(completed) {invalidateProjects(state);finishConstruction(state);}
  return {ok:true,left:Math.max(0,l.total-l.spent)};
}
export function refreshLabour(state,{newPreparation=false}={}) {
  const l=state.zombie.labour;
  if(newPreparation) Object.assign(l,{preparation:state.siegeIndex,spent:0});
  l.total=workCapacity(state);return spendLabour(state);
}
export function approve(state,id,{schedule=true}={}) {
  if(state.phase!=='prep') return fail('Preparation only');
  const p=state.zombie.projects.find(p=>p.id===id);
  if(!p||p.status!=='planned') return fail('Choose a planned project');
  const base=layout(state);
  for(const earlier of state.zombie.projects) {if(earlier===p) break;addProjected(base,earlier);}
  const result=approveOnLayout(state,p,base);
  if(result.ok&&schedule) spendLabour(state);
  return result;
}
function approveOnLayout(state,p,base) {
  const check=makePlan(state,p.type,isSpan(p)?p.ends:p.tiles,p.tiles[0],layout(base));
  if(!check.ok) return check;
  if(state.salvage<check.project.salvage) return fail('Not enough salvage');
  Object.assign(p,{tiles:check.project.tiles,salvage:check.project.salvage,status:'approved'});
  state.salvage-=p.salvage;invalidateProjects(state);return {ok:true,cost:p.salvage};
}
export function approveAll(state) {
  if(state.phase!=='prep') return fail('Preparation only');
  const approved=[],base=layout(state);
  for(const p of state.zombie.projects) {
    if(p.status==='planned'&&approveOnLayout(state,p,base).ok) approved.push(p.id);
    addProjected(base,p);
  }
  spendLabour(state);
  return {ok:true,approved};
}
export function cancel(state,id) {
  if(state.phase!=='prep') return fail('Preparation only');
  const p=state.zombie.projects.find(p=>p.id===id);if(!p) return fail('Choose a project');
  const refund=p.status==='approved'?p.tiles.filter(t=>!t.done).reduce((n,t)=>n+t.cost,0):0;
  state.salvage+=refund;state.zombie.projects.splice(state.zombie.projects.indexOf(p),1);invalidateProjects(state);return {ok:true,refund};
}
export function editProject(state,id,changes) {
  const p=state.zombie.projects.find(p=>p.id===id);
  if(state.phase!=='prep'||p?.status!=='planned') return fail('Choose a planned project');
  const base=layout(state);
  for(const earlier of state.zombie.projects) {if(earlier===p) break;addProjected(base,earlier);}
  const coords=changes.tiles??(isSpan(p)?p.ends:p.tiles),check=makePlan(state,p.type,coords,{...p.tiles[0],...changes},base);
  if(!check.ok) return check;
  Object.assign(p,check.project,{name:changes.name??p.name});invalidateProjects(state);return {ok:true};
}
export function setPriority(state,id,value) {
  const p=state.zombie.projects.find(p=>p.id===id);
  if(state.phase!=='prep'||!p||!Object.hasOwn(priority,value)) return fail('Choose a priority');
  p.priority=value;return spendLabour(state);
}
export function moveProject(state,id,direction) {
  const list=state.zombie.projects,i=list.findIndex(p=>p.id===id),delta=direction==='up'?-1:direction==='down'?1:0;
  if(state.phase!=='prep'||i<0||!delta) return fail('Choose up or down');
  const j=Math.max(0,Math.min(list.length-1,i+delta));[list[i],list[j]]=[list[j],list[i]];invalidateProjects(state);return spendLabour(state);
}
function forecastOne(state,p) {
  const pending=p.tiles.filter(t=>!t.done),checks=pending.map(t=>readyTile(state,p,t));
  const waiting=checks.find(c=>!c.ok)?.reason;
  let index=0;
  const workNeeded=p.tiles.reduce((n,t)=>n+(t.done?t.progress:Math.max(t.progress,checks[index++].needed??t.work)),0);
  return {id:p.id,tilesDone:p.tiles.length-pending.length,tilesTotal:p.tiles.length,
    workDone:p.tiles.reduce((n,t)=>n+t.progress,0),workNeeded,
    status:!pending.length?'complete':p.status==='planned'?'planned':waiting?`waiting: ${waiting}`:p.tiles.some(t=>t.progress>0)?'building':'approved'};
}
export function constructionForecast(state) {
  const next=layout(state);next.salvage=state.salvage;next.zombie.projects=structuredClone(state.zombie.projects);next.zombie.labour={...state.zombie.labour};
  approveAll(next);
  return state.zombie.projects.map(p=>({...forecastOne(state,p),finishesThisPreparation:next.zombie.projects.find(q=>q.id===p.id).tiles.every(t=>t.done)}));
}
function supplySummary(state) {
  return buildings(state).filter(s=>['farm','house'].includes(s.type)).map(s=>{
    const access=buildingAccess(state,buildingPieces(state,s))[0];
    return {building:s.building,type:s.type,steps:access?.distance??Infinity,factor:access?.access.factor??0,housing:access?.access.housing??0};
  });
}
export function logisticsPreview(state,candidate) {
  const base=projectedState(state),before=supplySummary(base),after=layout(base),api=instant(after);
  let check;
  if(candidate.mode!==undefined) check=api.setGateMode(candidate.id,candidate.mode);
  else check=api.build(candidate.type,candidate.x,candidate.y,candidate);
  return {ok:check.ok,reason:check.reason,before,after:supplySummary(after)};
}
export function validateConstruction(state,ids) {
  const z=state.zombie;
  if(z.projects===undefined&&z.labour===undefined) {initializeConstruction(state);return;}
  const l=z.labour,finite=n=>Number.isFinite(n)&&n>=0;
  if(!Array.isArray(z.projects)||!l||!Number.isSafeInteger(l.preparation)||l.preparation<1||l.preparation>state.siegeIndex||!Number.isSafeInteger(l.total)||!finite(l.spent)||l.total<rules().garrisonLabour||(l.total-rules().garrisonLabour)%rules().civilianLabour!==0) throw new Error('Invalid construction labour');
  for(const p of z.projects) {
    if(!Number.isSafeInteger(p.id)||p.id<=0||ids.has(p.id)||!Object.hasOwn(rules().work,p.type)||typeof p.name!=='string'||!Object.hasOwn(priority,p.priority)||!['planned','approved'].includes(p.status)||!Array.isArray(p.tiles)||!p.tiles.length||p.tiles.length>N||!finite(p.salvage)) throw new Error('Invalid construction project');
    ids.add(p.id);const seen=new Set();
    for(const t of p.tiles) {
      const key=t.y*W+t.x;
      const type=t.type??p.type,prices=CONFIG.zombie.prices,base=CONFIG.zombie.economy.prices[type]??prices[type];
      const costs={stairs:[prices.stairs-prices.wall],highstairs:[prices.highstairs-prices.highwall],
        highwall:[base,base-prices.wall],gate:[base,base-prices.wall],highgate:[base,base-prices.highwall,base-prices.gate],
        bridge:[base,base+CONFIG.zombie.bridgeLandingCost]}[type]??[base];
      if(!costs.includes(t.cost)) throw new Error('Invalid construction tile cost');
      if(![t.x,t.y].every(n=>Number.isInteger(n)&&n>=0&&n<W)||seen.has(key)||!finite(t.cost)||t.type!==undefined&&!(t.type===p.type||p.type==='stairs'&&t.type==='highstairs')||t.work!==rules().work[t.type??p.type]||!finite(t.progress)||t.progress>t.work*rules().distantFactor||typeof t.done!=='boolean'||t.done&&t.progress<t.work||p.status==='planned'&&(t.done||t.progress!==0)||t.dir!==undefined&&!['n','e','s','w'].includes(t.dir)||t.waiting!=null&&typeof t.waiting!=='string') throw new Error('Invalid construction tile');
      seen.add(key);
    }
    if(p.salvage!==p.tiles.reduce((n,t)=>n+t.cost,0)||isSpan(p)&&(!Array.isArray(p.ends)||p.ends.length!==2||p.ends.some(t=>![t.x,t.y].every(n=>Number.isInteger(n)&&n>=0&&n<W)))) throw new Error('Invalid construction cost or span');
  }
}
