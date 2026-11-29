import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { createRng } from '../rng.js';
import { W, N, nodeOf, centerOf, graph, route, flow, groundReadiness, keepBaseNodes, keepRoofNodes, carriesDeck, blocksGround, pileHeight } from './graph.js';
import { canShoot, spawnZombie, stepCombat, pileProgress } from './combat.js';

const rules = () => CONFIG.zombie;
const fail = reason => ({ok:false, reason});
const isRoof = (state, n) => keepRoofNodes(state).includes(n);
const at = (state,x,y) => state.zombie.structures.find(s=>s.x===x&&s.y===y);
const hidden = (object,key,value) => Object.defineProperty(object,key,{value,writable:true,configurable:true});
const alive = a => a.hp>0;
const validTile = (x,y) => Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<W&&y<W;
const hpOf = type => rules().pieceHp[type] ?? rules().wallHp;
const sideOf = (state,x,y) => {const s=validTile(x,y)&&at(state,x,y);return !!s&&s.type!=='bridge'&&!s.rubble;};
// Anchors are the non-bridge decks a span rests on, at both ends.
const anchorAt = (state,x,y) => {const s=validTile(x,y)&&at(state,x,y);return !!s&&s.type!=='bridge'&&carriesDeck(s);};
const anchoring = (state,s) => state.zombie.structures.some(b=>b.type==='bridge'&&b.anchors?.some(p=>p.x===s.x&&p.y===s.y));
const spanOf = (state,s) => state.zombie.structures.filter(b=>b.type==='bridge'&&b.span===s.span);

export function announcedEntries(index) {
  const entries=ZOMBIE_MAP.spawns, count=rules().entriesBySiege[Math.min(index-1,rules().entriesBySiege.length-1)];
  return Array.from({length:Math.min(count,entries.length)},(_,i)=>({...entries[(i+index-1)%entries.length]}));
}
export const hordeSize = index => Math.min(rules().maxHorde,Math.round(rules().baseHorde*rules().escalation**(index-1)));

export function createZombieState(seed=CONFIG.seed) {
  const keep={...ZOMBIE_MAP.keep,hp:rules().keepHp,maxHp:rules().keepHp};
  const state={stageId:'zombie',phase:'prep',siegeIndex:1,gold:rules().startingGold,time:0,tick:0,speed:1,rng:createRng(seed),nextId:1,
    zombie:{keep,structures:[],archers:[],zombies:[],corpses:new Uint16Array(N),structureRevision:0,rampRevision:0,postingRevision:0,
      survived:0,spawned:0,spawnIndex:0,totalZombies:hordeSize(1),killed:0,bountyGold:0,entries:announcedEntries(1),schedule:[],keepReached:false}};
  const base=keepBaseNodes(state);
  for(let i=0;i<rules().startingArchers;i++) state.zombie.archers.push(newArcher(state,base[i%base.length]));
  return state;
}
function newArcher(state,node) {
  const p=centerOf(node);
  return {id:state.nextId++, ...p,hp:rules().archerHp,maxHp:rules().archerHp,post:{...p},route:null,cooldown:0};
}
function changed(state) {
  state.zombie.structureRevision++;state.zombie.postingRevision++;
  // Preparation construction is instantaneous; leave displaced defenders on
  // the closest valid ground tile rather than embedded in a new wall/ruin.
  const g=graph(state);
  for(const a of state.zombie.archers) if(alive(a)&&!supported(g,nodeOf(a))) {
    let target=-1,best=Infinity;
    for(let n=0;n<N;n++) if(g.walk[n]) {
      const p=centerOf(n),d=Math.hypot(a.x-p.x,a.y-p.y);
      if(d<best) {best=d;target=n;}
    }
    if(target>=0) {Object.assign(a,centerOf(target));a.node=target;a.route=null;delete a.climb;delete a._moveTo;}
  }
}
function supported(g,n) {return n>=0&&n<2*N&&(n<N?!!g.walk[n]:!!(g.decks[n-N]||g.roof[n-N]));}

export function serializeZombie(state) {
  if(state.stageId!=='zombie'||state.phase!=='prep') return null;
  return JSON.stringify({version:1,state});
}

