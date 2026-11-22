import { CONFIG } from '../../config.js';
import { CASTLE_SIZE } from '../../data/castle/map.js';
import { isWalkable, blocksStructure, emit } from '../grid.js';
import { wallNetwork } from '../frontier/archers.js';
import { terrainSpeed } from './modifiers.js';

// Castle logistics. Porters move on a two-layer graph: ground tiles (gates and
// the keep are friendly-passable) and battlement nodes. Layers join only at
// real access points — towers, gate-flanking walls, walls touching the keep,
// and built stairs — so nobody teleports between disconnected walls.
// Routes come from cached reverse-Dijkstra fields per destination; porters
// descend a field instead of re-planning every tick.
const W=CASTLE_SIZE,N=W*W,INF=Infinity;
const DIRS=[[1,0],[0,1],[-1,0],[0,-1]];
const alive=s=>s&&!s.destroyed&&s.hp>0;
const rules=()=>CONFIG.castle;
export const SUPPLIERS=['keep','armory','blacksmith','depot'];
export const PRODUCERS=['keep','armory','blacksmith'];
export const CONSUMERS=['tower','stairs','gate','oil','depot'];
export const RESOURCES=['ammo','repair'];

export function capacity(structure,resource) {
  const table=rules().supplies[structure.type];
  if(!table) return 0;
  if(structure.type==='gate'&&!structure.murderHoles) return 0;
  if(structure.variant==='watch'&&resource==='ammo') return rules().watchtower.ammo;
  // A settlement-economy keep is the early game's main defense: larger reserve.
  if(structure.type==='keep'&&structure.reserveAmmo&&resource==='ammo') return structure.reserveAmmo;
  return table[resource]??0;
}
export function ensureStock(structure) {
  structure.stock??={};
  for(const r of RESOURCES) structure.stock[r]=Math.min(capacity(structure,r),structure.stock[r]??0);
  return structure.stock;
}
const requestLevel=(s,r)=>s.type==='depot'?capacity(s,r)*.5:(rules().supplies[s.type]?.request??capacity(s,r)*.5);

// ---------- Navigation graph ----------
export function navGraph(state) {
  const revision=state.flowRevision??0,cache=state.castleNav;
  if(cache&&cache.revision===revision) return cache;
  const occupant=new Array(N).fill(null);
  for(const s of state.structures) if(alive(s)) for(let y=s.y;y<s.y+s.h;y++) for(let x=s.x;x<s.x+s.w;x++) if(x>=0&&y>=0&&x<W&&y<W) occupant[y*W+x]=s;
  const walk=new Uint8Array(N),cost=new Float64Array(N).fill(INF);
  for(let y=0;y<W;y++) for(let x=0;x<W;x++) {
    const i=y*W+x,s=occupant[i];
    if(!isWalkable(x,y,state)) continue;
    if(blocksStructure(s)&&!['gate','keep'].includes(s.type)) continue;
    walk[i]=1;
    cost[i]=1/terrainSpeed(state,x,y)+(s?.type==='lowwall'?rules().terrain.climbCost:0);
  }
  // Narrow streets: a ground tile with at most two open neighbours.
  const narrow=new Uint8Array(N);
  for(let i=0;i<N;i++) if(walk[i]) {
    const x=i%W,y=(i-x)/W;let open=0;
    for(const [dx,dy] of DIRS) {const nx=x+dx,ny=y+dy;if(nx>=0&&ny>=0&&nx<W&&ny<W&&walk[ny*W+nx]) open++;}
    if(open<=2) {narrow[i]=1;cost[i]+=rules().terrain.narrowCost;}
  }
  const nodes=wallNetwork(state),wall=new Map();
  for(const node of nodes) wall.set(node.y*W+node.x,node);
  return hidden(state,'castleNav',{revision,walk,cost,narrow,wall,nodes,occupant});
}
// Non-enumerable caches stay out of saves and structuredClone snapshots.
function hidden(state,key,value) {
  Object.defineProperty(state,key,{value,writable:true,configurable:true,enumerable:false});
  return value;
}

