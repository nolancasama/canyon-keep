import { CONFIG } from '../../config.js';
import { UNLOCKS } from '../../data/zombie/progression.js';
import { keepDoor, W, N, fromKeep, nodeOf, isGate, isSpan } from './graph.js';
import { buildings, buildingPieces, isBuilding, standing } from './buildings.js';
import { buildingAccess } from './logistics.js';
import { footprintOccupancy, applyFootprintMoves } from './occupancy.js';

// Material tiers and settlement tools use the names from the economy panel.
const economyNames = {
  wall:'Steel Wall', highwall:'Concrete Wall', halfwall:'Pallet Barricade', ditch:'Trench',
  farm:'Farm', house:'House', granary:'Granary', highconnector:'High Scuttle Connector', salvagebuilding:'Salvage Building',
};
const nameOf = type => economyNames[type]??UNLOCKS[type]?.name??'Structure';
const verbs = {build:'Build', demolish:'Demolish', upgrade:'Upgrade', repair:'Repair'};
const fail = reason => ({ok:false,reason});
const tileOf = ({x,y}) => y*W+x;
const historyBySiege = new WeakMap();
const detachedGateModes = new WeakMap();
const historyLimit = 100;

export const clearHistory = state => historyBySiege.delete(state.zombie);
export function forgetSoldierMoves(state,id) {
  const history = historyBySiege.get(state.zombie);
  if(!history) return;
  for(const transaction of [...history.undo,...history.redo])
    transaction.soldiers = transaction.soldiers.filter(move=>move.id!==id);
}
export const spanPieces = (state,s) => state.zombie.structures.filter(p=>p.type===s.type&&p.span===s.span);
// Settlement and salvage buildings are one structure each (SPEC §16.32).
const grouped = s => isBuilding(s)||s?.type==='salvagebuilding'&&s.building!=null;
export const structurePieces = (state,s) => grouped(s)?buildingPieces(state,s):isSpan(s)?spanPieces(state,s):[s];
export const investment = (state,salvage) => ({prep:state.siegeIndex,salvage});
const groupOf = s => grouped(s)?`b${s.building}`:isSpan(s)?s.span:s.id;

function labelFor(kind,pieces) {
  const groups = new Map(pieces.map(s=>[groupOf(s),s.type]));
  if(!groups.size) return 'Repair Keep';
  const types = new Set(groups.values()), type = types.values().next().value;
  const name = types.size===1?nameOf(type):'Structure';
  if(groups.size===1) return `${verbs[kind]} ${name}`;
  const plural = type==='house'&&types.size===1?'Houses':
    type==='granary'&&types.size===1?'Granaries':name.endsWith('Stairs')?name:`${name}s`;
  return `${verbs[kind]} ${groups.size} ${plural}`;
}

function position(soldier) {
  const {x,y,layer,node,post} = soldier;
  return {x,y,layer,node,post:structuredClone(post)};
}
const samePosition = (a,b) => a.x===b.x&&a.y===b.y&&a.layer===b.layer&&nodeOf(a)===nodeOf(b);
function equal(a,b) {
  if(a===b) return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object') return false;
  const keys = Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));
}

// The caller registers all piece edits together with the references that
// survive them. Its placement checks can reject tiles before recording them.
export function transact(state,kind,changed,mutate) {
  const before = [], placed = [], salvage = state.salvage, keepHp = state.zombie.keep.hp;
  const positions = new Map(state.zombie.archers.map(a=>[a.id,position(a)]));
  const result = mutate((oldPieces,newPieces)=>{
    before.push(...oldPieces.map(s=>structuredClone(s)));
    placed.push(...newPieces);
  });
  if(!result.ok||!before.length&&!placed.length&&keepHp===state.zombie.keep.hp) return result;
  const cancelled = changed(state) ?? [];
  const salvageDelta = state.salvage-salvage;
  const after = placed.map(s=>structuredClone(s)), soldiers = [];
  for(const a of state.zombie.archers) {
    const original = positions.get(a.id), current = position(a);
    if(original&&!equal(original,current)) soldiers.push({id:a.id,before:original,after:current});
  }
  if(kind==='build'&&before.length&&before.length===after.length) kind='upgrade';
  const label = result.label ?? labelFor(kind,kind==='demolish'?before:after);
  const history = historyBySiege.get(state.zombie)??{undo:[],redo:[]};
  history.undo.push({kind,label,before,after,salvageDelta,cancelled:structuredClone(cancelled),
    keepHp:keepHp===state.zombie.keep.hp?null:{before:keepHp,after:state.zombie.keep.hp},soldiers});
  if(history.undo.length>historyLimit) history.undo.shift();
  history.redo.length = 0;
  historyBySiege.set(state.zombie,history);
  return kind==='demolish'?{...result,label}:result;
}