// JSON's typed-array object representation is accepted only with exactly N cells.
export function deserializeZombie(text) {
  const saved=JSON.parse(text), state=saved?.state;
  if(saved?.version!==1||state?.stageId!=='zombie'||state.phase!=='prep'||!state.zombie) throw new Error('Invalid Zombie Siege save');
  const z=state.zombie,k=ZOMBIE_MAP.keep;
  if(!Number.isSafeInteger(state.siegeIndex)||state.siegeIndex<1||!Number.isFinite(state.gold)||state.gold<0||
    !Number.isInteger(state.rng?.seed)||!Number.isSafeInteger(state.nextId)||state.nextId<1||
    !Array.isArray(z.structures)||!Array.isArray(z.archers)||!z.keep||
    ['x','y','w','h'].some(key=>z.keep[key]!==k[key])||!Number.isFinite(z.keep.hp)||z.keep.hp<=0||z.keep.hp>rules().keepHp||
    !Number.isInteger(z.survived)||z.survived!==state.siegeIndex-1) throw new Error('Invalid Zombie Siege state');
  const occupied=new Set(),ids=new Set();
  for(const s of z.structures) {
    if(!Object.hasOwn(rules().prices,s.type)||!validTile(s.x,s.y)||ZOMBIE_MAP.map[s.y][s.x]!=='.'||
      (s.x>=k.x&&s.x<k.x+k.w&&s.y>=k.y&&s.y<k.y+k.h)||occupied.has(s.y*W+s.x)||
      !Number.isSafeInteger(s.id)||ids.has(s.id)||!Number.isFinite(s.hp)||s.hp<0||s.hp>hpOf(s.type)||
      s.maxHp!==hpOf(s.type)||!Number.isFinite(s.cost)||s.cost<0||
      s.type==='gate'&&typeof s.open!=='boolean'||
      s.type==='bridge'&&(!Number.isSafeInteger(s.span)||!Array.isArray(s.anchors)||s.anchors.length!==2||!s.anchors.every(p=>validTile(p?.x,p?.y)))) throw new Error('Invalid saved structure');
    occupied.add(s.y*W+s.x);ids.add(s.id);
  }
  if(z.archers.length>rules().startingArchers+rules().capGrowth*z.survived) throw new Error('Invalid archer roster');
  for(const a of z.archers) {
    if(!Number.isSafeInteger(a.id)||ids.has(a.id)||!validTile(Math.floor(a.x),Math.floor(a.y))||![0,1].includes(a.layer)||
      !Number.isFinite(a.hp)||a.hp<=0||a.hp>rules().archerHp||!a.post||!validTile(Math.floor(a.post.x),Math.floor(a.post.y))||![0,1].includes(a.post.layer)) throw new Error('Invalid saved archer');
    ids.add(a.id);a.route=null;delete a.climb;
  }
  if([...ids].some(id=>id>=state.nextId)) throw new Error('Invalid saved identifier');
  if(!z.corpses||Object.keys(z.corpses).length!==N||Object.values(z.corpses).some(v=>v!==0)) throw new Error('Preparation corpses must be burned');
  z.corpses=new Uint16Array(N);z.zombies=[];z.schedule=[];z.spawnIndex=0;z.spawned=0;
  z.entries=announcedEntries(state.siegeIndex);z.totalZombies=hordeSize(state.siegeIndex);
  for(const key of ['structureRevision','rampRevision','postingRevision'])
    if(!Number.isSafeInteger(z[key])||z[key]<0) throw new Error('Invalid saved revision');
  delete state.snapshot;delete state.results;
  const g=graph(state);
  if(z.archers.some(a=>!supported(g,nodeOf(a)))||z.archers.filter(a=>isRoof(state,nodeOf(a))).length>rules().roofCapacity) throw new Error('Invalid archer location');
  return state;
}

