// Worker construction from blueprints (DESIGN_DECISIONS 2026-12-21, D).
// A placement, upgrade or conversion is planned on a draft of the state: the
// pieces it would add or replace become blueprints, grouped per structure.
// The cost is paid at once; the pieces join the world only when builders
// finish and the footprint is clear. Blueprints are walkable and inert.
import { CONFIG } from '../../config.js';
import { W, carriesDeck, isSpan, pieceHeight } from './graph.js';
import { footprintOccupancy, applyFootprintMoves } from './occupancy.js';
import { recordBlueprintTransaction, pruneBlueprintHistory, clearHistory } from './construction.js';

const rules = () => CONFIG.zombie.construction;
const fail = reason => ({ ok: false, reason });
const tileOf = p => p.y * W + p.x;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const groupKey = s => s.building != null ? `b${s.building}` : s.span != null ? `s${s.span}` : `p${s.id}`;
const investTotal = s => (s?.invest ?? []).reduce((sum, i) => sum + i.salvage, 0);
const SOLID_FREE = new Set(['charge']);
export const blueprintSeconds = type => rules().buildSeconds[type] ?? rules().defaultSeconds;

function completedLog(z) {
  if (!Object.hasOwn(z, 'blueprintEvents')) Object.defineProperty(z, 'blueprintEvents', { value: [], writable: true, configurable: true });
  return z.blueprintEvents;
}

export function reservedBlueprint(state, x, y) {
  return (state.zombie.blueprints ?? []).find(bp => bp.tiles.some(p => p.x === x && p.y === y)) ?? null;
}

// Only placement reads this projection. A draft already has the projected
// structures, including any earlier edits in the same stroke.
export function plannedAt(state, x, y) {
  const z = state.zombie;
  if (!z.blueprintPlanning) {
    const piece = reservedBlueprint(state, x, y)?.pieces.find(p => p.x === x && p.y === y);
    if (piece) return piece;
  }
  return z.structures.find(p => p.x === x && p.y === y);
}

export function plannedStructures(state) {
  const z = state.zombie;
  if (z.blueprintPlanning || !z.blueprints?.length) return z.structures;
  const replaced = new Set(z.blueprints.flatMap(bp => bp.replaces));
  return [...z.structures.filter(s => !replaced.has(s.id)), ...z.blueprints.flatMap(bp => bp.pieces)];
}

const waiting = 'Waiting for supports';
const ready = 'Waiting for builders';

// The stored deck height and paid landing must still fit the two supports.
// A span can never support another span, even while both are plans.
function spanSupports(state, bp) {
  const span = bp.pieces[0], ids = new Set();
  if (!isSpan(span) || span.type !== bp.type || !Array.isArray(span.anchors) || span.anchors.length !== 2) return null;
  const heights = [];
  for (const { x, y } of span.anchors) {
    const anchor = plannedAt(state, x, y), plan = reservedBlueprint(state, x, y);
    if (!carriesDeck(anchor) || isSpan(anchor) || isSpan(plan)) return null;
    if (plan) {
      if (plan.replaces.some(id => !carriesDeck(state.zombie.structures.find(s => s.id === id)))) return null;
      ids.add(plan.id);
    }
    const height = pieceHeight(anchor);
    heights.push(height);
    if (height === span.height) continue;
    if (span.type !== 'bridge' || height !== span.height + 1 ||
        !bp.pieces.some(p => Math.abs(p.x - x) + Math.abs(p.y - y) === 1 &&
          p.cost >= (CONFIG.zombie.prices.bridge + CONFIG.zombie.bridgeLandingCost) *
            (state.zombie.city ? CONFIG.zombie.survival.city.functions.workshopCostFactor : 1))) return null;
  }
  return Math.min(...heights) === span.height ? [...ids] : null;
}

