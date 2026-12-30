import { CONFIG } from '../../config.js';
import { N, W, graph, isGate, nodeOf, route } from './graph.js';
import { threatAt } from './stance.js';
import { pressureStatus } from './pressure.js';
import { ACTIONS, LETTERS, actionTarget, alarmName, fallbackState, groupOf, zombiesNear } from './command.js';
import { updateZones, zoneCount } from './zones.js';
import { burning, pieceBurning } from './fire.js';
import { rangeOf } from './combat.js';
import { visibleZombies } from './fog.js';

// The conditional-order evaluator (SPEC §16.11). Deterministic and driven by
// the fixed step: every evalSeconds it refreshes the zone counts once, then
// evaluates each group's orders in priority order. Orders fire on a
// false→true edge, re-arm after the condition stays false for rearmSeconds,
// and act through the same movement and structure paths as player orders.
const rules = CONFIG.zombie.command;
const alive = a => a.hp > 0;
const knownZombies = state => state.zombie.city ? visibleZombies(state) : state.zombie.zombies;
const name = (state, zone) => {
  const sectors = { north: 'North Approach', east: 'East Approach', south: 'South Approach', west: 'West Approach', inner: 'Inner' };
  return sectors[zone] ?? state.zombie.zones?.find(z => z.id === zone)?.name ?? 'zone';
};
// "Fallback B", or "Inner Yard (B)" when the player named it.
const fbLabel = (fb, letter) => fb.name === `Fallback ${letter}` ? fb.name : `${fb.name} (${letter})`;
const kindName = kind => ({ shambler: 'shamblers', runner: 'runners', brute: 'brutes' })[kind] ?? 'zombies';

export function resetOrders(state) {
  state.zombie.command = { nextEval: 0, alarms: {}, log: [], feed: [], events: [], completed: [], pending: [], groups: {}, orders: {}, raises: [] };
}

function note(state, group, text, kind = 'order', at = null) {
  const c = state.zombie.command, entry = { time: state.time, group: group?.id ?? null, text, kind, ...(at ? { at: { x: at.x, y: at.y } } : {}) };
  c.log.push(entry);
  if (c.log.length > 200) c.log.splice(0, c.log.length - 200);
  // The feed merges an identical line still on screen rather than repeating it.
  const last = c.feed.findLast(e => e.text === text && state.time - e.time < rules.feedSeconds);
  if (last) { last.time = state.time; last.count = (last.count ?? 1) + 1; if (at) last.at = { x: at.x, y: at.y }; }
  else c.feed.push({ ...entry, count: 1 });
  if (c.feed.length > 20) c.feed.splice(0, c.feed.length - 20);
}

// One warning per crisis: it re-arms once the crowd has been beaten back.
export function warnGates(state) {
  for (const gate of state.zombie.structures) {
    if (gate._gateStress === undefined) continue;
    const { stage } = pressureStatus(gate);
    if (stage === 'critical' && !gate._gateWarned) {
      gate._gateWarned = true;
      note(state, null, `${gate.type === 'highgate' ? 'High Gate' : 'Gate'} about to give way`, 'alarm', gate);
    } else if (stage === 'holding' && gate._gateWarned) delete gate._gateWarned;
  }
}

const tileAt = p => ({ x: Math.floor(p.x), y: Math.floor(p.y) });
const keepCentre = state => tileAt({ x: state.zombie.keep.x + state.zombie.keep.w / 2, y: state.zombie.keep.y + state.zombie.keep.h / 2 });

// Alarm locations are tile coordinates, chosen in stable simulation order.
// Prefer a concrete threat; an empty zone still has a useful centre.
function zoneLocation(state, zone, snap, kind) {
  const index = snap.indices.get(zone), bit = index === undefined ? 0 : 1 << index;
  if (!bit) return null;
  for (const z of knownZombies(state)) if (alive(z) && !z.neutralised && (!kind || z.kind === kind) && snap.mask[nodeOf(z) % N] & bit) return tileAt(z);
  const custom = state.zombie.zones?.find(z => z.id === zone);
  if (custom) return { x: Math.floor((custom.x0 + custom.x1) / 2), y: Math.floor((custom.y0 + custom.y1) / 2) };
  let x = 0, y = 0, count = 0;
  for (let t = 0; t < N; t++) if (snap.mask[t] & bit) { x += t % W; y += Math.floor(t / W); count++; }
  return count ? { x: Math.floor(x / count), y: Math.floor(y / count) } : null;
}