function neighbors(graph,node,out) {
  out.length=0;
  if(node<N) {
    const x=node%W,y=(node-x)/W;
    for(const [dx,dy] of DIRS) {const nx=x+dx,ny=y+dy;if(nx>=0&&ny>=0&&nx<W&&ny<W&&graph.walk[ny*W+nx]) out.push(ny*W+nx);}
    // Ground to battlement only from a node's real access tiles.
    for(const [dx,dy] of [[0,0],...DIRS]) {
      const nx=x+dx,ny=y+dy,w=graph.wall.get(ny*W+nx);
      if(w&&w.access&&w.groundAccess.some(p=>p.x===x&&p.y===y)) out.push(N+ny*W+nx);
    }
  } else {
    const w=graph.wall.get(node-N);
    for(const id of w.neighbors) {const [x,y]=id.split(',').map(Number);out.push(N+y*W+x);}
    if(w.access) for(const p of w.groundAccess) if(graph.walk[p.y*W+p.x]) out.push(p.y*W+p.x);
  }
  return out;
}

// Ground an enemy could reach within a few steps — walls and buildings stop
// it, so porters behind an intact curtain are not "in danger" from attackers
// outside. Refreshed with the field bucket during battle.
export function dangerMap(state) {
  const bucket=Math.floor((state.time??0)/rules().porters.fieldRefresh),cached=state.castleDanger;
  if(cached&&cached.bucket===bucket) return cached.map;
  const map=new Float64Array(N),r=rules().porters.dangerRadius,graph=navGraph(state);
  const open=i=>graph.walk[i]&&!(graph.occupant[i]&&['gate','keep'].includes(graph.occupant[i].type)&&blocksStructure(graph.occupant[i]));
  for(const e of state.enemies??[]) if(e.hp>0) {
    const start=Math.floor(e.y)*W+Math.floor(e.x);let frontier=[start];map[start]=1;const seen=new Set(frontier);
    for(let depth=0;depth<r&&frontier.length;depth++) {
      const next=[];
      for(const i of frontier) {const x=i%W,y=(i-x)/W;for(const [dx,dy] of DIRS) {const nx=x+dx,ny=y+dy,j=ny*W+nx;
        if(nx<0||ny<0||nx>=W||ny>=W||seen.has(j)||!open(j)) continue;seen.add(j);map[j]=1;next.push(j);}}
      frontier=next;
    }
  }
  hidden(state,'castleDanger',{bucket,map});
  return map;
}

function enterCost(graph,danger,node) {
  const p=rules().porters;
  if(node<N) return graph.cost[node]+(danger?danger[node]*p.dangerCost:0);
  return p.wallCost+(danger?danger[node-N]*p.wallDanger:0);
}
function transition(a,b) {return (a<N)!==(b<N)?rules().porters.stairCost:0;}

// Delivery points. Wall-mounted posts are served from the battlement only, so
// porters never walk outside the curtain to hand up supplies; repairs may also
// work from the ground beside the damaged piece.
export function goalsFor(state,structure,graph=navGraph(state),repair=false) {
  const goals=new Set(),wallNode=graph.wall.get(structure.y*W+structure.x);
  const wallMounted=['oil'].includes(structure.type)||(CONFIG.structures[structure.type]?.family==='wall'&&structure.type!=='gate');
  if(wallNode&&(wallMounted||structure.type==='tower')) goals.add(N+structure.y*W+structure.x);
  if(structure.type==='gate'||structure.type==='stairs') {if(graph.walk[structure.y*W+structure.x]) goals.add(structure.y*W+structure.x);}
  if(!(structure.type==='gate'||structure.type==='stairs')&&(repair||!wallNode||!(wallMounted||structure.type==='tower'))) {
    for(let x=structure.x-1;x<=structure.x+structure.w;x++) for(let y=structure.y-1;y<=structure.y+structure.h;y++) {
      const inside=x>=structure.x&&x<structure.x+structure.w&&y>=structure.y&&y<structure.y+structure.h;
      const corner=(x<structure.x||x>=structure.x+structure.w)&&(y<structure.y||y>=structure.y+structure.h);
      if(corner||x<0||y<0||x>=W||y>=W) continue;
      if((!inside||structure.type==='keep')&&graph.walk[y*W+x]) goals.add(y*W+x);
    }
  }
  return [...goals];
}

// Reverse Dijkstra: dist[n] = cheapest cost from n to any goal.
export function field(state,goals,{danger=null}={}) {
  const graph=navGraph(state),dist=new Float64Array(2*N).fill(INF),heap=[],scratch=[];
  const push=(d,n)=>{heap.push([d,n]);let i=heap.length-1;while(i>0){const p=(i-1)>>1;if(heap[p][0]<=d)break;[heap[p],heap[i]]=[heap[i],heap[p]];i=p;}};
  const pop=()=>{const top=heap[0],last=heap.pop();if(heap.length){heap[0]=last;let i=0;for(;;){const l=i*2+1,r=l+1;let m=i;if(l<heap.length&&heap[l][0]<heap[m][0])m=l;if(r<heap.length&&heap[r][0]<heap[m][0])m=r;if(m===i)break;[heap[m],heap[i]]=[heap[i],heap[m]];i=m;}}return top;};
  for(const g of goals) {dist[g]=0;push(0,g);}
  while(heap.length) {
    const [d,m]=pop();if(d!==dist[m]) continue;
    const step=enterCost(graph,danger,m);
    for(const n of neighbors(graph,m,scratch)) {
      const candidate=d+step+transition(n,m);
      if(candidate<dist[n]) {dist[n]=candidate;push(candidate,n);}
    }
  }
  return {dist,graph,danger};
}