export function supportRemoved(state, bp) {
  const log = completedLog(state.zombie);
  const name = bp.type === 'bridge' ? 'Bridge' : 'Drawbridge';
  log.push({ id: bp.id, type: bp.type, tiles: bp.tiles, time: state.time, message: `${name} plan cancelled: its support was removed` });
  if (log.length > 20) log.shift();
}

export function reconcileSupports(state, cancelled = []) {
  const z = state.zombie, removed = [];
  for (const bp of z.blueprints ?? []) {
    if (!isSpan(bp)) continue;
    const supports = bp.waitingFor?.some(id => cancelled.includes(id)) ? null : spanSupports(state, bp);
    if (!supports) {
      removed.push(bp);
      refundBlueprint(state, bp);
      supportRemoved(state, bp);
    } else if (supports.length) {
      bp.waitingFor = supports;
      bp.status = waiting;
      bp.workers = 0;
    } else if (bp.status === waiting) {
      delete bp.waitingFor;
      bp.status = ready;
    }
  }
  return removed;
}

// mutate(draft, record) is the ordinary placement code. It runs against a
// draft whose structures and clearance are copies; everything else it
// touches (salvage, nextId) is read back from the draft.
export function planConstruction(state, kind, settle, mutate) {
  const z = state.zombie;
  const projected = plannedStructures(state);
  const draft = { ...state, zombie: { ...z, structures: structuredClone(projected), clearance: { ...z.clearance }, blueprintPlanning: true } };
  const result = mutate(draft, () => {});
  if (!result.ok) return result;
  const before = new Map(projected.map(s => [s.id, s])), after = new Map(draft.zombie.structures.map(s => [s.id, s]));
  const groups = new Map();
  const group = s => { const key = groupKey(s); if (!groups.has(key)) groups.set(key, { pieces: [], replaces: new Set(), added: 0 }); return groups.get(key); };
  for (const s of draft.zombie.structures) {
    const old = before.get(s.id);
    if (old && same(old, s)) continue;
    const g = group(s);
    g.pieces.push(s);
    if (old) { g.replaces.add(s.id); g.added += investTotal(s) - investTotal(old); }
    else g.added += s.invest?.at(-1)?.salvage ?? 0;
  }
  // Pieces the draft removed belong to the structure that took their tile.
  for (const old of projected) if (!after.has(old.id)) {
    const heir = [...groups.values()].find(g => g.pieces.some(s => s.x === old.x && s.y === old.y));
    if (heir) heir.replaces.add(old.id);
  }
  if (!groups.size) return result;
  const cost = state.salvage - draft.salvage;
  const list = [...groups.values()];
  // Whole salvage per blueprint; any rounding remainder sits on the first.
  const shares = list.map(g => Math.max(0, Math.round(g.added)));
  shares[0] += cost - shares.reduce((a, b) => a + b, 0);
  state.salvage = draft.salvage;
  state.nextId = draft.nextId;
  const previous = [];
  const made = list.map((g, i) => {
    const pieces = g.pieces.sort((a, b) => a.id - b.id), type = pieces[0].type;
    const bp = reservedBlueprint(state, pieces[0].x, pieces[0].y);
    if (bp) {
      previous.push(structuredClone(bp));
      const seconds = blueprintSeconds(type);
      const progress = Math.min(1 - Number.EPSILON, bp.progress * bp.seconds / seconds);
      Object.assign(bp, { type, pieces: structuredClone(pieces), cost: bp.cost + shares[i], seconds, progress });
      if (bp.status === 'Waiting for footprint clearance') bp.status = ready;
      return bp;
    }
    return { id: state.nextId++, type, kind, tiles: pieces.map(s => ({ x: s.x, y: s.y })), pieces: structuredClone(pieces),
      replaces: [...g.replaces].sort((a, b) => a - b), cost: shares[i], progress: 0, workers: 0,
      status: 'Waiting for builders', priority: false, placedAt: state.time, seconds: blueprintSeconds(type) };
  });
  z.blueprints.push(...made.filter(bp => !z.blueprints.includes(bp)));
  previous.push(...reconcileSupports(state));
  recordBlueprintTransaction(state, kind, made, result.label, previous);
  // Salvage changed and builders have work: refresh staffing and autosave.
  settle(state);
  return { ...result, blueprints: made.map(bp => bp.id) };
}