function conditionLocation(state, group, cond, snap, team) {
  if (cond.type === 'wallMounted') return { x: cond.x, y: cond.y };
  if (cond.type === 'alarmSounded') return state.zombie.command.alarms[cond.alarm]?.at ?? null;
  if (cond.type === 'pieceLost') {
    const index = snap.indices.get(cond.zone);
    for (const tile of snap.losses) if (index !== undefined && snap.mask[tile] & (1 << index)) return { x: tile % W, y: Math.floor(tile / W) };
  }
  if (cond.zone !== undefined && cond.zone !== 'position') return zoneLocation(state, cond.zone, snap, cond.kind);
  if (cond.type === 'fallbackLost') {
    // A fallback is itself the threatened position, even after its deck falls.
    const fb = group.fallbacks[LETTERS.indexOf(cond.letter)];
    if (fb) return { x: fb.x, y: fb.y };
  }
  const nav = graph(state);
  for (const z of knownZombies(state)) if (alive(z) && !z.neutralised) {
    if (cond.type === 'sectorsCompromised' && z.layer === 1 && nav.components[nodeOf(z)] >= 0) return tileAt(z);
    if (cond.type === 'typeInRange' && z.kind !== cond.kind) continue;
    if (team.some(a => Math.hypot(a.x - z.x, a.y - z.y) <= (cond.type === 'typeInRange' ? rangeOf(a) : CONFIG.zombie.stance.threatSteps))) return tileAt(z);
  }
  return team.length ? tileAt(centroid(team)) : null;
}

export function soundAlarm(state, id, by, at = null) {
  const c = state.zombie.command, live = c.alarms[id] ??= { active: false, soundedAt: null };
  if (live.active) return { ok: false, reason: `${alarmName(state, id)} is already sounding` };
  if (live.soundedAt != null && state.time - live.soundedAt < rules.alarmSeconds)
    return { ok: false, reason: `${alarmName(state, id)} sounded ${Math.floor(state.time - live.soundedAt)} s ago` };
  at ??= zoneLocation(state, id === 'keep' ? 'inner' : id, updateZones(state)) ?? keepCentre(state);
  Object.assign(live, { active: true, soundedAt: state.time, by, at: { ...at } });
  c.events.push({ type: 'zombieAlarm', alarm: id });
  note(state, null, `${alarmName(state, id)} sounded by ${by}`, 'alarm', at);
  return { ok: true };
}

const runtimeOf = (state, group) => state.zombie.command.groups[group.id] ??= { manualUntil: -1, active: null, activeFallback: -1, left: [], skipped: {} };
// A direct player order to any member suspends its group's movement orders.
export function noteManual(state, ids) {
  if (state.phase !== 'live' || !state.zombie.command) return;
  for (const g of state.zombie.groups ?? []) if (g.members.some(id => ids.includes(id))) {
    const rt = runtimeOf(state, g);
    rt.manualUntil = state.time + rules.manualSeconds;
    rt.active = null;
  }
}

// Fall back to the first eligible fallback from `start` on: lost, cut-off,
// compromised and full positions are skipped and reported once each.
export function fallbackFrom(state, group, start, actions, snapshot = null) {
  const rt = runtimeOf(state, group), ids = members(state, group).map(a => a.id);
  if (!group.fallbacks.length) return { ok: false, reason: `${group.name} has no fallback plan` };
  if (!ids.length) return { ok: false, reason: `${group.name} has no living members` };
  for (let i = Math.max(0, start); i < group.fallbacks.length; i++) {
    const fb = group.fallbacks[i], letter = LETTERS[i];
    let status = fallbackState(state, group, fb, snapshot);
    let moved = null;
    if (status === 'available') {
      const plan = actions.setFallback(state, ids, fb.x, fb.y, fb.layer);
      if (plan.ok) {
        moved = actions.fallBack(state, plan.assignments.map(p => p.id));
        if (!moved.ok) status = 'blocked';
      } else status = /room|full/i.test(plan.reason) ? 'full' : 'blocked';
    }
    if (moved?.ok) {
      rt.activeFallback = i;
      return { ...moved, letter, name: fbLabel(fb, letter), ids: moved.assignments.map(p => p.id) };
    }
    if (!rt.skipped[letter]) { rt.skipped[letter] = true; note(state, group, `${group.name}: ${fbLabel(fb, letter)} skipped — ${status === 'lost' ? 'position lost' : status}`, 'blocked'); }
  }
  return { ok: false, reason: 'No eligible fallback' };
}