export function stepZombie(state,dt=rules().dt) {
  if(state.stageId!=='zombie'||state.phase!=='siege') return;
  state.time+=dt;state.tick++;
  const z=state.zombie;
  while(z.spawnIndex<z.schedule.length&&z.schedule[z.spawnIndex].t<=state.time) spawnZombie(state,z.schedule[z.spawnIndex++]);
  stepCombat(state,dt);
  const roof=new Set(keepRoofNodes(state));
  const overrun=z.zombies.filter(a=>a.hp>0&&!a.neutralised&&a.layer===1&&roof.has(nodeOf(a))).length>=rules().roofOverrun;
  if(z.keep.hp<=0||overrun) finish(state,'defeat',overrun?'refuge_overrun':'keep_destroyed');
  else if(z.spawned>=z.totalZombies&&z.zombies.every(a=>a.hp<=0||a.neutralised)) {
    finish(state,'victory',null);z.zombies=z.zombies.filter(a=>!a.neutralised);
  }
}
function finish(state,result,reason) {
  const z=state.zombie;
  state.phase=result;
  state.results={result,reason,siegeIndex:state.siegeIndex,killed:z.killed,neutralised:z.zombies.filter(a=>a.hp>0&&a.neutralised).length,bountyGold:z.bountyGold,
    payout:result==='victory'?rules().victoryGold:0,archersAlive:z.archers.filter(alive).length,
    keepHp:z.keep.hp,keepDamage:state.snapshot.zombie.keep.hp-z.keep.hp,duration:state.time,
    treasuryAfter:state.gold+(result==='victory'?rules().victoryGold:0)};
}

