import { CONFIG } from '../config.js';
import { WIDTH, HEIGHT } from '../data/map.js';
import { tileAt, structureAt, isWalkable, emit, blocksStructure } from './grid.js';
import { initializeMechanism, pruneLinks } from './mechanisms.js';
import { stageFor } from '../data/stages.js';
import { emergencyPlacement, placeEmergency } from './frontier/construction.js';
import { classAMaxHp } from './frontier/skills.js';

const ORTHOGONAL = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const failure = (reason, cost = 0) => ({ valid: false, ok: false, reason, cost });
const clientOwned = s => s && (!!s.owner || ['keep', 'house', 'farm'].includes(s.type));
const clientReason = 'The settlement owns houses, farms and the keep; player tools cannot change them';

function supported(state, tower, excludedId = null) {
  return ORTHOGONAL.some(([dx, dy]) => {
    const s = structureAt(state, tower.x + dx, tower.y + dy);
    return s && s.id !== excludedId && CONFIG.structures[s.type]?.supportsTower;
  });
}

function losesTowerSupport(state, target) {
  if (state.castle) return false;
  return state.structures.some(s => !s.destroyed && s.hp > 0 && s.type === 'tower' && tileAt(s.x, s.y, state) !== 'C' &&
    supported(state, s) && !supported(state, s, target.id));
}