function members(state, group) {
  return state.zombie.archers.filter(a => alive(a) && group.members.includes(a.id));
}
const centroid = units => ({ x: units.reduce((s, a) => s + a.x, 0) / units.length, y: units.reduce((s, a) => s + a.y, 0) / units.length });

// Whether a condition holds now, and a short reason for the log.
function evaluate(state, group, cond, snap, team) {
  const nav = graph(state);
  switch (cond.type) {
    case 'zoneEntered': {
      const n = zoneCount(snap, cond.zone, cond.kind);
      return n >= cond.count ? `${n} ${cond.kind ? kindName(cond.kind) : 'zombies'} in ${name(state, cond.zone)}` : null;
    }
    case 'wallMounted': {
      const k = validTile(cond.x, cond.y) ? nav.components[N + cond.y * W + cond.x] : -1;
      return k >= 0 && snap.mounted[k] ? `zombies mounted ${cond.name ?? 'the wall section'}` : null;
    }
    case 'groupThreatened':
      return team.some(a => threatAt(state, nodeOf(a)) > 0) ? 'zombies threaten our position' : null;
    case 'alarmSounded':
      return state.zombie.command.alarms[cond.alarm]?.active ? `${alarmName(state, cond.alarm)} sounded` : null;
    case 'positionCompromised': {
      const decks = new Map();
      for (const a of team) if (a.layer === 1) { const k = nav.components[nodeOf(a)]; if (k >= 0) decks.set(k, (decks.get(k) ?? 0) + 1); }
      let main = -1, most = 0;
      for (const [k, n] of decks) if (n > most || n === most && k < main) { main = k; most = n; }
      if (main >= 0 && snap.mounted[main]) return 'zombies on our walkway';
      for (const a of team) if (a.layer !== 1 && zombiesNear(state, snap, a.x, a.y, rules.compromisedRadius, rules.compromisedCount, a.layer) >= rules.compromisedCount)
        return 'zombies overrunning our position';
      return null;
    }
    case 'fallbackLost': {
      const fb = group.fallbacks[LETTERS.indexOf(cond.letter)];
      if (!fb) return null;
      const status = fallbackState(state, group, fb, snap, (from, to) => route(state, from, [to]));
      return status === 'available' ? null : `${fb.name} ${status === 'lost' ? 'lost' : status === 'blocked' ? 'cut off' : 'compromised'}`;
    }
    case 'typeInRange': {
      for (const z of knownZombies(state)) if (alive(z) && !z.neutralised && z.kind === cond.kind)
        for (const a of team) if (Math.hypot(z.x - a.x, z.y - a.y) <= rangeOf(a) + 1e-6) return `${kindName(cond.kind)} in range`;
      return null;
    }
    case 'pieceLost': {
      const index = snap.indices.get(cond.zone);
      return index !== undefined && snap.lossMask & (1 << index) ? `defences lost in ${name(state, cond.zone)}` : null;
    }
    case 'fireIn': {
      // Burning zombies or wooden pieces in the zone, or within the
      // compromise radius of any member for "our position".
      const z = state.zombie, index = snap.indices.get(cond.zone);
      const hit = (x, y) => cond.zone === 'position'
        ? team.some(a => Math.hypot(a.x - x, a.y - y) <= rules.compromisedRadius + 1)
        : index !== undefined && validTile(Math.floor(x), Math.floor(y)) && snap.mask[Math.floor(y) * W + Math.floor(x)] & (1 << index);
      for (const s of z.structures) if (pieceBurning(s) && hit(s.x + .5, s.y + .5)) return `our ${isGate(s) ? 'gate' : 'bridge'} is burning`;
      let n = 0;
      for (const u of knownZombies(state)) if (alive(u) && burning(u) && hit(u.x, u.y)) n++;
      return n ? `${n} burning in ${cond.zone === 'position' ? 'our position' : name(state, cond.zone)}` : null;
    }
    case 'groupFear': {
      const shaken = team.filter(a => a.moraleState === 'shaken' || a.moraleState === 'routing').length;
      return team.length && shaken * 2 >= team.length ? `${shaken} of ${team.length} shaken` : null;
    }
    case 'sectorsCompromised': {
      let n = 0; for (let bits = snap.compromised; bits; bits &= bits - 1) n++;
      return n >= cond.count ? `${n} sectors compromised` : null;
    }
    default:
      return null;
  }
}
const validTile = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < W && y < W;