function cachedField(state,structure,useDanger,repair=false) {
  const danger=useDanger&&state.phase==='siege'?dangerMap(state):null;
  const cache=state.castleFields?.revision===(state.flowRevision??0)?state.castleFields:hidden(state,'castleFields',{revision:state.flowRevision??0,entries:new Map()});
  const bucket=danger?Math.floor((state.time??0)/rules().porters.fieldRefresh):-1,key=`${structure.id}|${bucket}|${repair?'r':''}`;
  let entry=cache.entries.get(key);
  if(!entry) {
    entry=field(state,goalsFor(state,structure,navGraph(state),repair),{danger});
    cache.entries.set(key,entry);
    if(cache.entries.size>60) cache.entries.delete(cache.entries.keys().next().value);
  }
  return entry;
}

export const nodeOf=(unit)=>unit.node??((unit.layer===1?N:0)+Math.floor(unit.y)*W+Math.floor(unit.x));
const passable=(graph,n)=>n<N?!!graph.walk[n]:graph.wall.has(n-N);
const centerOf=n=>{const i=n%N,x=i%W;return {x:x+.5,y:(i-x)/W+.5};};

export { centerOf };
export function nextNode(f,node) {
  const scratch=[];let best=null,bestCost=INF;
  for(const n of neighbors(f.graph,node,scratch)) {
    const c=f.dist[n]+enterCost(f.graph,f.danger,n)+transition(node,n);
    if(c<bestCost) {bestCost=c;best=n;}
  }
  return f.dist[node]===0?null:best;
}

// Walks a field from a start node to its goal. Returns tiles and risk.
export function tracePath(f,start,limit=600) {
  const path=[start];let node=start,risk=0;
  if(!(f.dist[start]<INF)) return null;
  for(let i=0;i<limit&&f.dist[node]>0;i++) {
    node=nextNode(f,node);if(node===null) break;
    path.push(node);if(f.danger&&f.danger[node%N]) risk++;
  }
  return {nodes:path,risk,cost:f.dist[start]};
}

// ---------- Supply state ----------
export function adjacent(a,b,gap=rules().adjacencyGap) {
  if(!a||!b||a===b) return false;
  const dx=Math.max(a.x-(b.x+b.w),b.x-(a.x+a.w),0),dy=Math.max(a.y-(b.y+b.h),b.y-(a.y+a.h),0);
  return dx<=gap&&dy<=gap&&(dx===0||dy===0);
}
const living=(state,type)=>state.structures.filter(s=>s.type===type&&alive(s));

// Visible gameplay synergies between neighbouring buildings.
export function adjacencyBonuses(state,building) {
  const near=type=>living(state,type).some(s=>adjacent(building,s));
  const list=[];
  if(building.type==='armory'&&near('depot')) list.push('Feeds the adjacent depot directly (no porter trip)');
  if(building.type==='blacksmith'&&near('depot')) list.push('Feeds the adjacent depot with repair materials');
  if(building.type==='depot'&&near('armory')) list.push('Restocked directly by the adjacent armory');
  if(building.type==='depot'&&near('blacksmith')) list.push('Restocked directly by the adjacent blacksmith');
  if(['depot','armory','blacksmith'].includes(building.type)&&near('stables')) list.push('Stable carts: faster porters carrying larger loads');
  if(building.type==='stables'&&['depot','armory','blacksmith'].some(near)) list.push('Lends carts to the neighbouring supplier');
  if(building.type==='barracks'&&near('armory')) list.push('Archers start with full reserve quivers');
  if(building.type==='armory'&&near('barracks')) list.push('Barracks archers draw from this armory');
  if(['armory','depot'].includes(building.type)&&living(state,'stairs').some(s=>adjacent(building,s,3))) list.push('Close to wall stairs: short climbs to the battlements');
  return list;
}
const hasCart=(state,supplier)=>living(state,'stables').some(s=>adjacent(s,supplier));
const fastLoad=(state,supplier)=>supplier.type==='depot'?living(state,'armory').concat(living(state,'blacksmith')).some(s=>adjacent(s,supplier)):
  living(state,'depot').some(s=>adjacent(s,supplier));