// Gates and the keep are traversable for merchants; all other buildings block.
function tradeRoadRegion(state, candidate = null, starts = stageFor(state).map.spawns) {
  const blocked = (x, y) => {
    if (!isWalkable(x, y, state)) return true;
    const s = candidate && x >= candidate.x && y >= candidate.y &&
      x < candidate.x + candidate.w && y < candidate.y + candidate.h
      ? candidate : structureAt(state, x, y);
    return blocksStructure(s) && s.type !== 'gate' && s.type !== 'keep';
  };
  const seen = new Set();
  const queue = starts.filter(s => !blocked(s.x, s.y)).map(s => ({ x: s.x, y: s.y }));
  for (const s of queue) seen.add(s.y * WIDTH + s.x);
  for (let i = 0; i < queue.length; i++) {
    const { x, y } = queue[i];
    for (const [dx, dy] of ORTHOGONAL) {
      const nx = x + dx, ny = y + dy, key = ny * WIDTH + nx;
      if (seen.has(key) || blocked(nx, ny)) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return seen;
}

export function hasTradeRoad(state, candidate = null) {
  if(state.stageId==='frontier') return friendlyRoadRoutes(state,candidate).every(route=>route.ok);
  const seen = tradeRoadRegion(state, candidate);
  return state.structures.some(s => s.type === 'keep' && !s.destroyed && s.hp > 0 && seen.has(s.y * WIDTH + s.x));
}

// Authored/generated roads are the major road graph. Decorative features and
// paths to individual lots never create extra boundary-route requirements.
export function majorRoadExits(state) {
  const map=stageFor(state).map;
  const roads=map.roads??[],roadIds=new Set(roads.map(p=>p.y*WIDTH+p.x));
  const unwrittenEntries=map.spawns.filter(spawn=>!roadIds.has(spawn.y*WIDTH+spawn.x));
  return roads.filter(p=>p.x===0||p.y===0||p.x===WIDTH-1||p.y===map.map.length-1||
    unwrittenEntries.some(spawn=>Math.abs(spawn.x-p.x)+Math.abs(spawn.y-p.y)===1));
}

export function friendlyRoadRoutes(state,candidate=null) {
  const exits=majorRoadExits(state),keeps=state.structures.filter(s=>s.type==='keep'&&!s.destroyed&&s.hp>0);
  if(!exits.length) {
    const seen=tradeRoadRegion(state,candidate);
    return keeps.map(keep=>({keepId:keep.id,ok:seen.has(keep.y*WIDTH+keep.x),keep}));
  }
  return keeps.flatMap(keep=>{
    const seen=tradeRoadRegion(state,candidate,[{x:keep.x,y:keep.y}]);
    return exits.map(exit=>({keepId:keep.id,keep,exit,ok:seen.has(exit.y*WIDTH+exit.x)}));
  });
}

export function blockedRoadTiles(state) {
  if (state.phase !== 'prep') return [];
  const seen = tradeRoadRegion(state);
  if (hasTradeRoad(state)) return [];
  return state.structures.filter(s => !s.destroyed && s.hp > 0 && blocksStructure(s) && s.type !== 'gate' &&
    (CONFIG.structures[s.type]?.family === 'wall' || s.type === 'barricade') &&
    ORTHOGONAL.some(([dx, dy]) => seen.has((s.y + dy) * WIDTH + s.x + dx)))
    .map(s => ({ x: s.x, y: s.y }));
}

export function price(state, type) {
  const def = CONFIG.structures[type];
  if (!def) return 0;
  if (state?.castle && CONFIG.castle.prices[type] != null) return CONFIG.castle.prices[type];
  return def.cost;
}

export function refundValue(structure) {
  if (!structure || structure.destroyed || structure.hp <= 0) return 0;
  const health = structure.type === 'pendulum' ? 1 : structure.hp / structure.maxHp;
  return Math.round((structure.paidCost ?? structure.cost) * CONFIG.refundRate * health);
}

export function placement(state, type, x, y, { line = false } = {}) {
  if(state.stageId==='frontier'&&state.phase==='siege') return emergencyPlacement(state,type,x,y);
  if (CONFIG.structures[type] && !stageFor(state).allowedTools.includes(type) && !['keep','house','farm'].includes(type)) return failure(stageFor(state).id==='canyon'?'Select a construction tool':'This contract does not provide that tool');
  if (['keep', 'house', 'farm'].includes(type)) return failure(clientReason);
  const def = CONFIG.structures[type];
  if (!def || type === 'keep') return failure('Select a construction tool');
  const cost = price(state, type);
  if (state.phase !== 'prep') return failure('Construction is available during preparation', cost);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return failure('Choose a map tile', cost);
  if (state.structures.some(s => clientOwned(s) && x < s.x+s.w && x+def.w > s.x && y < s.y+s.h && y+def.h > s.y)) return failure(clientReason, cost);
  const existing = structureAt(state, x, y);
  const wallToTower = type === 'tower' && existing?.type === 'wall' &&
    !existing.owner && !existing.npcOwned && !existing.enemy;
  const interchangeable = existing && existing.type !== type && def.family &&
    def.family === CONFIG.structures[existing.type]?.family;
  if (interchangeable || wallToTower) {
    if(state.stageId==='frontier'&&!state.castle&&existing.autoGate&&type==='wall'&&
      !hasTradeRoad(state,{type,x,y,w:def.w,h:def.h,hp:classAMaxHp(state,type,def.hp)})) {
      return failure('Keep a friendly access route before replacing this road gate',cost);
    }
    if (wallToTower && !state.castle && tileAt(x, y, state) !== 'C' && !supported(state, { x, y }, existing.id)) {
      return failure('Canyon towers must adjoin a supporting wall', cost);
    }
    if (!def.supportsTower && losesTowerSupport(state, existing)) return failure('Would leave a canyon tower unsupported', cost);
    const refund = refundValue(existing), netCost = price(state, type) - refund;
    return { ...(state.gold < netCost ? failure('Not enough gold', netCost) :
      { valid: true, ok: true, reason: '', cost: netCost }), replacement: true,
      replacedId: existing.id, replacedType: existing.type, refund };
  }
  if (line && existing?.type === type) return { valid: true, ok: true, reason: '', cost: 0, skipped: true };
  if (type === 'pendulum') {
    const site = stageFor(state).map.sites.find(s => s.x === x && s.y === y);
    if (!site) return failure('Choose one of the three cliff mount sites', def.cost);
    if (state.pendulum) return failure('Only one Titan\'s Pendulum may be built', def.cost);
    if (state.gold < def.cost) return failure('Not enough gold', def.cost);
    return { valid: true, ok: true, reason: '', cost: def.cost, siteId: site.id };
  }
  for (let dy = 0; dy < def.h; dy++) for (let dx = 0; dx < def.w; dx++) {
    const tx = x + dx, ty = y + dy;
    if (stageFor(state).id==='canyon' ? tx < CONFIG.spawnSafeColumns : stageFor(state).map.spawns.some(s=>
      state.frontierMap||state.castle?Math.max(Math.abs(s.x-tx),Math.abs(s.y-ty))<CONFIG.spawnSafeColumns:Math.abs(s.x-tx)<CONFIG.spawnSafeColumns)) return failure('Keep the spawn approach clear', cost);
    if (!(state.castle ? '.Ch' : '.C').includes(tileAt(tx, ty, state))) return failure(state.castle ? 'Build on open ground or highland' : 'Build on canyon or castle floor', cost);
    if (structureAt(state, tx, ty)) return failure('Another structure occupies this tile', cost);
  }
  // Castle Builder towers stand alone; elsewhere they need a supporting wall.
  if (type === 'tower' && !state.castle && tileAt(x, y, state) !== 'C' && !supported(state, { x, y })) {
    return failure('Canyon towers must adjoin a supporting wall', def.cost);
  }
  if (state.gold < cost) return failure('Not enough gold', cost);
  return { valid: true, ok: true, reason: '', cost };
}

export function place(state, type, x, y, options) {
  if(state.stageId==='frontier'&&state.phase==='siege') return placeEmergency(state,type,x,y);
  const check = placement(state, type, x, y, options);
  if (!check.valid) return check;
  if (check.skipped) return check;
  const def = CONFIG.structures[type];
  const id = `${type}-${state.nextId++}`;
  let structure;
  if (type === 'pendulum') {
    const site = stageFor(state).map.sites.find(s => s.id === check.siteId);
    structure = { ...site, id, type, siteId: site.id,
      cost: def.cost, paidCost: def.cost, status: 'ready', angle: site.centerAngle-site.halfSweep,
      elapsed: 0, swingId: 0, hitIds: [] };
    state.pendulum = structure;
  } else {
    const maxHp=classAMaxHp(state,type,def.hp);
    structure = { id, type, x, y, w: def.w, h: def.h, hp: maxHp,
      maxHp, cost: price(state, type), paidCost: check.replacement ? price(state, type) : check.cost, destroyed: false };
    if(options?.autoGate) structure.autoGate=true;
    initializeMechanism(structure, options);
    if (check.replacement) state.structures.splice(state.structures.findIndex(s => s.id === check.replacedId), 1, structure);
    else state.structures.push(structure);
    pruneLinks(state);
    state.flowRevision = (state.flowRevision ?? 0) + 1;
    state.rubble = (state.rubble ?? []).filter(r => !(r.x === x && r.y === y));
  }
  state.gold -= check.cost;
  state.growthHighlight = null;
  emit(state, 'build', { structureId: id, typeOfStructure: type, x, y });
  return { ...check, structure };
}

export function lineTiles(x0, y0, x1, y1) {
  if (![x0, y0, x1, y1].every(Number.isInteger)) return [];
  const result = [{ x: x0, y: y0 }];
  let x = x0, y = y0;
  while (x !== x1) { x += Math.sign(x1 - x); result.push({ x, y }); }
  while (y !== y1) { y += Math.sign(y1 - y); result.push({ x, y }); }
  return result;
}

function lineType(state,type,x,y) {
  if(state.castle) return state.phase==='prep'&&['wall','highwall'].includes(type)&&state.castle.roads[`${x},${y}`]?'gate':type;
  return state.stageId==='frontier'&&state.phase==='prep'&&type==='wall'&&
    stageFor(state).map.roads?.some(p=>p.x===x&&p.y===y)?'gate':type;
}

export function previewLine(state, type, x0, y0, x1, y1) {
  const scratch = { ...state, structures: state.structures.map(s => ({ ...s, ...(s.links ? { links: [...s.links] } : {}) })),
    inhabitants: state.inhabitants?.map(p => ({ ...p })),
    rubble: [...(state.rubble ?? [])], ...(state.constructionSites?{constructionSites:state.constructionSites.map(s=>({...s})),emergency:{...state.emergency}}:{}), events: [], eventLog: [] };
  let outOfGold = false;
  const tiles = lineTiles(x0, y0, x1, y1).map(({ x, y }) => {
    const segmentType=lineType(state,type,x,y),autoGate=segmentType!==type;
    if (outOfGold) return { x, y, type:segmentType, autoGate, ...failure('Not enough gold') };
    const result = placement(scratch, segmentType, x, y, { line: true });
    if (result.valid) place(scratch, segmentType, x, y, { line: true, autoGate });
    else if (result.reason === 'Not enough gold') outOfGold = true;
    return { x, y, type:segmentType, autoGate, ...result };
  });
  const netCost=tiles.filter(t=>t.valid).reduce((n,t)=>n+t.cost,0);
  return { tiles, cost:netCost, netCost,
    autoGates:tiles.filter(t=>t.autoGate&&!t.skipped).length,
    totalCost: state.stageId==='frontier'?tiles.filter(t => t.valid&&!t.skipped).reduce((n, t) => n + price(state,t.type), 0):netCost,
    refund:tiles.filter(t=>t.valid).reduce((n,t)=>n+(t.refund??0),0),
    reason: tiles.find(t => !t.valid)?.reason ?? '' };
}

export function placeLine(state, type, x0, y0, x1, y1) {
  if (['keep', 'house', 'farm'].includes(type)) return failure(clientReason);
  if (!CONFIG.structures[type]?.line) return failure('This tool places one building at a time');
  const results = [];
  for (const { x, y } of lineTiles(x0, y0, x1, y1)) {
    const segmentType=lineType(state,type,x,y),autoGate=segmentType!==type;
    const result = place(state, segmentType, x, y, { line: true, autoGate });
    results.push({ x, y, type:segmentType, autoGate, ...result });
    if (!result.ok && result.reason === 'Not enough gold') break;
  }
  return { ok: results.some(r => r.ok && !r.skipped), placed: results.filter(r => r.ok && !r.skipped).length,
    results, reason: results.find(r => !r.ok)?.reason ?? '' };
}

export function demolish(state, x, y) {
  if (state.phase !== 'prep') return failure('Demolish during preparation only');
  const pendulum = state.pendulum?.x === x && state.pendulum?.y === y ? state.pendulum : null;
  const target = pendulum ?? structureAt(state, x, y) ?? state.structures.find(s =>
    (s.destroyed || s.hp <= 0) && x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h);
  if (clientOwned(target)) return failure(clientReason);
  if (!target) return failure('Choose a player structure');
  if (!pendulum && CONFIG.structures[target.type]?.supportsTower && losesTowerSupport(state, target)) {
    return failure('Would leave a canyon tower unsupported');
  }
  const refund = refundValue(target);
  if (pendulum) state.pendulum = null;
  else state.structures.splice(state.structures.indexOf(target), 1);
  pruneLinks(state);
  state.rubble = (state.rubble ?? []).filter(r => r.id !== target.id);
  state.gold += refund;
  state.flowRevision = (state.flowRevision ?? 0) + 1;
  emit(state, 'demolish', { structureId: target.id, x, y, refund });
  return { ok: true, valid: true, reason: '', refund };
}

export function repairCost(structure) {
  if (clientOwned(structure)) return 0;
  if (!structure || structure.destroyed || structure.hp <= 0) return 0;
  return Math.ceil(structure.cost * CONFIG.repairRate * (structure.maxHp - structure.hp) / structure.maxHp);
}

export function repair(state, x, y) {
  if (state.phase !== 'prep') return failure('Repair during preparation only');
  const target = structureAt(state, x, y);
  const reserved = state.structures.find(s => clientOwned(s) && x >= s.x && y >= s.y && x < s.x+s.w && y < s.y+s.h);
  if (reserved) return failure(clientReason);
  if (!target) return failure('Choose a damaged structure');
  const cost = repairCost(target);
  if (state.gold < cost) return failure('Not enough gold', cost);
  state.gold -= cost;
  target.hp = target.maxHp;
  return { ok: true, valid: true, reason: '', cost };
}

export function repairAll(state) {
  if (state.phase !== 'prep') return failure('Repair during preparation only');
  const cost = state.structures.reduce((n, s) => n + repairCost(s), 0);
  if (state.gold < cost) return failure('Not enough gold', cost);
  state.gold -= cost;
  for (const s of state.structures) if (!clientOwned(s) && !s.destroyed && s.hp > 0) s.hp = s.maxHp;
  return { ok: true, valid: true, reason: '', cost };
}

export function capacity(state) {
  return state.structures.reduce((totals, s) => {
    if (!s.destroyed && s.hp > 0) {
      totals.housing += CONFIG.structures[s.type]?.housing ?? 0;
      totals.food += CONFIG.structures[s.type]?.food ?? 0;
    }
    return totals;
  }, { housing: 0, food: 0 });
}

export function readiness(state) {
  if(state.castle) {
    const keep=state.structures.find(s=>s.type==='keep'&&!s.destroyed&&s.hp>0);
    return [{id:'keep',ok:!!keep,message:keep?'Keep placed':'Place the keep in the central construction zone'}];
  }
  if(state.stageId==='frontier') return friendlyRoadRoutes(state).map(route=>({
    id:'tradeRoad',keepId:route.keepId,exit:route.exit,ok:route.ok,
    message:`Mandatory route: ${route.keep.label??route.keepId} to road exit${route.exit?` (${route.exit.x}, ${route.exit.y})`:''} — ${route.ok?'accessible':'inaccessible to friendly units. Install a gate.'}`,
  }));
  const road = hasTradeRoad(state);
  return [
    { id: 'tradeRoad', ok: road, message: road ? 'Castle entrance accessible' : 'Castle entrance blocked. Install a gate to create a route to the keep.' },
  ];
}

export function canStart(state) {
  if (state.phase !== 'prep') return failure('Finish the current siege first');
  const unmet = readiness(state).filter(r => !r.ok);
  if (unmet.length) return failure(unmet.map(r => r.message).join(' · '));
  return { ok: true, valid: true, reason: '' };
}