// Keep upgrades (DESIGN_DECISIONS 2026-12-23) are a blueprint of their own
// kind: no pieces, the keep's footprint as the site. Builders work from the
// ground around it; the keep stays fully in use until the work is done.
export const keepBlueprint = state => (state.zombie.blueprints ?? []).find(bp => bp.kind === 'keep') ?? null;
export function startKeepUpgrade(state, level, cost) {
  const z = state.zombie, k = z.keep, spec = CONFIG.zombie.keepLevels[level - 1];
  const tiles = [];
  for (let y = k.y; y < k.y + k.h; y++) for (let x = k.x; x < k.x + k.w; x++) tiles.push({ x, y });
  state.salvage -= cost;
  const bp = { id: state.nextId++, type: 'keep', kind: 'keep', level, tiles, pieces: [], replaces: [], cost, progress: 0, workers: 0,
    status: 'Waiting for builders', priority: true, placedAt: state.time, seconds: spec.buildSeconds };
  z.blueprints.push(bp);
  return bp;
}
// The new level's benefits. Maximum HP rises by the difference only, so an
// upgrade is never a repair; damage taken before or during the work stays.
export function applyKeepLevel(state, level) {
  const keep = state.zombie.keep, spec = CONFIG.zombie.keepLevels[level - 1];
  const maxHp = Math.round(CONFIG.zombie.keepHp * spec.hpMult), doorMaxHp = Math.round(CONFIG.zombie.doorHp * spec.doorMult);
  keep.level = level;
  keep.hp += maxHp - keep.maxHp; keep.maxHp = maxHp;
  keep.door.hp += doorMaxHp - keep.door.maxHp; keep.door.maxHp = doorMaxHp;
  clearHistory(state);
}
function completeKeep(state, bp, settle) {
  const z = state.zombie;
  z.blueprints = z.blueprints.filter(b => b !== bp);
  if (bp.level !== z.keep.level + 1) return { ok: false, reason: 'Keep level changed' };
  applyKeepLevel(state, bp.level);
  bp.status = 'Complete'; bp.progress = 1;
  const log = completedLog(z);
  log.push({ id: bp.id, type: 'keep', level: bp.level, tiles: bp.tiles, time: state.time });
  if (log.length > 20) log.shift();
  settle(state);
  return { ok: true, id: bp.id, level: bp.level };
}