export function porterTarget(state) {
  const p=rules().porters,civilians=(state.inhabitants??[]).filter(h=>h.hp>0).length||state.population||0;
  return Math.max(p.min,Math.min(p.max,Math.floor(civilians/p.perCivilians)));
}

function homeFor(state,index) {
  const homes=state.structures.filter(s=>alive(s)&&SUPPLIERS.includes(s.type)&&s.type!=='depot').concat(living(state,'depot'));
  return homes[index%Math.max(1,homes.length)]??state.structures.find(s=>s.type==='keep');
}

// Called at siege start: porters, stocks, prep-time stocking of consumers.
export function startLogistics(state) {
  const c=state.castle;
  c.requests={};c.repairJobs=[];c.supplyLog=[];
  c.dispatchClock=0;
  for(const s of state.structures) if(capacity(s,'ammo')||capacity(s,'repair')) ensureStock(s);
  // Prep stocking: a consumer starts full only if some supplier can reach it.
  for(const s of state.structures.filter(s=>alive(s)&&CONSUMERS.includes(s.type)&&s.type!=='depot')) {
    s.stock.ammo=reachableFrom(state,s)?capacity(s,'ammo'):0;
    s.supplyStatus=s.stock.ammo>0?'supplied':'cutoff';
  }
  for(const depot of living(state,'depot')) for(const r of RESOURCES) {
    const sources=state.structures.filter(s=>alive(s)&&PRODUCERS.includes(s.type)&&(s.stock?.[r]??0)>0);
    depot.stock[r]=sources.some(src=>routeEstimate(state,src,depot)?.reachable)?capacity(depot,r):0;
  }
  state.porters=[];
  const count=porterTarget(state);
  for(let i=0;i<count;i++) {
    const home=homeFor(state,i),spot=goalsFor(state,home)[i%Math.max(1,goalsFor(state,home).length)]??0,p=centerOf(spot);
    state.porters.push({id:`porter-${i+1}`,type:'porter',name:'Porter',x:p.x,y:p.y,layer:0,hp:rules().porters.hp,maxHp:rules().porters.hp,
      homeId:home?.id,status:'idle',job:null,wait:0,carrying:null,cart:false,wallNodeId:null});
  }
}

function reachableFrom(state,consumer) {
  const f=cachedField(state,consumer,false);
  return state.structures.some(s=>alive(s)&&SUPPLIERS.includes(s.type)&&(s.stock?.ammo??0)>0&&goalsFor(state,s).some(g=>f.dist[g]<INF));
}

export function routeEstimate(state,supplier,consumer,{danger=false,repair=false}={}) {
  const f=cachedField(state,consumer,danger,repair),starts=goalsFor(state,supplier,f.graph);
  let best=null;
  for(const s of starts) if(f.dist[s]<(best?.cost??INF)) best={start:s,cost:f.dist[s]};
  if(!best) return {reachable:false};
  const trace=tracePath(f,best.start),p=rules().porters,cart=hasCart(state,supplier);
  const speed=cart?p.cartSpeed:p.speed,load=fastLoad(state,supplier)?p.adjacentLoad:p.load;
  return {reachable:true,cost:best.cost,eta:best.cost/speed+load+p.unload,risk:trace?.risk??0,nodes:trace?.nodes??[],cart};
}

// ---------- Dispatcher ----------
const priorityRank=(state,request)=>{
  const mode=state.castle.priority??'balanced',type=request.consumer.type;
  if(request.kind==='repair') return mode==='repairs'?0:2;
  if(mode==='towers') return type==='tower'?0:1;
  if(mode==='walls') return ['oil','gate','stairs'].includes(type)?0:1;
  return 1;
};
function openRequests(state) {
  const list=[],busy=new Set((state.porters??[]).filter(p=>p.job).map(p=>`${p.job.consumerId}|${p.job.resource}`));
  for(const s of state.structures) {
    if(!alive(s)||!CONSUMERS.includes(s.type)) continue;
    for(const r of RESOURCES) {
      const cap=capacity(s,r);if(!cap||s.type!=='depot'&&r!=='ammo') continue;
      ensureStock(s);
      if(s.stock[r]>requestLevel(s,r)||busy.has(`${s.id}|${r}`)) continue;
      list.push({kind:'supply',consumer:s,resource:r,fill:s.stock[r]/cap});
    }
  }
  for(const job of state.castle.repairJobs) if(job.status==='waiting') {
    const target=state.structures.find(s=>s.id===job.structureId);
    if(alive(target)) list.push({kind:'repair',consumer:target,resource:'repair',fill:0,job});
    else job.status='cancelled';
  }
  list.sort((a,b)=>priorityRank(state,a)-priorityRank(state,b)||a.fill-b.fill||String(a.consumer.id).localeCompare(String(b.consumer.id)));
  return list;
}