const fingerprintFields = [
  'id','type','x','y','hp','maxHp','cost','destroyed','rubble','dir','invest','repair',
  'building','ladder','span','anchors','height','raised','crop','food','threshold','state',
];
function matchesPiece(current,saved) {
  return current&&fingerprintFields.every(field=>equal(current[field],saved[field]))&&
    (isGate(saved)||current.mode===saved.mode);
}

// A repair does not change a footprint. Other restored structures need the
// same occupancy check as a new placement, in either history direction.
const solidTypes = new Set(['wall','highwall','gate','highgate','stairs','highstairs','walkwaystairs',
  'connector','highconnector','halfwall','ditch','walkway','salvagebuilding']);
const solidPiece = s => solidTypes.has(s.type)||isBuilding(s);
function replayFootprint(source,target) {
  return target.filter(s=>solidPiece(s) && !s.destroyed && !s.rubble && s.hp>0 &&
    !source.some(old=>old.x===s.x&&old.y===s.y&&old.type===s.type&&
      !(old.destroyed||old.rubble||old.hp<=0) ));
}

function checkReplay(state,transaction,direction) {
  if(state.phase!=='live') return fail('Live campaign only');
  const {before,after,keepHp} = transaction, undo = direction==='undo';
  const source = undo?after:before, target = undo?before:after;
  const pieces = new Map(state.zombie.structures.map(s=>[s.id,s]));
  for(const s of source) {
    if(!matchesPiece(pieces.get(s.id),s)) return fail(`${nameOf(s.type)} at ${s.x},${s.y} has changed since ${transaction.label}`);
    pieces.delete(s.id);
  }
  const occupied = new Set([...pieces.values()].map(tileOf));
  for(const s of target) {
    if(occupied.has(tileOf(s))) return fail(`Tile ${s.x},${s.y} is occupied`);
    if(pieces.has(s.id)) return fail(`${nameOf(s.type)} at ${s.x},${s.y} has changed since ${transaction.label}`);
  }
  const occupancy = footprintOccupancy(state,replayFootprint(source,target));
  if(!occupancy.ok) return occupancy;
  if(keepHp&&state.zombie.keep.hp!==(undo?keepHp.after:keepHp.before)) return fail(`Keep health has changed since ${transaction.label}`);
  const salvageDelta = undo?-transaction.salvageDelta:transaction.salvageDelta;
  if(state.salvage+salvageDelta<0) return fail(`Needs ${-salvageDelta} salvage, you have ${state.salvage}`);
  return {ok:true};
}