// Builders finished: the planned pieces replace what they upgrade, once no
// one stands in the way (stage A occupancy rules decide who steps aside).
export function completeBlueprint(state, bp, settle) {
  const z = state.zombie;
  if (bp.status === waiting || !z.blueprints.includes(bp)) return fail('Waiting for supports');
  if (bp.kind === 'keep') return completeKeep(state, bp, settle);
  const current = new Map(z.structures.map(s => [s.id, s]));
  if (bp.replaces.some(id => !current.has(id))) {
    // What it upgraded is gone (demolished); the planned work is void.
    state.salvage += Math.max(0, bp.cost);
    z.blueprints = z.blueprints.filter(b => b !== bp);
    reconcileSupports(state);
    pruneBlueprintHistory(state);
    return { ok: false, reason: 'The structure it upgraded is gone' };
  }
  const solid = bp.pieces.filter(s => !SOLID_FREE.has(s.type) && !bp.replaces.includes(s.id));
  const occupancy = solid.length ? footprintOccupancy(state, solid) : { ok: true, moves: [] };
  if (!occupancy.ok) { bp.status = 'Waiting for footprint clearance'; return occupancy; }
  applyFootprintMoves(occupancy);
  const pieces = bp.pieces.map(planned => {
    const s = structuredClone(planned), old = current.get(s.id);
    // An upgrade keeps the damage taken while it was being built.
    if (old && old.maxHp > 0) {
      s.hp = s.maxHp * Math.min(1, old.hp / old.maxHp);
      s.destroyed = old.destroyed; s.rubble = old.rubble;
    }
    if (s.damagedAt === undefined && old?.damagedAt !== undefined) s.damagedAt = old.damagedAt;
    return s;
  });
  const replaced = new Set(bp.replaces.filter(id => !pieces.some(s => s.id === id)));
  const structures = z.structures.filter(s => !replaced.has(s.id));
  for (const s of pieces) {
    const old = current.get(s.id);
    if (old) {
      // In-place upgrade: the structure keeps its identity.
      for (const key of Object.keys(old)) if (!Object.hasOwn(s, key)) delete old[key];
      Object.assign(old, s);
      delete z.clearance[tileOf(s)];
      continue;
    }
    const index = structures.findIndex(p => p.id > s.id);
    if (index === -1) structures.push(s); else structures.splice(index, 0, s);
    delete z.clearance[tileOf(s)];
  }
  z.structures = structures;
  z.blueprints = z.blueprints.filter(b => b !== bp);
  reconcileSupports(state);
  bp.status = 'Complete'; bp.progress = 1;
  const log = completedLog(z);
  log.push({ id: bp.id, type: bp.type, tiles: bp.tiles, time: state.time });
  if (log.length > 20) log.shift();
  pruneBlueprintHistory(state);
  settle(state);
  return { ok: true, id: bp.id };
}

// Debug sandbox and headless fixtures: everything planned is built now.
export function completeBlueprints(state, settle) {
  for (const bp of [...(state.zombie.blueprints ?? [])]) {
    if (bp.status === waiting || !state.zombie.blueprints.includes(bp)) continue;
    bp.progress = 1; completeBlueprint(state, bp, settle);
  }
  return { ok: true, remaining: state.zombie.blueprints.length };
}

export function setBlueprintPriority(state, id, high = true) {
  const bp = state.zombie.blueprints.find(b => b.id === id);
  if (!bp) return fail('No such blueprint');
  bp.priority = !!high;
  return { ok: true, priority: bp.priority };
}

// Cancelling returns cost × (1 − 0.25 × progress), whole salvage only.
function refundBlueprint(state, bp) {
  const share = 1 - rules().cancelPenalty * bp.progress;
  const refund = bp.cost >= 0 ? Math.floor(bp.cost * share) : -Math.min(state.salvage, -bp.cost);
  state.salvage += refund;
  state.zombie.blueprints = state.zombie.blueprints.filter(b => b !== bp);
  return refund;
}

export function cancelBlueprint(state, id) {
  const bp = state.zombie.blueprints.find(b => b.id === id);
  if (!bp) return fail('No such blueprint');
  const refund = refundBlueprint(state, bp);
  reconcileSupports(state, [id]);
  pruneBlueprintHistory(state, true);
  return { ok: true, refund };
}

export function blueprintModels(state) {
  const exp = rules().workerExponent;
  return (state.zombie.blueprints ?? []).map(bp => ({
    id: bp.id, type: bp.type, kind: bp.kind, tiles: bp.tiles.map(p => ({ ...p })), progress: bp.progress, workers: bp.workers,
    status: bp.status, priority: bp.priority, cost: bp.cost, ...(bp.kind === 'keep' ? { level: bp.level } : {}),
    ...(bp.waitingFor ? { waitingFor: [...bp.waitingFor] } : {}),
    secondsRemaining: bp.workers > 0 ? (1 - bp.progress) * bp.seconds / bp.workers ** exp : null,
  }));
}