function dispatch(state) {
  const c=state.castle,p=rules().porters,idle=(state.porters??[]).filter(x=>x.hp>0&&x.status==='idle');
  if(!idle.length) return;
  let assigned=0;
  for(const request of openRequests(state)) {
    if(assigned>=3||!idle.length) break;
    const batch=rules().supplies.batch[request.resource];
    const suppliers=state.structures.filter(s=>alive(s)&&s!==request.consumer&&SUPPLIERS.includes(s.type)&&
      (request.consumer.type!=='depot'||PRODUCERS.includes(s.type))&&
      ((s.stock?.[request.resource]??0)-(s.reserved?.[request.resource]??0))>=Math.min(batch,4));
    let best=null;
    for(const supplier of suppliers) {
      const estimate=routeEstimate(state,supplier,request.consumer,{danger:true,repair:request.kind==='repair'});
      if(!estimate.reachable) continue;
      const home=idle.filter(x=>x.homeId===supplier.id);
      const porter=home[0]??idle.slice().sort((a,b)=>Math.hypot(a.x-supplier.x,a.y-supplier.y)-Math.hypot(b.x-supplier.x,b.y-supplier.y))[0];
      const fetch=home.length?0:Math.hypot(porter.x-supplier.x,porter.y-supplier.y)*1.3/p.speed;
      const score=fetch+estimate.eta;
      if(!best||score<best.score) best={supplier,estimate,porter,score};
    }
    const key=`${request.consumer.id}|${request.resource}`;
    if(!best||best.estimate.risk>p.maxRisk) {
      c.requests[key]={status:'cutoff',reason:best?'No safe route — the destination is cut off by enemies':'No supplier can reach this destination',t:state.time};
      request.consumer.supplyStatus='cutoff';
      if(request.job) request.job.status=best?'waiting':'cutoff';
      continue;
    }
    const amount=Math.min(batch*(best.estimate.cart?p.cartBatch:1),best.supplier.stock[request.resource]-(best.supplier.reserved?.[request.resource]??0),
      request.kind==='repair'?batch:capacity(request.consumer,request.resource)-request.consumer.stock[request.resource]);
    if(amount<=0) continue;
    (best.supplier.reserved??={})[request.resource]=(best.supplier.reserved[request.resource]??0)+amount;
    best.porter.job={kind:request.kind,consumerId:request.consumer.id,supplierId:best.supplier.id,resource:request.resource,amount,jobId:request.job?.id??null};
    best.porter.status='toSupplier';best.porter.cart=best.estimate.cart;best.porter.wait=0;
    if(request.job) {request.job.status='enroute';request.job.porterId=best.porter.id;}
    c.requests[key]={status:'enroute',porterId:best.porter.id,eta:best.estimate.eta,t:state.time};
    request.consumer.supplyStatus='enroute';
    idle.splice(idle.indexOf(best.porter),1);assigned++;
    emit(state,'porterDispatched',{id:best.porter.id,structureId:request.consumer.id,resource:request.resource,x:best.porter.x,y:best.porter.y});
  }
}

// Porters commit to one graph edge at a time (porter.node -> porter.next), so
// a layer change happens exactly at an access point, never mid-wall.
function moveAlong(state,porter,target,dt,repair=false) {
  const f=cachedField(state,target,true,repair),graph=f.graph;
  porter.node=nodeOf(porter);
  if(porter.node>=N&&!passable(graph,porter.node)) porter.node-=N; // battlement fell beneath them
  if(porter.next!=null&&!passable(graph,porter.next)) porter.next=null;
  if(porter.next==null) {
    if(!(f.dist[porter.node]<INF)) return 'blocked';
    if(f.dist[porter.node]===0) {
      const c=centerOf(porter.node);
      if(Math.hypot(c.x-porter.x,c.y-porter.y)<.08) return 'arrived';
      porter.next=porter.node;
    } else {
      porter.next=nextNode(f,porter.node);
      if(porter.next===null) return 'arrived';
    }
  }
  return advance(state,porter,dt);
}