// A conversion may start with work already invested. Its before image also
// includes any spans cancelled by the change to their supports.
export function recordBlueprintTransaction(state,kind,blueprints,label,previous=[]) {
  const history = historyBySiege.get(state.zombie)??{undo:[],redo:[]};
  const total = plans => plans.reduce((sum,bp)=>sum+bp.cost,0);
  history.undo.push({kind,label:label??labelFor(kind,blueprints.flatMap(bp=>bp.pieces)),
    previous:structuredClone(previous),blueprints:structuredClone(blueprints),salvageDelta:total(previous)-total(blueprints)});
  if(history.undo.length>historyLimit) history.undo.shift();
  history.redo.length = 0;
  historyBySiege.set(state.zombie,history);
}
const untouched = (state,bp) => (state.zombie.blueprints??[]).some(b=>b.id===bp.id&&b.progress<=bp.progress);
export function pruneBlueprintHistory(state,discardRedo=false) {
  const history = historyBySiege.get(state.zombie);
  if(!history) return;
  if(discardRedo) history.redo.length=0;
  // A cancelled span can return when the conversion or demolition is undone.
  const restorable = new Set();
  history.undo = history.undo.reverse().filter(t=>{
    if(t.blueprints&&!t.blueprints.every(bp=>restorable.has(bp.id)||untouched(state,bp))) return false;
    for(const bp of t.previous??t.cancelled??[]) restorable.add(bp.id);
    return true;
  }).reverse();
}
function checkBlueprintReplay(state,transaction,direction) {
  if(state.phase!=='live') return fail('Live campaign only');
  const undo = direction==='undo', source = undo?transaction.blueprints:transaction.previous;
  const target = undo?transaction.previous:transaction.blueprints;
  const changing = new Set(source.map(bp=>bp.id));
  for(const bp of source) {
    const current = state.zombie.blueprints.find(b=>b.id===bp.id);
    if(!current||current.progress!==bp.progress||current.type!==bp.type||current.cost!==bp.cost) return fail('Construction has changed');
  }
  const reserved = new Set(state.zombie.blueprints.filter(bp=>!changing.has(bp.id)).flatMap(bp=>bp.tiles.map(tileOf)));
  const ids = new Set(state.zombie.structures.map(s=>s.id));
  for(const bp of target) {
    if(bp.replaces.some(id=>!ids.has(id))) return fail(`${nameOf(bp.type)} at ${bp.tiles[0].x},${bp.tiles[0].y} has changed since ${transaction.label}`);
    for(const p of bp.tiles) {
      if(reserved.has(tileOf(p))) return fail(`Tile ${p.x},${p.y} is reserved by a blueprint`);
      const s = state.zombie.structures.find(s=>s.x===p.x&&s.y===p.y);
      if(s&&!bp.replaces.includes(s.id)) return fail(`Tile ${p.x},${p.y} is occupied`);
    }
  }
  const cost = undo?transaction.salvageDelta:-transaction.salvageDelta;
  if(state.salvage<cost) return fail(`Needs ${cost} salvage, you have ${state.salvage}`);
  return {ok:true};
}
function replayBlueprints(state,history,transaction,direction,reconcile,notify) {
  const undo = direction==='undo', source = undo?transaction.blueprints:transaction.previous;
  const target = undo?transaction.previous:transaction.blueprints;
  const ids = new Set(source.map(bp=>bp.id));
  const salvage = state.salvage;
  state.zombie.blueprints = state.zombie.blueprints.filter(bp=>!ids.has(bp.id));
  state.zombie.blueprints.push(...structuredClone(target));
  state.zombie.blueprints.sort((a,b)=>a.id-b.id);
  state.salvage += undo?-transaction.salvageDelta:transaction.salvageDelta;
  const removed = source.filter(bp=>!target.some(b=>b.id===bp.id));
  reconcile(state,removed.map(bp=>bp.id));
  if(!undo) for(const bp of removed) notify(state,bp);
  history[direction].pop();
  history[undo?'redo':'undo'].push(transaction);
  return {ok:true,label:transaction.label,salvageDelta:state.salvage-salvage};
}

export function constructionHistory(state) {
  pruneBlueprintHistory(state);
  const history = historyBySiege.get(state.zombie);
  const peek = direction => {
    const transaction = history?.[direction].at(-1);
    return transaction?{label:transaction.label,...(transaction.blueprints?checkBlueprintReplay:checkReplay)(state,transaction,direction)}:null;
  };
  return {undo:peek('undo'),redo:peek('redo')};
}