function describeAction(state, group, action) {
  switch (action.type) {
    case 'soundAlarm': return `sounding ${alarmName(state, action.alarm)}`;
    case 'moveTo': return `moving to ${action.x},${action.y}`;
    case 'fallbackTo': return `retreating to Fallback ${action.letter}`;
    case 'fallbackNext': return 'retreating to the next fallback';
    case 'toKeep': return 'retreating to the keep';
    case 'stance': return action.stance === 'distance' ? 'Keep Distance' : 'Hold Ground';
    case 'prioritize': return `targeting ${kindName(action.kind)} first`;
    case 'detonate': return 'detonating';
    case 'raiseDrawbridge': return 'raising the drawbridge';
    case 'lowerDrawbridge': return 'lowering the drawbridge';
    default: return ACTIONS[action.type]?.label ?? action.type;
  }
}

// Friendly units on a drawbridge span, or with it on their current route.
function crossing(state, piece) {
  const z = state.zombie, tiles = new Set(z.structures.filter(p => p.type === 'drawbridge' && p.span === piece.span).map(p => N + p.y * W + p.x));
  return z.archers.filter(a => alive(a) && (tiles.has(nodeOf(a)) || a.route?.some(n => tiles.has(n)))).length;
}

// Runs one action. Returns {ok} (fired), {wait} (stays armed, retried next
// evaluation) or {ok:false, reason} (refused: disarmed until the condition
// resets, not counted as a fire).
function execute(state, group, order, index, snap, actions) {
  const c = state.zombie.command, rt = runtimeOf(state, group), a = order.action, team = members(state, group), ids = team.map(u => u.id);
  if (ACTIONS[a.type].movement) {
    if (state.time < rt.manualUntil - 1e-9) return { wait: 'suspended by a direct command' };
    const active = rt.active;
    if (active && active.index < index && active.ids.some(id => state.zombie.archers.find(u => u.id === id && alive(u))?.ordered))
      return { wait: `order ${active.index + 1} in progress` };
    const target = a.type === 'fallbackTo' || a.type === 'fallbackNext' ? null : actionTarget(state, group, a);
    const fbTarget = i => { const fb = group.fallbacks[i]; return fb && { x: fb.x + .5, y: fb.y + .5 }; };
    const goal = target ?? (a.type === 'fallbackTo' ? fbTarget(LETTERS.indexOf(a.letter)) : fbTarget(rt.activeFallback + 1));
    // Anti-oscillation: never send the group straight back to where another
    // order just took it from.
    if (goal) for (const left of rt.left) if (left.orderId !== order.id && state.time - left.time < rules.undoSeconds &&
      Math.hypot(left.x - goal.x, left.y - goal.y) <= rules.undoRadius)
      return { ok: false, reason: `would undo order ${left.index + 1}` };
    const from = centroid(team);
    let result;
    if (a.type === 'moveTo') result = actions.move(state, ids, a.x, a.y, a.layer);
    else if (a.type === 'toKeep') result = actions.toKeep(state, ids);
    else if (a.type === 'fallbackTo') result = fallbackFrom(state, group, LETTERS.indexOf(a.letter), actions, snap);
    else result = fallbackFrom(state, group, rt.activeFallback + 1, actions, snap);
    if (!result.ok) return result;
    const moved = result.ids ?? result.assignments.map(p => p.id);
    rt.left = [...rt.left.filter(l => state.time - l.time < rules.undoSeconds), { ...from, time: state.time, orderId: order.id, index }];
    rt.active = { orderId: order.id, index, ids: moved };
    c.pending.push({ orderId: order.id, ids: moved });
    return { ok: true, detail: result.letter ? `retreating to ${result.name}` : null };
  }
  let result;
  switch (a.type) {
    case 'soundAlarm': result = soundAlarm(state, a.alarm, group.name, conditionLocation(state, group, order.cond, snap, team)); break;
    case 'stance': for (const u of team) u.stance = a.stance; result = { ok: true }; break;
    case 'prioritize':
      group.priorityKind = a.kind;
      for (const u of state.zombie.archers) if (group.members.includes(u.id)) u.priorityKind = a.kind;
      result = { ok: true }; break;
    case 'detonate': result = actions.detonate(state, a.piece); break;
    case 'lowerDrawbridge': result = actions.drawbridge(state, a.piece, false); break;
    case 'raiseDrawbridge': {
      const piece = state.zombie.structures.find(s => s.id === a.piece && s.type === 'drawbridge');
      if (!piece || piece.destroyed) return { ok: false, reason: 'the drawbridge has fallen' };
      // Automated raises never strand defenders: wait for them to clear.
      if (crossing(state, piece)) {
        c.raises.push({ orderId: order.id, group: group.id, piece: piece.id, until: state.time + rules.raiseWaitSeconds });
        return { ok: true, detail: 'waiting for defenders to clear the drawbridge', deferred: true };
      }
      result = actions.drawbridge(state, piece.id, true); break;
    }
    default: result = { ok: false, reason: 'unknown action' };
  }
  if (result.ok) c.completed.push(order.id);
  return result;
}