function advance(state,porter,dt) {
  const p=rules().porters,graph=navGraph(state),next=porter.next,point=centerOf(next);
  let speed=(porter.cart?p.cartSpeed:p.speed)*(next<N?terrainSpeed(state,Math.floor(point.x),Math.floor(point.y)):1);
  // Real congestion: narrow tiles slow porters who must squeeze past others.
  if(next<N&&graph.narrow[next]&&(state.porters??[]).some(o=>o!==porter&&o.hp>0&&Math.hypot(o.x-point.x,o.y-point.y)<.7)) speed*=p.congestion;
  const dx=point.x-porter.x,dy=point.y-porter.y,length=Math.hypot(dx,dy),move=Math.min(length,speed*dt);
  if(length>0) {porter.x+=dx/length*move;porter.y+=dy/length*move;}
  if(move>=length-1e-9) {
    porter.x=point.x;porter.y=point.y;porter.node=next;porter.next=null;
    porter.layer=next>=N?1:0;
    porter.wallNodeId=porter.layer===1?`${Math.floor(point.x)},${Math.floor(point.y)}`:null;
  }
  return 'moving';
}

function releaseReservation(state,porter) {
  const job=porter.job,supplier=state.structures.find(s=>s.id===job?.supplierId);
  if(supplier?.reserved&&porter.status==='toSupplier') supplier.reserved[job.resource]=Math.max(0,(supplier.reserved[job.resource]??0)-job.amount);
}
function finishJob(state,porter,status='idle') {
  const job=porter.job;
  if(job) {const key=`${job.consumerId}|${job.resource}`;if(state.castle.requests[key]?.porterId===porter.id) delete state.castle.requests[key];}
  porter.job=null;if(job?.kind==='repair'||job?.delivered) porter.carrying=null;porter.status=status==='idle'?'returning':status;porter.cart=false;
}

function stepPorter(state,porter,dt) {
  if(porter.hp<=0) {
    if(porter.status!=='dead') {
      if(porter.job) {releaseReservation(state,porter);const job=state.castle.repairJobs.find(j=>j.id===porter.job.jobId);if(job&&job.status!=='done') job.status='waiting';}
      porter.status='dead';porter.job=null;porter.carrying=null;
    }
    return;
  }
  const job=porter.job;
  if(porter.status==='idle') return;
  if(porter.status==='returning') {
    const home=state.structures.find(s=>s.id===porter.homeId&&alive(s))??state.structures.find(s=>s.type==='keep'&&alive(s));
    if(!home) return;
    const result=moveAlong(state,porter,home,dt);
    if(result==='arrived'||result==='blocked') {
      // Undelivered goods go back into the home store.
      if(porter.carrying&&capacity(home,porter.carrying.resource)) {ensureStock(home);home.stock[porter.carrying.resource]=Math.min(capacity(home,porter.carrying.resource),home.stock[porter.carrying.resource]+porter.carrying.amount);}
      porter.carrying=null;porter.status='idle';porter.homeId=home.id;
    }
    return;
  }
  const supplier=state.structures.find(s=>s.id===job.supplierId),consumer=state.structures.find(s=>s.id===job.consumerId);
  if(!alive(consumer)) {releaseReservation(state,porter);finishJob(state,porter);return;}
  if(porter.status==='toSupplier') {
    if(!alive(supplier)) {finishJob(state,porter);return;}
    const result=moveAlong(state,porter,supplier,dt);
    if(result==='blocked') {releaseReservation(state,porter);reportCutoff(state,consumer,job,'Porter cannot reach its supplier');finishJob(state,porter);return;}
    if(result==='arrived') {porter.status='loading';porter.wait=fastLoad(state,supplier)?rules().porters.adjacentLoad:rules().porters.load;}
    return;
  }
  if(porter.status==='loading') {
    porter.wait-=dt;if(porter.wait>0) return;
    supplier.reserved[job.resource]=Math.max(0,(supplier.reserved?.[job.resource]??0)-job.amount);
    const taken=Math.min(job.amount,supplier.stock[job.resource]??0);
    supplier.stock[job.resource]-=taken;porter.carrying={resource:job.resource,amount:taken};
    porter.status='delivering';porter.homeId=supplier.id;
    emit(state,'porterLoaded',{id:porter.id,structureId:supplier.id,x:porter.x,y:porter.y,resource:job.resource,amount:taken});
    return;
  }
  if(porter.status==='delivering') {
    const result=moveAlong(state,porter,consumer,dt,job.kind==='repair');
    if(result==='blocked') {reportCutoff(state,consumer,job,'Route closed — the destination is cut off');porter.status='returning';porter.job=null;return;}
    if(result==='arrived') {porter.status=job.kind==='repair'?'repairing':'unloading';porter.wait=rules().porters.unload;}
    return;
  }
  if(porter.status==='unloading') {
    porter.wait-=dt;if(porter.wait>0) return;
    ensureStock(consumer);
    const space=capacity(consumer,job.resource)-consumer.stock[job.resource],given=Math.min(space,porter.carrying?.amount??0);
    consumer.stock[job.resource]+=given;consumer.supplyStatus='supplied';consumer.outOfAmmo=false;
    porter.carrying.amount-=given;job.delivered=porter.carrying.amount<=1e-9;
    state.castle.supplyLog.push({t:state.time,porterId:porter.id,structureId:consumer.id,resource:job.resource,amount:given});
    if(state.castle.supplyLog.length>60) state.castle.supplyLog.shift();
    if(state.castle.stats) state.castle.stats.deliveries++;
    emit(state,'supplyDelivered',{id:porter.id,structureId:consumer.id,resource:job.resource,amount:given,x:porter.x,y:porter.y});
    finishJob(state,porter);return;
  }
  if(porter.status==='repairing') stepRepairJob(state,porter,consumer,dt);
}