export function replayConstruction(state,direction,changed,reconcile,notify) {
  pruneBlueprintHistory(state);
  const history = historyBySiege.get(state.zombie), transaction = history?.[direction].at(-1);
  if(state.phase!=='live') return {...fail('Live campaign only'),label:transaction?.label??null,salvageDelta:0};
  if(!transaction) return {...fail(direction==='undo'?'Nothing to undo':'Nothing to redo'),label:null,salvageDelta:0};
  const check = (transaction.blueprints?checkBlueprintReplay:checkReplay)(state,transaction,direction);
  if(!check.ok) return {...check,label:transaction.label,salvageDelta:0};
  if(transaction.blueprints) return replayBlueprints(state,history,transaction,direction,reconcile,notify);
  const undo = direction==='undo', {before,after,keepHp,soldiers} = transaction;
  const source = undo?after:before, target = undo?before:after;
  const footprint = replayFootprint(source,target);
  const occupancy = footprintOccupancy(state,footprint);
  if(!occupancy.ok) return {...occupancy,label:transaction.label,salvageDelta:0};
  applyFootprintMoves(occupancy);
  const replaced = new Set(source.map(s=>s.id));
  const modes = detachedGateModes.get(transaction)??new Map();
  for(const s of state.zombie.structures) if(replaced.has(s.id)&&isGate(s)) modes.set(s.id,{mode:s.mode,open:s.open});
  if(modes.size) detachedGateModes.set(transaction,modes);
  const restored = new Map(target.map(piece=>{
    const s = structuredClone(piece);
    if(isGate(s)&&modes.has(s.id)) {
      const {mode,open} = modes.get(s.id);
      s.mode = mode;s.open = open;
      delete s.motion;
    }
    return [s.id,s];
  }));
  const structures = [];
  for(const s of state.zombie.structures) {
    if(!replaced.has(s.id)) structures.push(s);
    else if(restored.has(s.id)) {structures.push(restored.get(s.id));restored.delete(s.id);}
  }
  for(const s of restored.values()) {
    const index = structures.findIndex(piece=>piece.id>s.id);
    if(index===-1) structures.push(s);else structures.splice(index,0,s);
  }
  state.zombie.structures = structures;
  if(transaction.cancelled.length) {
    if(undo) {
      state.zombie.blueprints.push(...structuredClone(transaction.cancelled));
      state.zombie.blueprints.sort((a,b)=>a.id-b.id);
    } else {
      const ids = new Set(transaction.cancelled.map(bp=>bp.id));
      state.zombie.blueprints = state.zombie.blueprints.filter(bp=>!ids.has(bp.id));
      for(const bp of transaction.cancelled) notify(state,bp);
    }
  }
  const salvageDelta = undo?-transaction.salvageDelta:transaction.salvageDelta;
  state.salvage += salvageDelta;
  if(keepHp) state.zombie.keep.hp = undo?keepHp.before:keepHp.after;
  for(const move of soldiers) {
    const a = state.zombie.archers.find(a=>a.id===move.id&&a.hp>0);
    const from = undo?move.after:move.before, to = undo?move.before:move.after;
    if(!a||!samePosition(a,from)) continue;
    if((to.layer??0)===0&&structures.some(s=>solidPiece(s)&&Math.floor(to.x)===s.x&&Math.floor(to.y)===s.y)) continue;
    Object.assign(a,{x:to.x,y:to.y,layer:to.layer,node:to.node});
    if(to.node===undefined) delete a.node;
    if(!equal(from.post,to.post)&&equal(a.post,from.post)) a.post = structuredClone(to.post);
    a.route = null;delete a.climb;delete a._moveTo;
  }
  changed(state);
  history[direction].pop();
  history[undo?'redo':'undo'].push(transaction);
  return {ok:true,label:transaction.label,salvageDelta};
}