export function zombieApi(getState,setState,returnToTitle) {
  const current=()=>getState().stageId==='zombie'?getState():null;
  const run=fn=>(...args)=>{const state=current();return state?fn(state,...args):fail('No Zombie Siege');};
  const prep=state=>state.phase==='prep';
  const api={
    price:type=>Object.hasOwn(rules().prices,type)?rules().prices[type]:null,
    // `planned` holds tiles of the same drag line, so a two-tile gate can be
    // laid in one stroke between its walls.
    preview:run((state,type,x,y,planned=null)=>{
      let cost=api.price(type);
      if(!prep(state)) return {...fail('Preparation only'),cost};
      if(cost===null) return {...fail('Unknown piece'),cost};
      if(type==='bridge') return {...fail('Drag a flying bridge from wall to wall'),cost};
      if(!validTile(x,y)||ZOMBIE_MAP.map[y][x]!=='.') return {...fail('Unbuildable ground'),cost};
      const k=state.zombie.keep;
      if(x>=k.x&&x<k.x+k.w&&y>=k.y&&y<k.y+k.h) return {...fail('The keep is permanent'),cost};
      const existing=at(state,x,y);
      if(type==='gate') {
        // A gate is cut into a wall line: it needs a wall-family piece (or a
        // gate of this stroke) on both sides along one axis.
        const side=(px,py)=>sideOf(state,px,py)||!!planned?.has(py*W+px);
        if(!(side(x-1,y)&&side(x+1,y)||side(x,y-1)&&side(x,y+1))) return {...fail('Gates go between two wall sections'),cost};
        if(existing) {
          if(existing.type!=='wall'||existing.rubble||existing.destroyed) return {...fail('Gates replace intact plain walls only'),cost};
          cost=Math.max(0,cost-existing.cost*existing.hp/existing.maxHp);
        }
      } else if(existing) return {...fail('Tile occupied; repair or demolish first'),cost};
      if(state.gold<cost) return {...fail('Not enough gold'),cost};
      return {ok:true,cost,...(existing?{replaces:existing.id}:{})};
    }),
    place:run((state,type,x,y,planned=null)=>{
      const check=api.preview(type,x,y,planned);if(!check.ok) return check;
      const z=state.zombie;
      if(check.replaces) z.structures.splice(z.structures.findIndex(s=>s.id===check.replaces),1);
      const s={id:state.nextId++,type,x,y,hp:hpOf(type),maxHp:hpOf(type),cost:check.replaces?api.price(type):check.cost,destroyed:false,rubble:false};
      if(type==='gate') s.open=false;
      state.gold-=check.cost;z.structures.push(s);changed(state);return {ok:true,id:s.id,cost:check.cost};
    }),
    previewLine:run((state,type,x0,y0,x1,y1)=>type==='bridge'?bridge(state,x0,y0,x1,y1,true):line(state,type,x0,y0,x1,y1,true)),
    placeLine:run((state,type,x0,y0,x1,y1)=>type==='bridge'?bridge(state,x0,y0,x1,y1,false):line(state,type,x0,y0,x1,y1,false)),
    previewBridge:run((state,x0,y0,x1,y1)=>bridge(state,x0,y0,x1,y1,true)),
    placeBridge:run((state,x0,y0,x1,y1)=>bridge(state,x0,y0,x1,y1,false)),
    // Gates swing in preparation and battle. A gate cannot close on a unit
    // standing in or stepping into its passage.
    setGate:run((state,id,open)=>{
      if(!['prep','siege'].includes(state.phase)) return fail('Preparation or battle only');
      const s=state.zombie.structures.find(s=>s.id===id);
      if(!s||s.type!=='gate'||!carriesDeck(s)) return fail('Choose an intact gate');
      open=open===undefined?!s.open:!!open;
      if(s.open===open) return {ok:true,open};
      const tile=s.y*W+s.x;
      if(!open&&[...state.zombie.archers,...state.zombie.zombies].some(u=>alive(u)&&u.layer===0&&
        (Math.floor(u.y)*W+Math.floor(u.x)===tile||nodeOf(u)===tile||u._moveTo===tile))) return fail('Gateway obstructed');
      s.open=open;
      if(prep(state)) changed(state); else {state.zombie.structureRevision++;}
      return {ok:true,open};
    }),
    pileAt:run((state,x,y)=>{
      if(!validTile(x,y)) return null;
      const s=at(state,x,y),g=graph(state);
      if(s&&blocksGround(s)) return {progress:pileProgress(state,x,y),wall:true};
      const tile=y*W+x,base=g.walk[tile]&&[[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>validTile(x+dx,y+dy)&&g.walls[(y+dy)*W+x+dx]);
      return {progress:pileHeight(state.zombie.corpses,g.walk,g.walls,tile)/rules().rampAt,count:state.zombie.corpses[tile],wall:false,base};
    }),
    demolish:run((state,x,y)=>{
      if(!prep(state)) return fail('Preparation only');
      const s=at(state,x,y);if(!s) return fail('Choose a wall piece');
      if(s.type!=='bridge'&&anchoring(state,s)) return fail('Anchors a flying bridge; demolish the bridge first');
      const pieces=s.type==='bridge'?spanOf(state,s):[s];
      const refund=pieces.reduce((sum,p)=>sum+(p.rubble?0:p.cost*p.hp/p.maxHp),0);
      state.gold+=refund;state.zombie.structures=state.zombie.structures.filter(p=>!pieces.includes(p));changed(state);
      return {ok:true,refund};
    }),
    repairPrice:run((state,x,y)=>{
      const s=at(state,x,y);if(!s) return null;
      const price=p=>p.destroyed||p.rubble||p.hp<=0?p.cost:p.cost*rules().repairRate*(1-p.hp/p.maxHp);
      return (s.type==='bridge'?spanOf(state,s):[s]).reduce((sum,p)=>sum+price(p),0);
    }),
    repair:run((state,x,y)=>{
      if(!prep(state)) return fail('Preparation only');
      const cost=api.repairPrice(x,y);if(cost===null) return fail('Choose a wall piece');
      const s=at(state,x,y);
      if(s.type==='bridge'&&!s.anchors.every(p=>anchorAt(state,p.x,p.y))) return fail('Rebuild both bridge anchors first');
      if(state.gold<cost) return fail('Not enough gold');
      state.gold-=cost;
      for(const p of s.type==='bridge'?spanOf(state,s):[s]) {p.hp=p.maxHp;p.destroyed=false;p.rubble=false;delete p.fuse;}
      changed(state);return {ok:true,cost};
    }),
    post:run((state,id,x,y,layer=0)=>{
      if(!prep(state)) return fail('Preparation only');
      const a=state.zombie.archers.find(a=>a.id===id&&alive(a));if(!a) return fail('Choose a living archer');
      const target=destination(state,x,y,layer);if(target===null) return fail('Invalid destination');
      if(!roofRoom(state,[id],target)) return fail('Keep roof is full');
      if(!keepBaseNodes(state).some(n=>route(state,n,[target]))) return fail('Cannot reach from keep');
      Object.assign(a,centerOf(target));a.node=target;a.post={x:a.x,y:a.y,layer};a.route=null;delete a._moveTo;delete a.climb;
      state.zombie.postingRevision++;return {ok:true};
    }),
    move:run((state,ids,x,y,layer=0)=>{
      const target=destination(state,x,y,layer);if(target===null) return fail('Invalid destination');
      return order(state,ids,()=>[target]);
    }),
    fallBack:run((state,ids)=>order(state,ids,a=>{
      const target=nodeOf(a.post),exact=route(state,nodeOf(a),[target]);if(exact) return [target];
      const g=graph(state),seen=new Set([nodeOf(a)]),queue=[nodeOf(a)];
      for(let i=0;i<queue.length;i++) for(const edge of g.adj[queue[i]]) if(!seen.has(edge.node)) {seen.add(edge.node);queue.push(edge.node);}
      return queue.sort((a,b)=>{const p=centerOf(a),q=centerOf(b),t=centerOf(target);return Math.hypot(p.x-t.x,p.y-t.y)-Math.hypot(q.x-t.x,q.y-t.y)||a-b;});
    })),
    toKeep:run((state,ids)=>order(state,ids,()=>[...keepRoofNodes(state),...keepBaseNodes(state)])),
    recruit:run((state,count=1)=>{
      if(!prep(state)) return fail('Preparation only');
      if(!Number.isSafeInteger(count)||count<1) return fail('Invalid recruit count');
      const z=state.zombie,cap=rules().startingArchers+rules().capGrowth*z.survived;
      if(z.archers.filter(alive).length+count>cap) return fail('Archer cap reached');
      const cost=count*rules().recruitCost;if(state.gold<cost) return fail('Not enough gold');
      const base=keepBaseNodes(state);if(!base.length) return fail('Keep access is blocked');
      state.gold-=cost;const ids=[];
      for(let i=0;i<count;i++) {const a=newArcher(state,base[0]);z.archers.push(a);ids.push(a.id);}
      z.postingRevision++;return {ok:true,ids,cost};
    }),
    detonate:run((state,id)=>{
      if(state.phase!=='siege') return fail('Battle only');
      const s=state.zombie.structures.find(s=>s.id===id);
      if(!s||s.type!=='connector'||s.destroyed||s.rubble||s.hp<=0||s.fuse!==undefined) return fail('Choose an intact unfused connector');
      s.fuse=rules().fuseSeconds;return {ok:true};
    }),
    readiness:run(state=>state.phase==='prep'?groundReadiness(state,state.zombie.entries):{...fail('Preparation only'),blockedEntries:[]}),
    coverage:run(state=>coverage(state)),
    observations:run(state=>{
      const z=state.zombie,g=graph(state),compromised=new Set();
      for(const a of z.zombies) if(alive(a)&&a.layer===1&&g.components[nodeOf(a)]>=0) compromised.add(g.components[nodeOf(a)]);
      return {compromisedComponents:[...compromised].sort((a,b)=>a-b),battlementComponents:g.components.slice(N),corpses:z.corpses.slice(),pileHeights:pileHeights(state,g),ramps:g.ramps.map(r=>({...r})),entries:structuredClone(z.entries),
        totalZombies:z.totalZombies,remaining:Math.max(0,z.totalZombies-z.spawned)+z.zombies.filter(a=>alive(a)&&!a.neutralised).length,
        archerCap:rules().startingArchers+rules().capGrowth*z.survived};
    }),
    startSiege:run(state=>{
      const check=api.readiness();if(!check.ok) return check;
      state.snapshot=structuredClone(state);state.phase='siege';state.time=0;state.tick=0;state.speed=1;
      const z=state.zombie;z.killed=0;z.bountyGold=0;z.spawned=0;z.spawnIndex=0;z.keepReached=false;z.zombies=[];
      z.totalZombies=hordeSize(state.siegeIndex);
      const groupSize=rules().spawnGroupSize,groups=Math.ceil(z.totalZombies/groupSize);
      z.schedule=Array.from({length:z.totalZombies},(_,i)=>({
        t:(Math.floor(i/groupSize)+(i%groupSize)/groupSize*rules().spawnGroupWindow)*rules().spawnSeconds/groups,
        ...z.entries[Math.floor(i/groupSize)%z.entries.length]}));
      return {ok:true};
    }),
    step:run((state,seconds)=>{
      if(!Number.isFinite(seconds)||seconds<0) return false;
      for(let i=0,ticks=Math.round(seconds/rules().dt);i<ticks&&state.phase==='siege';i++) stepZombie(state);
      return state.phase;
    }),
    setSpeed:run((state,speed)=>{if(![0,1,2,4].includes(speed)) return false;state.speed=speed;return true;}),
    pause:run(state=>{state.speed=state.speed===0?1:0;return true;}),
    continue:run(state=>{
      if(state.phase!=='victory'||!state.results) return fail('Victory only');
      const z=state.zombie;state.gold+=state.results.payout;z.survived++;state.siegeIndex++;
      state.phase='prep';state.time=0;state.tick=0;state.speed=1;
      z.zombies=[];z.corpses.fill(0);z.rampRevision++;z.archers=z.archers.filter(alive);
      for(const s of z.structures) delete s.fuse;
      for(const a of z.archers) {a.route=null;a.cooldown=0;delete a.climb;}
      z.schedule=[];z.spawnIndex=0;z.spawned=0;z.totalZombies=hordeSize(state.siegeIndex);z.entries=announcedEntries(state.siegeIndex);
      delete state.snapshot;delete state.results;changed(state);return {ok:true};
    }),
    retry:run(state=>{
      if(state.phase!=='defeat'||!state.snapshot) return fail('Defeat retry only');
      setState(structuredClone(state.snapshot));return {ok:true};
    }),
    returnToTitle,
    saveZombie:()=>current()?serializeZombie(current()):null,
    loadZombie:text=>{try {const state=deserializeZombie(text);setState(state);return {ok:true};}catch(error){return fail(error.message);}},
    results:()=>current()?.results?structuredClone(current().results):null,
  };
  function line(state,type,x0,y0,x1,y1,preview) {
    if(![x0,y0,x1,y1].every(Number.isInteger)||![x0,y0,x1,y1].every(n=>n>=0&&n<W)) return {...fail('Invalid line'),tiles:[],cost:0};
    const coords=[{x:x0,y:y0}];let x=x0,y=y0;
    while(x!==x1) {x+=Math.sign(x1-x);coords.push({x,y});}
    while(y!==y1) {y+=Math.sign(y1-y);coords.push({x,y});}
    let budget=state.gold;
    const planned=type==='gate'?new Set(coords.map(({x,y})=>y*W+x)):null;
    const tiles=coords.map(({x,y})=>{let check=api.preview(type,x,y,planned);
      if(check.ok&&budget<check.cost) check={...check,...fail('Not enough gold')};
      if(check.ok) {budget-=check.cost;if(!preview) check=api.place(type,x,y,planned);}
      return {x,y,...check};});
    const ok=tiles.some(t=>t.ok),cost=tiles.filter(t=>t.ok).reduce((sum,t)=>sum+t.cost,0);
    return {ok,tiles,cost,...(tiles.some(t=>!t.ok)?{reason:tiles.find(t=>!t.ok).reason}:{})};
  }
  // A flying bridge is all-or-nothing: a straight span of open ground tiles
  // whose two ends rest on wall-family battlements. Dragging may start on the
  // anchors or on the first open tile; anchors are found one tile beyond.
  function bridge(state,x0,y0,x1,y1,preview) {
    const price=rules().prices.bridge,none={ok:false,tiles:[],cost:0,anchors:[],groundClear:true};
    if(!prep(state)) return {...none,reason:'Preparation only'};
    if(![x0,y0,x1,y1].every(Number.isInteger)||!validTile(x0,y0)||!validTile(x1,y1)) return {...none,reason:'Invalid line'};
    if(x0!==x1&&y0!==y1) return {...none,reason:'Bridges run in a straight line'};
    const axes=x0===x1&&y0===y1?[[1,0],[0,1]]:[[Math.sign(x1-x0),Math.sign(y1-y0)]];
    let best=null;
    for(const [dx,dy] of axes) {
      const coords=[];
      for(let x=x0,y=y0;;x+=dx,y+=dy) {coords.push({x,y});if(x===x1&&y===y1) break;}
      if(!anchorAt(state,coords[0].x,coords[0].y)) coords.unshift({x:coords[0].x-dx,y:coords[0].y-dy});
      const last=coords.at(-1);
      if(!anchorAt(state,last.x,last.y)) coords.push({x:last.x+dx,y:last.y+dy});
      const ends=[coords[0],coords.at(-1)],span=coords.slice(1,-1);
      const k=state.zombie.keep,tiles=span.map(({x,y})=>{
        let reason=null;
        if(!validTile(x,y)||ZOMBIE_MAP.map[y][x]!=='.') reason='Unbuildable ground';
        else if(x>=k.x&&x<k.x+k.w&&y>=k.y&&y<k.y+k.h) reason='The keep is permanent';
        else if(at(state,x,y)) reason='Bridges span open ground only';
        return {x,y,ok:!reason,cost:price,...(reason?{reason}:{})};
      });
      const anchored=ends.every(p=>anchorAt(state,p.x,p.y));
      let reason=tiles.find(t=>!t.ok)?.reason??null;
      if(!reason&&!anchored) reason='Both ends must rest on a wall battlement';
      if(!reason&&!span.length) reason='Drag across the open ground between two walls';
      if(!reason&&span.length>rules().bridgeMaxSpan) reason=`Longest span is ${rules().bridgeMaxSpan} tiles`;
      const cost=span.length*price;
      if(!reason&&state.gold<cost) reason='Not enough gold';
      const plan={ok:!reason,tiles:reason?tiles.map(t=>({...t,ok:false,reason:t.reason??reason})):tiles,cost,
        anchors:ends.map(p=>({...p,ok:anchorAt(state,p.x,p.y)})),groundClear:true,...(reason?{reason}:{})};
      if(!best||plan.ok&&!best.ok) best=plan;
    }
    if(preview||!best.ok) return best;
    const span=state.nextId,anchors=best.anchors.map(({x,y})=>({x,y}));
    for(const t of best.tiles) state.zombie.structures.push({id:state.nextId++,type:'bridge',x:t.x,y:t.y,hp:hpOf('bridge'),maxHp:hpOf('bridge'),
      cost:price,destroyed:false,rubble:false,span,anchors:anchors.map(p=>({...p}))});
    state.gold-=best.cost;changed(state);
    return {...best,span};
  }
  return api;
}

// Rendered heap heights, in bodies; zero where nothing lies.
function pileHeights(state,g) {
  const corpses=state.zombie.corpses,out=new Float32Array(N);
  for(let t=0;t<N;t++) if(corpses[t]) out[t]=pileHeight(corpses,g.walk,g.walls,t);
  return out;
}
function destination(state,x,y,layer) {
  if(!validTile(x,y)||![0,1].includes(layer)) return null;
  const n=layer*N+y*W+x,g=graph(state);
  return (layer===0?g.walk[n]:g.components[n]>=0)?n:null;
}
function roofRoom(state,ids,target,planned=[]) {
  if(!isRoof(state,target)) return true;
  const others=state.zombie.archers.filter(a=>alive(a)&&!ids.includes(a.id)&&
    (isRoof(state,nodeOf(a))||isRoof(state,a.route?.at(-1)))).length;
  return others+planned.filter(n=>isRoof(state,n)).length+1<=rules().roofCapacity;
}
function order(state,ids,goalsFor) {
  if(state.phase!=='siege') return fail('Battle only');
  if(!Array.isArray(ids)||ids.length===0||new Set(ids).size!==ids.length) return fail('Choose archers');
  const planned=[];
  for(const id of ids) {
    const a=state.zombie.archers.find(a=>a.id===id&&alive(a));if(!a) return fail('Choose living archers');
    let path=null;
    for(const goal of goalsFor(a)) {
      if(!roofRoom(state,ids,goal,planned.map(p=>p.path.at(-1)))) continue;
      path=route(state,nodeOf(a),[goal]);if(path) break;
    }
    if(!path) return fail('Cannot reach destination');
    planned.push({a,path});
  }
  for(const {a,path} of planned) {a.route=path;delete a.climb;}
  return {ok:true};
}
function coverage(state) {
  const z=state.zombie,key=`${z.structureRevision}:${z.rampRevision}:${z.postingRevision}`;
  if(z.coverageCache?.key===key) return structuredClone(z.coverageCache.value);
  const counts=new Uint8Array(N),g=graph(state);
  for(let i=0;i<N;i++) if(g.walk[i]) {
    const target=centerOf(i);
    for(const a of z.archers) if(alive(a)&&canShoot(state,a,target)) counts[i]=Math.min(255,counts[i]+1);
  }
  const f=flow(state),routes=z.entries.map(entry=>{
    const points=[],uncovered=[];let node=nodeOf({...entry,layer:0});const seen=new Set();
    while(node>=0&&!seen.has(node)&&Number.isFinite(f.dist[node])) {
      seen.add(node);points.push(centerOf(node));if(node<N&&counts[node]===0) uncovered.push(node);
      if(f.dist[node]===0) break;node=f.next[node];
    }
    return {entryId:entry.id,points,uncovered};
  });
  const value={counts,routes};hidden(z,'coverageCache',{key,value});return structuredClone(value);
}