function reportCutoff(state,consumer,job,reason) {
  state.castle.requests[`${consumer.id}|${job.resource}`]={status:'cutoff',reason,t:state.time};
  consumer.supplyStatus='cutoff';
  if(state.castle.stats) state.castle.stats.cutoffs++;
  const repair=state.castle.repairJobs.find(j=>j.id===job.jobId);if(repair) repair.status='waiting';
  emit(state,'supplyCutoff',{structureId:consumer.id,x:consumer.x,y:consumer.y,reason});
}

// Engineers repair only damage-free structures, as in the Frontier rule.
function stepRepairJob(state,porter,structure,dt) {
  const r=rules().repair,job=state.castle.repairJobs.find(j=>j.id===porter.job.jobId);
  if(!job) {finishJob(state,porter);return;}
  const since=state.time-(structure.lastEnemyDamageAt??-INF);
  if(since<r.damageFree) {job.status='blocked_attack';job.elapsed=0;return;}
  job.status='repairing';job.elapsed=(job.elapsed??0)+dt;
  const amount=Math.min(structure.maxHp*r.allowance-(structure.castleRepairUsed??0),structure.maxHp-structure.hp);
  const portion=Math.max(0,amount)*Math.min(1,dt/r.duration);
  structure.hp=Math.min(structure.maxHp,structure.hp+portion);structure.castleRepairUsed=(structure.castleRepairUsed??0)+portion;
  if(job.elapsed>=r.duration||structure.hp>=structure.maxHp-1e-6) {
    job.status='done';emit(state,'castleRepairDone',{structureId:structure.id,x:structure.x,y:structure.y});
    finishJob(state,porter);
  }
}

// Battlefield repair request, executed by an engineer-porter carrying materials.
export function requestRepair(state,x,y) {
  if(!state.castle||state.phase!=='siege') return {ok:false,reason:'Engineer repairs are battle only'};
  const s=state.structures.find(s=>alive(s)&&x>=s.x&&y>=s.y&&x<s.x+s.w&&y<s.y+s.h);
  if(!s) return {ok:false,reason:'Choose a damaged structure'};
  if(s.hp>=s.maxHp-1e-6) return {ok:false,reason:'Already at full health'};
  if(state.time-(s.lastEnemyDamageAt??-INF)<rules().repair.damageFree) return {ok:false,reason:'Cannot repair — the structure is under attack'};
  if((s.castleRepairUsed??0)>=s.maxHp*rules().repair.allowance-1e-6) return {ok:false,reason:'Per-siege repair allowance used'};
  if(state.castle.repairJobs.some(j=>j.structureId===s.id&&!['done','cancelled','cutoff'].includes(j.status))) return {ok:false,reason:'Repair already requested'};
  const job={id:`repair-${state.nextId++}`,structureId:s.id,status:'waiting',elapsed:0};
  state.castle.repairJobs.push(job);
  emit(state,'castleRepairRequested',{structureId:s.id,x:s.x,y:s.y});
  return {ok:true,job};
}