function pieceRefund(state,piece) {
  if(piece.destroyed||piece.rubble||piece.type!=='ditch'&&piece.hp<=0) return 0;
  // Completed structures demolish at 75% (DESIGN_DECISIONS 2026-12-21, D):
  // the old 100% same-preparation rule went with preparation.
  const invested = piece.invest.reduce((sum,{salvage})=>sum+salvage,0);
  const health = piece.type==='ditch'?1:piece.hp/piece.maxHp;
  return Math.max(0,invested*health*CONFIG.zombie.refunds.earlier);
}

function totalRefund(state,pieces) {
  const groups = new Map();
  for(const piece of pieces) {
    const group = groupOf(piece);
    groups.set(group,(groups.get(group)??0)+pieceRefund(state,piece));
  }
  return [...groups.values()].reduce((sum,value)=>sum+Math.floor(value),0);
}

export function refundOf(state,x,y) {
  const piece = state.zombie.structures.find(s=>s.x===x&&s.y===y);
  const pieces = piece?structurePieces(state,piece):[];
  return {refund:totalRefund(state,pieces),pieces:pieces.map(s=>s.id)};
}

function supplySummary(state) {
  return buildings(state).filter(s=>s.type==='farm'||s.type==='house').map(s=>{
    const access = buildingAccess(state,buildingPieces(state,s))[0];
    return {building:s.building,type:s.type,steps:access?.distance??Infinity,factor:access?.access.factor??0,housing:access?.access.housing??0};
  });
}

export function logisticsPreview(state,candidate,apply) {
  const before = supplySummary(state);
  const after = {...state,salvage:Number.MAX_SAFE_INTEGER,
    zombie:{...state.zombie,debug:undefined,structures:structuredClone(state.zombie.structures)}};
  const check = apply(after,candidate);
  return {ok:check.ok,reason:check.reason,before,after:supplySummary(after)};
}

function demolitionWarnings(state,pieces) {
  const removed = new Set(pieces), tiles = new Map(pieces.map(s=>[tileOf(s),s]));
  const next = {...state,zombie:{...state.zombie,structures:state.zombie.structures.filter(s=>!removed.has(s))}};
  const warnings = [];
  let standingCount = 0, cutOff = 0;
  for(const a of state.zombie.archers) if(a.hp>0) {
    const node = nodeOf(a), piece = tiles.get(node%N);
    if(piece&&node<2*N&&(!isSpan(piece)||node>=N)) standingCount++;
    const post = nodeOf(a.post??a);
    if(fromKeep(state,post)&&!fromKeep(next,post)) cutOff++;
  }
  if(standingCount) warnings.push(standingCount===1?'1 soldier is standing on selected structures':`${standingCount} soldiers are standing on selected structures`);
  if(cutOff) warnings.push(cutOff===1?'1 posted soldier would lose their route to the keep':`${cutOff} posted soldiers would lose their route to the keep`);
  const supplied = new Set(supplySummary(state).filter(s=>s.factor>0).map(s=>s.building));
  const disconnected = new Set(supplySummary(next).filter(s=>s.factor===0&&supplied.has(s.building)).map(s=>s.building));
  for(const s of buildings(next)) if(standing(s)&&disconnected.has(s.building))
    warnings.push(`${nameOf(s.type)} at ${s.x},${s.y} would lose food access`);
  return warnings;
}

