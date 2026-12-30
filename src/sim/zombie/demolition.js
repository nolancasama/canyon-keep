// Survival city reclamation (SPEC §20).
import { CONFIG } from '../../config.js';
import { W, nodeAt } from './graph.js';
import { tiles } from './city-layout.js';
import { indexCity } from './city.js';
import { buildingById, buildingStatus, settlementFunctions, blastNoise } from './clearance.js';
import { orderCivilian } from './work.js';
import { reconcileSupports } from './blueprints.js';
import { collapseUnsupported } from './combat.js';

const rules = () => CONFIG.zombie.survival.city.demolition;
const fail = reason => ({ ok: false, reason });
const inside = (b, p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + b.h;
const humansInside = (z, b) => [z.player, ...z.civilians.filter(c => c.alive !== false), ...z.archers.filter(a => a.hp > 0), ...z.survivors.filter(g => g.state !== 'joined' && g.hp > 0)].some(p => inside(b, p));
const workshop = state => !!settlementFunctions(state).workshop;
const connected = (z, b) => z.structures.filter(p => inside(b, p) || p.anchors?.some(a => inside(b, a)));

function reason(state, b, method) {
  const z = state.zombie;
  if (!z.city || !b?.claimable) return 'Choose a standing building';
  if (b.id === z.city.refugeId) return 'Your refuge — it stays standing';
  if (b.id === z.hq?.candidateId) return 'This is your headquarters';
  const group = z.survivors.find(g => g.buildingId === b.id && g.state !== 'joined' && g.hp > 0);
  if (group) return group.state === 'hidden' ? 'Cannot demolish now' : 'Survivors are sheltering here';
  if (method === 'manual' && (!b.cleared || b.compromised)) return 'Clear the building first';
  if (method === 'controlled' && !workshop(state)) return 'Requires a Habitable warehouse';
  if (method === 'controlled' && state.salvage < rules().chargeSalvage) return 'Not enough salvage';
  return null;
}

export function demolitionStatus(state, id) {
  const z = state.zombie, b = buildingById(z, id), cost = rules().chargeSalvage;
  const manual = reason(state, b, 'manual'), controlled = reason(state, b, 'controlled');
  const warnings = [];
  if (b?.claimable) {
    const pieces = connected(z, b);
    if (pieces.length) warnings.push(`${pieces.length} connected structures will be destroyed`);
    const f = buildingStatus(state, id).function;
    if (f?.active) warnings.push(`Loses ${f.text.replace(' +', ' ').toLowerCase()}`);
    const count = z.caches.filter(c => c.buildingId === id && c.seen && c.amount > 0).length;
    if (count) warnings.push(`${count} unsearched container${count === 1 ? '' : 's'}`);
    warnings.push('Rubble will block the footprint until cleared');
  }
  const d = b?.demolition;
  return { manual: { ok: !manual, reason: manual }, controlled: { ok: !controlled, reason: controlled, cost }, warnings,
    active: d ? { ...d, held: humansInside(z, b) } : null };
}

export function orderDemolition(state, id, method) {
  const b = buildingById(state.zombie, id);
  if (!['manual', 'controlled'].includes(method)) return fail('Choose a demolition method');
  const why = reason(state, b, method);
  if (why) return fail(why);
  if (b.demolition) return fail('Demolition already ordered');
  const required = method === 'manual' ? rules().secondsPerTileStorey * b.w * b.h * b.floors : rules().plantSeconds;
  b.demolition = { method, progress: method === 'manual' ? (b.demolitionProgress ?? 0) : 0, required, planted: false, fuse: null };
  if (method === 'controlled') state.salvage -= rules().chargeSalvage;
  return { ok: true, reason: null };
}

export function cancelDemolition(state, id) {
  const b = buildingById(state.zombie, id);
  if (!b?.demolition) return { ok: false };
  if (b.demolition.method === 'manual') b.demolitionProgress = b.demolition.progress;
  delete b.demolition;
  return { ok: true };
}

export function demolitionWork(state, id, dt) {
  const b = buildingById(state.zombie, id), d = b?.demolition;
  if (!d || d.planted || !(dt > 0) || d.method === 'manual' && (!b.cleared || b.compromised)) return false;
  d.progress = Math.min(d.required, d.progress + dt);
  if (d.method === 'controlled' && d.progress >= d.required) { d.planted = true; d.fuse = rules().fuseSeconds; }
  return true;
}

export function orderDismantle(state, ids, id) {
  const z = state.zombie, b = buildingById(z, id), d = b?.demolition;
  if (!d || d.planted) return fail('No demolition work available');
  if (d.method === 'manual' && (!b.cleared || b.compromised)) return fail('Clear the building first');
  const door = b.doors.find(d => d.kind !== 'interior');
  const workers = (Array.isArray(ids) ? ids : [ids]);
  let assigned = 0, error;
  for (const worker of workers) {
    const result = orderCivilian(state, worker, { kind: 'move', x: door.outside % W, y: Math.floor(door.outside / W) });
    if (!result.ok) { error = result.reason; continue; }
    z.demolitionOrders = (z.demolitionOrders ?? []).filter(o => o.id !== worker);
    z.demolitionOrders.push({ id: worker, buildingId: id, goal: door.outside });
    assigned++;
  }
  return assigned ? { ok: true, reason: null } : fail(error ?? 'Choose living civilians');
}

function complete(state, b) {
  const z = state.zombie, method = b.demolition.method, footprint = tiles(b);
  for (const a of z.zombies) if (a.hp > 0 && inside(b, a)) a.hp = 0;
  const direct = connected(z, b), groups = new Set(direct.filter(p => p.building != null).map(p => p.building));
  const spans = new Set(direct.filter(p => p.span != null).map(p => p.span));
  const removed = new Set(z.structures.filter(p => direct.includes(p) || p.building != null && groups.has(p.building) || p.span != null && spans.has(p.span)));
  z.structures = z.structures.filter(p => !removed.has(p));
  z.blueprints = z.blueprints.filter(bp => !bp.tiles.some(p => inside(b, p)) && !bp.pieces.some(p => p.anchors?.some(a => inside(b, a))));
  reconcileSupports(state);
  collapseUnsupported(state);
  z.caches = z.caches.filter(c => c.buildingId !== b.id);
  z.candidates = z.candidates.filter(c => c.id !== b.id);
  Object.assign(b, { demolished: method, condition: 'collapsed', claimable: false, doors: [], status: 'demolished' });
  for (const { level } of b.storeys.slice(1)) for (const tile of footprint) {
    const node = nodeAt(tile, level);
    z.rubble[node] = z.fog.visible[node] = z.fog.explored[node] = 0;
    delete z.clearance[node];
  }
  delete b.layout; delete b.storeys; delete b.cores; delete b.demolition; delete b.demolitionProgress;
  z.demolitionRubble ??= {};
  for (const tile of footprint) { z.rubble[tile] = 1; z.demolitionRubble[tile] = method; }
  z.rubbleRevision++; z.structureRevision++;
  indexCity(state);
  const x = b.x + b.w / 2, y = b.y + b.h / 2;
  if (method === 'controlled') blastNoise(state, x, y);
  z.survivalNotice = { kind: 'demolished', id: b.id, method, x: b.x, y: b.y, w: b.w, h: b.h, time: state.time };
}

export function stepDemolition(state, dt) {
  const z = state.zombie;
  if (!z.city) return;
  z.demolitionOrders = (z.demolitionOrders ?? []).filter(o => {
    const c = z.civilians.find(c => c.id === o.id && c.alive !== false), b = buildingById(z, o.buildingId);
    if (!c || !b?.demolition || c.order?.kind !== 'move' || c.order.node !== o.goal) return false;
    if (c.work?.state === 'holding' && !c.sheltered && !z.alarm?.active) demolitionWork(state, b.id, dt);
    return !!b.demolition && !b.demolition.planted;
  });
  for (const b of z.city.buildings) {
    const d = b.demolition;
    if (!d) continue;
    const ready = d.method === 'manual' ? d.progress >= d.required && b.cleared && !b.compromised : d.planted;
    if (!ready) continue;
    if (humansInside(z, b)) {
      if (!d.held) z.survivalNotice = { kind: 'building', buildingId: b.id, text: 'Demolition held — people inside', time: state.time };
      d.held = true; continue;
    }
    d.held = false;
    if (d.method === 'controlled') d.fuse = Math.max(0, d.fuse - dt);
    if (d.method === 'manual' || d.fuse <= 0) complete(state, b);
  }
}
