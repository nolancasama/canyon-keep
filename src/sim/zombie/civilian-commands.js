// Direct civilian control (DESIGN_DECISIONS 2026-12-23, SPEC §16.45): what a
// click on a tile means for the selected civilians, and orders for a group.
// Every order goes through orderCivilian, so staffing, capacity, danger and
// the alarm follow one set of rules.
import { graph, friendlyGraph, route } from './graph.js';
import { terrainSize, siteAt } from './terrain.js';
import { orderCivilian, previewClearance } from './work.js';

const fail = reason => ({ ok: false, reason });
const living = c => c.alive !== false;
const nodeOf = (c, width, size) => c.node ?? Math.floor(c.y) * width + Math.floor(c.x) + (c.layer ?? 0) * size;

function moveNode(state, x, y, layer) {
  const { width, height } = terrainSize(state), size = width * height;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return null;
  const tile = y * width + x, nav = friendlyGraph(graph(state));
  if (layer === 1) return nav.decks[tile] || nav.roof[tile] ? size + tile : null;
  const node = layer * size + tile;
  return nav.walk[node] ? node : null;
}

/**
 * The actions a click on (x, y, layer) offers the selected civilians, most
 * likely first. An empty list means nothing sensible: `reason` says why.
 */
export function civilianActions(state, ids, x, y, layer = 0) {
  if (state.phase !== 'live') return { actions: [], reason: 'Live campaign only' };
  if (state.zombie.alarm?.active) return { actions: [], reason: 'Civilians shelter while the alarm sounds' };
  const z = state.zombie, people = ids.map(id => z.civilians.find(c => c.id === id && living(c))).filter(Boolean);
  if (!people.length) return { actions: [], reason: 'Choose a living civilian' };
  const { width, height } = terrainSize(state), size = width * height, actions = [];
  const k = z.keep, onKeep = x >= k.x && y >= k.y && x < k.x + k.w && y < k.y + k.h;
  const carrying = people.some(c => (c.work?.load ?? 0) + (c.carry ?? 0) > 0 && !c.sheltered);
  const blueprint = (z.blueprints ?? []).find(b => b.status !== 'Complete' && b.status !== 'Waiting for supports' && b.progress < 1 && b.tiles.some(p => p.x === x && p.y === y));
  if (onKeep) {
    actions.push({ kind: 'shelter', label: 'Take shelter', order: { kind: 'shelter' } });
    if (carrying) actions.push({ kind: 'deliver', label: 'Deliver salvage', order: { kind: 'deliver' } });
    if (blueprint) actions.push({ kind: 'build', label: 'Help build the keep upgrade', order: { kind: 'build', blueprint: blueprint.id } });
    return { actions };
  }
  if (blueprint) return { actions: [{ kind: 'build', label: 'Help build', order: { kind: 'build', blueprint: blueprint.id } }] };
  const site = siteAt(state, x, y);
  if (site?.discovered) {
    if (site.reserve > 0) return { actions: [{ kind: 'salvage', label: 'Gather salvage', order: { kind: 'salvage', site: site.id } }] };
  }
  const farm = z.structures.find(s => s.type === 'farm' && s.x === x && s.y === y && !s.destroyed && s.hp > 0);
  if (farm) return { actions: [{ kind: 'farm', label: 'Work this farm', order: { kind: 'farm', building: farm.building } }] };
  if (layer !== 1 && !site && previewClearance(state, { mode: 'tile', layer, from: { x, y } }).tiles?.length)
    return { actions: [{ kind: 'clear', label: 'Clear rubble', order: { kind: 'clear', x, y, ...(layer && { layer }) } }] };
  const node = moveNode(state, x, y, layer);
  if (node == null) return { actions: [], reason: 'Civilians cannot stand there' };
  // One reachable civilian is enough to offer the move.
  if (!people.some(c => !c.work || nodeOf(c, width, size) === node || route(state, nodeOf(c, width, size), [node]))) return { actions: [], reason: 'No route there' };
  return { actions: [{ kind: 'move', label: 'Move here', order: { kind: 'move', x, y, layer } }] };
}

// Nearby distinct tiles for a group, nearest first (Chebyshev rings).
function ring(x, y, radius, accept) {
  const out = [];
  for (let r = 0; r <= radius; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const p = { x: x + dx, y: y + dy };
    if (accept(p)) out.push(p);
  }
  return out;
}

/**
 * One order for several civilians. Moves spread over nearby free tiles and
 * clearing spreads over nearby rubble, one tile each; work places stop at the
 * workplace's capacity. Returns who was ordered and who was refused, and why.
 */
export function orderCivilians(state, ids, order = {}) {
  if (!Array.isArray(ids) || !ids.length) return fail('Choose civilians');
  const unique = [...new Set(ids)], assigned = [], refused = [];
  if (unique.length === 1) {
    const r = orderCivilian(state, unique[0], order);
    return r.ok ? { ...r, assigned: [unique[0]], refused: [] } : { ...r, assigned: [], refused: [{ id: unique[0], reason: r.reason }] };
  }
  if (order.kind === 'move' || order.kind === 'clear') {
    const layer = state.zombie.city ? order.layer ?? 0 : order.layer === 1 ? 1 : 0, taken = new Set();
    const { width, height } = terrainSize(state);
    const spots = order.kind === 'move'
      ? ring(order.x, order.y, 3, p => moveNode(state, p.x, p.y, layer) != null)
      : ring(order.x, order.y, 2, p => !!previewClearance(state, { mode: 'tile', layer, from: p }).tiles?.length || Object.hasOwn(state.zombie.clearance, layer * width * height + p.y * width + p.x));
    if (!spots.length) return fail(order.kind === 'move' ? 'Civilians cannot stand there' : 'Choose discovered rubble outside a salvage site');
    for (const id of unique) {
      let last = order.kind === 'move' ? 'No free place nearby' : 'No more rubble nearby';
      // A few tries each, so one blocked tile does not strand the rest.
      for (const p of spots.filter(p => !taken.has(`${p.x},${p.y}`)).slice(0, 6)) {
        const r = orderCivilian(state, id, { ...order, x: p.x, y: p.y, layer });
        if (r.ok) { taken.add(`${p.x},${p.y}`); assigned.push(id); last = null; break; }
        last = r.reason;
        if (!/route|stand|rubble/i.test(r.reason ?? '')) break;
      }
      if (last) refused.push({ id, reason: last });
    }
  } else {
    for (const id of unique) {
      const r = orderCivilian(state, id, order);
      if (r.ok) assigned.push(id); else refused.push({ id, reason: r.reason });
    }
  }
  return { ok: assigned.length > 0, kind: order.kind, assigned, refused, ...(assigned.length ? {} : { reason: refused[0]?.reason ?? 'No civilian could take the order' }) };
}