export function selectDemolition(state,tiles,warn=true) {
  const none = {ok:false,pieces:[],count:0,refund:0,excluded:[],warnings:[]};
  if(state.phase!=='live') return {...none,reason:'Live campaign only'};
  if(!Array.isArray(tiles)) return {...none,reason:'Choose tiles to demolish'};
  const structures = state.zombie.structures, selected = new Map(), visited = new Set(), excluded = [];
  const byTile = new Map(structures.map(s=>[`${s.x},${s.y}`,s]));
  const spansByAnchor = new Map(), keep = state.zombie.keep, door = keepDoor(keep);
  for(const s of structures) if(isSpan(s)) for(const p of s.anchors) {
    const key = tileOf(p), spans = spansByAnchor.get(key)??new Map();
    spans.set(s.span,s);
    spansByAnchor.set(key,spans);
  }
  for(const tile of tiles) {
    if(!Number.isInteger(tile?.x)||!Number.isInteger(tile?.y)) continue;
    const {x,y} = tile;
    const key = `${x},${y}`;
    if(visited.has(key)) continue;
    visited.add(key);
    const s = byTile.get(key);
    if(x===door.x&&y===door.y) excluded.push({x,y,reason:'The keep door is permanent'});
    else if(x>=keep.x&&x<keep.x+keep.w&&y>=keep.y&&y<keep.y+keep.h) excluded.push({x,y,reason:'The keep is permanent'});
    else if(s?.type==='salvagebuilding') excluded.push({x,y,reason:'Salvage buildings cannot be demolished'});
    else if(s) {
      const id = groupOf(s), touched = selected.get(id)??[];
      touched.push(s);
      selected.set(id,touched);
    }
  }
  const pieces = [];
  let count = 0;
  // A selected span can disappear with its anchors. A span outside the
  // gesture still protects every piece of the structure it rests on.
  const groups = [...selected.values()].sort(([a],[b])=>Number(isSpan(b))-Number(isSpan(a)));
  for(const touched of groups) {
    const s = touched[0];
    const group = structurePieces(state,s);
    const resting = !isSpan(s)&&group.flatMap(p=>[...(spansByAnchor.get(tileOf(p))?.values()??[])]).find(span=>!selected.has(span.span));
    if(resting) {
      const span = resting.type==='drawbridge'?'drawbridge':'bridge';
      const reason = `Anchors a ${nameOf(resting.type).toLowerCase()}. Demolish the ${span} first`;
      for(const {x,y} of touched) excluded.push({x,y,reason});
    } else {
      pieces.push(...group);
      count++;
    }
  }
  return {ok:count>0,pieces,count,refund:totalRefund(state,pieces),excluded,warnings:warn&&count?demolitionWarnings(state,pieces):[]};
}

const nonnegative = value => Number.isFinite(value)&&value>=0;
function validPreparation(prep,index) {
  return Number.isSafeInteger(prep)&&prep>=0&&prep<=index;
}

export function migrateConstruction(state) {
  const z = state.zombie;
  if(z.projects!==undefined&&!Array.isArray(z.projects)) throw new Error('Invalid construction projects');
  for(const project of z.projects??[]) {
    if(project?.status==='planned') continue;
    if(project?.status!=='approved'||!Array.isArray(project.tiles)||
      !project.tiles.every(t=>t&&typeof t.done==='boolean'&&nonnegative(t.cost))||
      !Number.isFinite(project.salvage)||project.salvage!==project.tiles.reduce((sum,t)=>sum+t.cost,0))
      throw new Error('Invalid construction project');
    state.salvage += project.tiles.filter(t=>!t.done).reduce((sum,t)=>sum+t.cost,0);
  }
  if(!nonnegative(state.salvage)) throw new Error('Invalid Zombie Siege resources');
  if(!Array.isArray(z.civilians)) throw new Error('Invalid settlement economy');
  for(const c of z.civilians) if(c?.job==='construction') {c.job='idle';c.site=null;}
  delete z.projects;
  delete z.labour;
}

export function validateInvestments(state,version) {
  for(const piece of state.zombie.structures) {
    if(version<7) {
      piece.invest = [{prep:0,salvage:piece.cost}];
      delete piece.project;
    }
    const {invest,repair} = piece, index = state.siegeIndex;
    if(!Array.isArray(invest)||!invest.length||!invest.every(i=>i&&validPreparation(i.prep,index)&&nonnegative(i.salvage))||
      !Number.isFinite(invest.reduce((sum,i)=>sum+i.salvage,0))) throw new Error('Invalid structure investment ledger');
    if(repair!==undefined&&(!repair||!validPreparation(repair.prep,index)||!nonnegative(repair.hp)||!nonnegative(repair.salvage)))
      throw new Error('Invalid structure repair record');
  }
}