function settle(state, actions) {
  const c = state.zombie.command;
  // Movement orders complete when every member they moved has arrived.
  c.pending = c.pending.filter(p => {
    const moving = p.ids.some(id => state.zombie.archers.find(u => u.id === id && alive(u))?.ordered);
    if (!moving) c.completed.push(p.orderId);
    return moving;
  });
  c.raises = c.raises.filter(r => {
    const piece = state.zombie.structures.find(s => s.id === r.piece), group = groupOf(state, r.group);
    if (!piece || piece.destroyed) return false;
    const n = crossing(state, piece);
    if (!n) {
      const result = actions.drawbridge(state, piece.id, true);
      note(state, group, result.ok ? `${group?.name ?? 'Order'}: drawbridge raised — defenders clear` : `${group?.name ?? 'Order'}: raise refused — ${result.reason}`, result.ok ? 'order' : 'blocked');
      if (result.ok) c.completed.push(r.orderId);
      return false;
    }
    if (state.time >= r.until - 1e-9) {
      note(state, group, `${group?.name ?? 'Order'}: raise refused — ${n} defender${n > 1 ? 's' : ''} crossing`, 'blocked');
      return false;
    }
    return true;
  });
}

export function stepOrders(state, actions) {
  const z = state.zombie, c = z.command;
  if (!c || state.phase !== 'live') return;
  // Casualties leave their groups at once.
  for (const g of z.groups ?? []) if (g.members.length) {
    const kept = g.members.filter(id => z.archers.some(a => a.id === id && alive(a)) ||
      (z.reserve ?? []).some(a => a.id === id && alive(a)));
    if (kept.length !== g.members.length) g.members = kept;
  }
  if (state.time + 1e-9 < c.nextEval) return;
  c.nextEval = state.time + rules.evalSeconds;
  const snap = updateZones(state);
  settle(state, actions);
  for (const group of z.groups ?? []) {
    const team = members(state, group);
    if (!team.length || !group.orders.length) continue;
    let acted = false;
    group.orders.forEach((order, index) => {
      const rt = c.orders[order.id] ??= { armed: true, falseFor: 0, fires: 0, waiting: null };
      if (!order.enabled) return;
      const why = evaluate(state, group, order.cond, snap, team);
      if (!why) {
        rt.falseFor += rules.evalSeconds; rt.waiting = null;
        if (rt.falseFor >= rules.rearmSeconds - 1e-9) rt.armed = true;
        return;
      }
      rt.falseFor = 0;
      if (!rt.armed || acted || rt.fires >= rules.maxFires) return;
      const result = execute(state, group, order, index, snap, actions);
      const head = `${group.name}: Order ${index + 1}`;
      if (result.wait) {
        if (rt.waiting !== result.wait) note(state, group, `${head} waiting — ${result.wait}`, 'blocked');
        rt.waiting = result.wait;
        return;
      }
      rt.armed = false; rt.waiting = null;
      if (!result.ok) { note(state, group, `${head} blocked — ${why}, but ${result.reason}`, 'blocked'); return; }
      rt.fires++; acted = true;
      note(state, group, `${head} — ${why} → ${result.detail ?? describeAction(state, group, order.action)}`);
    });
  }
}

// Player Fall Back [B] on a group: the next eligible fallback after the
// active one, else the members' ordinary Fall Back.
export function groupFallBack(state, group, actions) {
  if (state.phase !== 'live') return { ok: false, reason: 'Live campaign only' };
  const ids = members(state, group).map(a => a.id);
  if (!ids.length) return { ok: false, reason: `${group.name} has no living members` };
  if (!group.fallbacks.length) { const r = actions.fallBack(state, ids); if (r.ok) noteManual(state, ids); return r; }
  const rt = runtimeOf(state, group), snap = updateZones(state);
  const result = fallbackFrom(state, group, rt.activeFallback + 1, actions, snap);
  if (result.ok) { const active = rt.activeFallback; noteManual(state, ids); rt.activeFallback = active; }
  return result;
}

