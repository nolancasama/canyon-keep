import { W, N, graph, centerOf } from './graph.js';

const tile = unit => Math.floor(unit.y)*W+Math.floor(unit.x);
const active = unit => unit.alive !== false && (unit.hp === undefined || unit.hp > 0);
const ground = unit => (unit.layer ?? 0) === 0 && Number.isFinite(unit.x) && Number.isFinite(unit.y) && !unit.sheltered;
const refusal = {ok:false,reason:'Someone is standing there and cannot step aside'};

// Preflight is side-effect free, including when called by history previews.
export function footprintOccupancy(state, pieces, reserved = null) {
  const footprint = new Set(pieces.map(p=>p.y*W+p.x));
  if (!footprint.size) return {ok:true,moves:[]};
  const z = state.zombie, nav = graph({...state,zombie:{...z}});
  const humans = [...(z.civilians??[]),...(z.archers??[])].filter(u=>active(u)&&ground(u));
  const allZombies = (z.zombies??[]).filter(u=>active(u)&&Number.isFinite(u.x)&&Number.isFinite(u.y));
  if (allZombies.some(u=>footprint.has(tile(u)))) return refusal;
  const zombies = allZombies.filter(ground);
  const occupied = new Set([...humans,...zombies].map(tile));
  const moves = [];
  for (const unit of humans) {
    const start = tile(unit);
    if (!footprint.has(start)) continue;
    const candidates = (nav.adj[start]??[]).map(edge=>edge.node).filter(n=>n<N&&nav.walk[n]&&!footprint.has(n)&&!reserved?.has(n)&&!occupied.has(n)&&
      Math.abs(n%W-start%W)+Math.abs(Math.floor(n/W)-Math.floor(start/W))===1);
    candidates.sort((a,b)=>Math.hypot(unit.x-(a%W+.5),unit.y-(Math.floor(a/W)+.5))-Math.hypot(unit.x-(b%W+.5),unit.y-(Math.floor(b/W)+.5))||a-b);
    if (!candidates.length) return refusal;
    const target = candidates[0]; occupied.add(target); moves.push({unit,target});
  }
  return {ok:true,moves};
}

export function applyFootprintMoves(plan) {
  for (const {unit,target} of plan.moves) {
    // A ground soldier's post on the footprint would lead it back inside.
    if (unit.post && (unit.post.layer ?? 0) === 0 && Math.floor(unit.post.x) === Math.floor(unit.x) && Math.floor(unit.post.y) === Math.floor(unit.y))
      unit.post = centerOf(target);
    Object.assign(unit,centerOf(target));
    if (Object.hasOwn(unit,'node')) unit.node=target;
    unit.route=null;
    delete unit.climb; delete unit._moveTo;
    if (unit.work) {unit.work.path=null; unit.work.revision=''; unit.work.transition=null;}
    if (unit.evacuation) {unit.evacuation.path=null; unit.evacuation.rubbleRevision=-1;}
  }
}