const STATUSES = new Set([ready, waiting, 'Interrupted by danger', 'Waiting for safe access', 'Waiting for footprint clearance', 'Keep under attack', 'Paused by the alarm']);
export function validateBlueprints(state, ids) {
  const z = state.zombie;
  if (z.blueprints === undefined) z.blueprints = [];
  if (!Array.isArray(z.blueprints) || !Number.isSafeInteger(z.builderCrew) || z.builderCrew < 0) throw new Error('Invalid blueprints');
  const tiles = new Set(), structureIds = new Set(z.structures.map(s => s.id));
  for (const bp of z.blueprints) {
    if (bp?.kind === 'keep') {
      if (!Number.isSafeInteger(bp.id) || ids.has(bp.id) || bp.type !== 'keep' || bp.level !== z.keep.level + 1 || !CONFIG.zombie.keepLevels[bp.level - 1] ||
          z.blueprints.filter(b => b?.kind === 'keep').length !== 1 || !Array.isArray(bp.tiles) || !bp.tiles.length ||
          !bp.tiles.every(p => p.x >= z.keep.x && p.x < z.keep.x + z.keep.w && p.y >= z.keep.y && p.y < z.keep.y + z.keep.h) ||
          !Array.isArray(bp.pieces) || bp.pieces.length || !Array.isArray(bp.replaces) || bp.replaces.length ||
          !Number.isSafeInteger(bp.cost) || bp.cost < 0 || !Number.isFinite(bp.progress) || bp.progress < 0 || bp.progress > 1 ||
          typeof bp.priority !== 'boolean' || !Number.isFinite(bp.placedAt) || !(bp.seconds > 0) ||
          !(STATUSES.has(bp.status) || /^Building \(\d+\)$/.test(bp.status))) throw new Error('Invalid blueprint');
      ids.add(bp.id); bp.workers = 0;
      continue;
    }
    if (!bp || !Number.isSafeInteger(bp.id) || ids.has(bp.id) || typeof bp.type !== 'string' || !['build', 'upgrade'].includes(bp.kind) ||
        !Array.isArray(bp.tiles) || !bp.tiles.length || !Array.isArray(bp.pieces) || bp.pieces.length !== bp.tiles.length ||
        !Array.isArray(bp.replaces) || !bp.replaces.every(id => structureIds.has(id)) ||
        !Number.isFinite(bp.cost) || !Number.isFinite(bp.progress) || bp.progress < 0 || bp.progress > 1 ||
        typeof bp.priority !== 'boolean' || !Number.isFinite(bp.placedAt) || !(bp.seconds > 0) ||
        !(STATUSES.has(bp.status) || /^Building \(\d+\)$/.test(bp.status))) throw new Error('Invalid blueprint');
    ids.add(bp.id);
    for (const [i, p] of bp.tiles.entries()) {
      const s = bp.pieces[i];
      if (!Number.isInteger(p?.x) || !Number.isInteger(p?.y) || p.x < 0 || p.y < 0 || p.x >= W || p.y >= W || tiles.has(tileOf(p)) ||
          !s || s.x !== p.x || s.y !== p.y || !Number.isSafeInteger(s.id) || !(s.maxHp > 0) || !Array.isArray(s.invest)) throw new Error('Invalid blueprint');
      tiles.add(tileOf(p));
      if (!bp.replaces.includes(s.id)) { if (ids.has(s.id)) throw new Error('Invalid blueprint'); ids.add(s.id); }
    }
    bp.workers = 0;
  }
  for (const bp of z.blueprints) {
    if (bp.waitingFor === undefined && bp.status !== waiting) {
      if (isSpan(bp) && spanSupports(state, bp)?.length) throw new Error('Invalid blueprint supports');
      continue;
    }
    if (!isSpan(bp) || bp.status !== waiting || bp.progress !== 0 || !Array.isArray(bp.waitingFor) || !bp.waitingFor.length ||
        !bp.waitingFor.every(id => z.blueprints.some(b => b.id === id && !isSpan(b) && b.kind !== 'keep')) ||
        !same(bp.waitingFor, spanSupports(state, bp))) throw new Error('Invalid blueprint supports');
  }
}