// Producers keep working during battle; adjacency feeds depots directly.
function produce(state,dt) {
  for(const s of state.structures) {
    if(!alive(s)) continue;
    const table=rules().supplies[s.type];if(!table?.produce) continue;
    ensureStock(s);
    for(const [r,rate] of Object.entries(table.produce)) s.stock[r]=Math.min(capacity(s,r),s.stock[r]+rate*dt);
  }
  for(const depot of living(state,'depot')) {
    ensureStock(depot);
    for(const [type,r] of [['armory','ammo'],['blacksmith','repair']]) for(const source of living(state,type)) {
      if(!adjacent(source,depot)) continue;
      const move=Math.min(rules().adjacencyTransfer*dt,source.stock[r]??0,capacity(depot,r)-depot.stock[r]);
      if(move>0) {source.stock[r]-=move;depot.stock[r]+=move;}
    }
  }
}

export function stepLogistics(state,dt) {
  if(!state.castle||state.phase!=='siege') return;
  produce(state,dt);
  state.castle.dispatchClock=(state.castle.dispatchClock??0)-dt;
  if(state.castle.dispatchClock<=0) {state.castle.dispatchClock=rules().porters.dispatchInterval;dispatch(state);}
  for(const porter of state.porters??[]) stepPorter(state,porter,dt);
}

// Archers draw arrows from caches on their own connected battlement, or from
// a nearby ground store. Throttled; never a map-wide search.
export function refillQuiver(state,unit,nodes) {
  if((unit.quiver??0)>=rules().quiverRefill) return;
  unit.refillClock=(unit.refillClock??0)-1/60;
  if(unit.refillClock>0) return;
  unit.refillClock=1;
  const need=rules().quiver-(unit.quiver??0);
  let caches=[];
  if(unit.wallNodeId) {
    const node=nodes.find(n=>n.id===unit.wallNodeId);if(!node) return;
    const line=new Set(nodes.filter(n=>n.component===node.component).map(n=>`${n.x},${n.y}`));
    caches=state.structures.filter(s=>alive(s)&&(s.stock?.ammo??0)>=1&&(
      s.type==='tower'&&line.has(`${s.x},${s.y}`)||
      s.type==='stairs'&&DIRS.some(([dx,dy])=>line.has(`${s.x+dx},${s.y+dy}`))));
  } else {
    caches=state.structures.filter(s=>alive(s)&&['keep','armory','depot','barracks'].includes(s.type)&&
      Math.hypot(Math.max(s.x-unit.x,0,unit.x-s.x-s.w),Math.max(s.y-unit.y,0,unit.y-s.y-s.h))<=1.5&&
      (s.type==='barracks'?living(state,'armory').some(a=>adjacent(a,s)):(s.stock?.ammo??0)>=1));
  }
  for(const cache of caches) {
    const take=cache.type==='barracks'?need:Math.min(need,cache.stock.ammo);
    if(take<=0) continue;
    if(cache.type==='barracks') {
      const armory=living(state,'armory').find(a=>adjacent(a,cache)&&(a.stock?.ammo??0)>=1);if(!armory) continue;
      const amount=Math.min(need,armory.stock.ammo);armory.stock.ammo-=amount;unit.quiver=(unit.quiver??0)+amount;
    } else {cache.stock.ammo-=take;unit.quiver=(unit.quiver??0)+take;}
    break;
  }
}

// ---------- Preparation overlay ----------
export function supplyRoutes(state,supplierId) {
  const supplier=state.structures.find(s=>s.id===supplierId&&alive(s));
  if(!supplier||!SUPPLIERS.includes(supplier.type)) return null;
  const consumers=state.structures.filter(s=>alive(s)&&s!==supplier&&CONSUMERS.includes(s.type)&&
    (s.type!=='depot'||PRODUCERS.includes(supplier.type))&&(s.type!=='gate'||s.murderHoles));
  const o=rules().overlay,usage=new Map();
  const routes=consumers.map(consumer=>{
    const e=routeEstimate(state,supplier,consumer);
    if(!e.reachable) return {consumerId:consumer.id,type:consumer.type,x:consumer.x,y:consumer.y,reachable:false,status:'blocked'};
    for(const n of e.nodes) if(n<N) usage.set(n,(usage.get(n)??0)+1);
    return {consumerId:consumer.id,type:consumer.type,x:consumer.x,y:consumer.y,reachable:true,eta:Math.round(e.eta*10)/10,
      status:e.eta<=o.fast?'fast':e.eta<=o.slow?'slow':'far',cart:e.cart,
      path:e.nodes.map(n=>({...centerOf(n),wall:n>=N}))};
  });
  const graph=navGraph(state);
  const bottlenecks=[...usage].filter(([n,count])=>count>=2&&graph.narrow[n]).map(([n,count])=>({...centerOf(n),count}));
  return {supplierId,type:supplier.type,stock:{...ensureStock(supplier)},routes,bottlenecks,bonuses:adjacencyBonuses(state,supplier)};
}
