import { CONFIG } from '../../config.js';
import { N, W, graph, canStand, nodeOf, centerOf } from './graph.js';
import { STANCES } from './stance.js';
import { commandSlots, lockedTool, unlocked } from './progression.js';
import { hasZone, validCommandName, validCommandTile, zombieKinds } from './zones.js';

// Command groups, group fallback plans, alarms and conditional orders (SPEC
// §16.11). This module holds the persistent data and its validation; the
// battle evaluator lives in orders.js.
const rules = CONFIG.zombie.command;
const fail = reason => ({ ok: false, reason });
const alive = a => a.hp > 0;
export const LETTERS = ['A', 'B', 'C', 'D'];
export const SECTOR_ALARMS = [
  { id: 'north', name: 'North Alarm' }, { id: 'east', name: 'East Alarm' },
  { id: 'south', name: 'South Alarm' }, { id: 'west', name: 'West Alarm' },
  { id: 'keep', name: 'Keep Alarm' },
];

// Condition and action types, their unlock keys and parameters. Insertion
// priority follows the action category: emergency, retreat, reposition,
// target, routine.
export const CONDITIONS = {
  zoneEntered: { key: 'orders', label: 'Zombies enter a zone' },
  wallMounted: { key: 'orders', label: 'Zombies mount a wall section' },
  groupThreatened: { key: 'orders', label: 'Our position is threatened' },
  alarmSounded: { key: 'alarms', label: 'An alarm sounds' },
  positionCompromised: { key: 'fallbackConditions', label: 'Our position is compromised' },
  fallbackLost: { key: 'fallbackConditions', label: 'A fallback is lost or cut off' },
  typeInRange: { key: 'targetPriority', label: 'A zombie type comes in range' },
  pieceLost: { key: 'emergencyConditions', label: 'A wall, gate or span is lost' },
  fireIn: { key: 'fire', label: 'Fire in a zone' },
  groupFear: { key: 'fire', label: 'Half the group is shaken' },
  sectorsCompromised: { key: 'sectorsCompromised', label: 'Several sectors are compromised' },
};
export const ACTIONS = {
  detonate: { key: 'detonate', category: 0, label: 'Detonate', movement: false },
  raiseDrawbridge: { key: 'raiseDrawbridge', category: 0, label: 'Raise drawbridge', movement: false },
  fallbackTo: { key: 'orders', category: 1, label: 'Retreat to fallback', movement: true },
  fallbackNext: { key: 'multiFallback', category: 1, label: 'Next fallback', movement: true },
  toKeep: { key: 'orders', category: 1, label: 'Retreat to the keep', movement: true },
  moveTo: { key: 'orders', category: 2, label: 'Move / reinforce', movement: true },
  lowerDrawbridge: { key: 'lowerDrawbridge', category: 2, label: 'Lower drawbridge', movement: false },
  prioritize: { key: 'targetPriority', category: 3, label: 'Prioritize', movement: false },
  soundAlarm: { key: 'alarms', category: 4, label: 'Sound alarm', movement: false },
  stance: { key: 'orders', category: 4, label: 'Change stance', movement: false },
};

const groupsOf = state => state.zombie.groups ??= [];
export const groupOf = (state, id) => groupsOf(state).find(g => g.id === id) ?? null;
export const groupOfArcher = (state, archerId) => groupsOf(state).find(g => g.members.includes(archerId)) ?? null;
export const fallbackLimit = state => unlocked(state, 'multiFallback') ? rules.maxFallbacks : 1;
export const alarmList = state => [...SECTOR_ALARMS, ...(state.zombie.alarms ?? []).map(a => ({ id: a.id, name: a.name, custom: true }))];
export const alarmName = (state, id) => alarmList(state).find(a => a.id === id)?.name ?? 'Alarm';
const intIn = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const validLayer = (state, layer) => intIn(layer, 0, state.zombie.city ? CONFIG.zombie.survival.city.maxStoreys : 1);

function livingIds(state, ids) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return null;
  return ids.every(id => state.zombie.archers.some(a => a.id === id && alive(a))) ? ids : null;
}
// Standing surface at a tile, including city storeys above the ground.
export function standingNode(state, x, y, layer) {
  if (!validCommandTile(x, y) || !validLayer(state, layer)) return null;
  const g = graph(state), n = layer * N + y * W + x;
  return canStand(g, n) ? n : null;
}
// A unit's target preference follows its group (SPEC §16.11, prioritize).
function syncPriority(state, group) {
  for (const a of state.zombie.archers) if (group.members.includes(a.id)) {
    if (group.priorityKind) a.priorityKind = group.priorityKind; else delete a.priorityKind;
  }
}
function release(state, ids) {
  for (const g of groupsOf(state)) g.members = g.members.filter(id => !ids.includes(id));
  for (const a of state.zombie.archers) if (ids.includes(a.id)) delete a.priorityKind;
}
const editable = state => state.phase === 'live' ? null : fail('Live campaign only');

// Validation of one condition or action against the current unlocks. Locked
// parts refuse with the registry's reason (`locked: true`).
export function checkCondition(state, cond) {
  if (!cond || typeof cond !== 'object' || !Object.hasOwn(CONDITIONS, cond.type)) return fail('Choose a condition');
  const locked = lockedTool(state, CONDITIONS[cond.type].key);
  if (locked) return locked;
  switch (cond.type) {
    case 'zoneEntered': {
      if (!hasZone(state, cond.zone)) return fail('Choose a zone');
      if (!intIn(cond.count, 1, CONFIG.zombie.maxHorde)) return fail('Count is a whole number of zombies');
      if (cond.count > 1 || typeof cond.zone === 'number') { const l = lockedTool(state, 'zoneCounts'); if (l) return l; }
      if (cond.kind !== undefined) {
        const l = lockedTool(state, 'targetPriority'); if (l) return l;
        if (!zombieKinds.includes(cond.kind)) return fail('Unknown zombie type');
      }
      return { ok: true };
    }
    case 'wallMounted':
      if (!validCommandTile(cond.x, cond.y)) return fail('Choose a wall section');
      if (cond.name !== undefined && !validCommandName(cond.name)) return fail('Name the wall section');
      return { ok: true };
    case 'alarmSounded':
      return alarmList(state).some(a => a.id === cond.alarm) ? { ok: true } : fail('Choose an alarm');
    case 'fallbackLost':
      return LETTERS.includes(cond.letter) ? { ok: true } : fail('Choose a fallback letter');
    case 'typeInRange':
      return zombieKinds.includes(cond.kind) ? { ok: true } : fail('Unknown zombie type');
    case 'pieceLost':
      return hasZone(state, cond.zone) ? { ok: true } : fail('Choose a zone');
    case 'fireIn':
      return cond.zone === 'position' || hasZone(state, cond.zone) ? { ok: true } : fail('Choose a zone');
    case 'sectorsCompromised':
      return intIn(cond.count, 1, 5) ? { ok: true } : fail('Count is 1–5 sectors');
    default:
      return { ok: true };
  }
}
export function checkAction(state, action) {
  if (!action || typeof action !== 'object' || !Object.hasOwn(ACTIONS, action.type)) return fail('Choose an action');
  const locked = lockedTool(state, ACTIONS[action.type].key);
  if (locked) return locked;
  const piece = id => state.zombie.structures.find(s => s.id === id && !s.destroyed);
  switch (action.type) {
    case 'soundAlarm':
      return alarmList(state).some(a => a.id === action.alarm) ? { ok: true } : fail('Choose an alarm');
    case 'moveTo':
      return validCommandTile(action.x, action.y) && validLayer(state, action.layer) ? { ok: true } : fail('Choose a destination');
    case 'fallbackTo':
      if (!LETTERS.includes(action.letter)) return fail('Choose a fallback letter');
      if (action.letter !== 'A') { const l = lockedTool(state, 'multiFallback'); if (l) return l; }
      return { ok: true };
    case 'stance':
      return STANCES.includes(action.stance) ? { ok: true } : fail('Choose Hold Ground or Keep Distance');
    case 'prioritize':
      return zombieKinds.includes(action.kind) ? { ok: true } : fail('Unknown zombie type');
    case 'detonate':
      return ['charge', 'connector', 'highconnector'].includes(piece(action.piece)?.type) ? { ok: true } : fail('Choose a charge or scuttle connector');
    case 'raiseDrawbridge': case 'lowerDrawbridge':
      return piece(action.piece)?.type === 'drawbridge' ? { ok: true } : fail('Choose a drawbridge');
    default:
      return { ok: true };
  }
}
function checkOrder(state, order) {
  const c = checkCondition(state, order.cond);
  if (!c.ok) return c;
  const a = checkAction(state, order.action);
  if (!a.ok) return a;
  if (typeof order.enabled !== 'boolean') return fail('Enabled must be on or off');
  return { ok: true };
}
const clean = value => JSON.parse(JSON.stringify(value));

// Movement goal of an order, for anti-oscillation and route previews.
export function actionTarget(state, group, action) {
  if (action.type === 'moveTo') return { x: action.x + .5, y: action.y + .5 };
  if (action.type === 'toKeep') { const k = state.zombie.keep; return { x: k.x + k.w / 2, y: k.y + k.h / 2 }; }
  return null;
}

// Status of one group fallback: 'available', 'lost' (nothing to stand on),
// 'blocked' (no member can reach it) or 'compromised' (zombies on its
// section, or within the compromise radius of a ground fallback).
export function fallbackState(state, group, fb, snapshot = null, routeTo = null) {
  const node = standingNode(state, fb.x, fb.y, fb.layer);
  if (node === null) return 'lost';
  if (snapshot) {
    const g = graph(state);
    if (fb.layer === 1) { if (snapshot.mounted[g.components[node]]) return 'compromised'; }
    else if (zombiesNear(state, snapshot, fb.x + .5, fb.y + .5, rules.compromisedRadius, Infinity, fb.layer) > 0) return 'compromised';
  }
  if (routeTo) {
    const members = state.zombie.archers.filter(a => alive(a) && group.members.includes(a.id));
    if (members.length && !members.some(a => nodeOf(a) === node || routeTo(nodeOf(a), node))) return 'blocked';
  }
  return 'available';
}
// Zombies on the selected level within `radius`, from the per-tile lists.
export function zombiesNear(state, snapshot, x, y, radius, limit = Infinity, layer = 0) {
  const units = state.zombie.zombies, r = Math.ceil(radius);
  let count = 0;
  for (let ty = Math.floor(y) - r; ty <= Math.floor(y) + r; ty++) for (let tx = Math.floor(x) - r; tx <= Math.floor(x) + r; tx++) {
    if (!validCommandTile(tx, ty)) continue;
    for (let i = snapshot.heads[ty * W + tx]; i >= 0; i = snapshot.next[i]) {
      const z = units[i];
      if (z.layer !== layer || Math.hypot(z.x - x, z.y - y) > radius + 1e-6) continue;
      if (++count >= limit) return count;
    }
  }
  return count;
}

export function commandApi(run, hooks) {
  const group = (state, id) => groupOf(state, id);
  const withGroup = fn => run((state, id, ...args) => {
    const bad = editable(state); if (bad) return bad;
    const g = group(state, id); if (!g) return fail('Choose a command group');
    return fn(state, g, ...args);
  });
  const findOrder = (g, orderId) => g.orders.findIndex(o => o.id === orderId);
  const fbIndex = (g, letter) => LETTERS.indexOf(letter) < g.fallbacks.length ? LETTERS.indexOf(letter) : -1;
  return {
    groups: run(state => clean(groupsOf(state))),
    groupOf: run((state, archerId) => { const g = groupOfArcher(state, archerId); return g ? clean(g) : null; }),
    commandSlots: run(state => commandSlots(state)),
    createGroup: run((state, ids, name) => {
      const bad = editable(state); if (bad) return bad;
      if (groupsOf(state).length >= rules.maxGroups) return fail(`At most ${rules.maxGroups} command groups`);
      if (!livingIds(state, ids)) return fail('Choose living soldiers');
      if (!validCommandName(name)) return fail('Name the group');
      release(state, ids);
      const g = { id: state.nextId++, name: name.trim(), members: [...ids], fallbacks: [], orders: [] };
      groupsOf(state).push(g);
      return { ok: true, id: g.id };
    }),
    renameGroup: withGroup((state, g, name) => {
      if (!validCommandName(name)) return fail('Name the group');
      g.name = name.trim(); return { ok: true };
    }),
    addToGroup: withGroup((state, g, ids) => {
      if (!livingIds(state, ids)) return fail('Choose living soldiers');
      release(state, ids); g.members.push(...ids); syncPriority(state, g); return { ok: true };
    }),
    removeFromGroup: withGroup((state, g, ids) => {
      if (!Array.isArray(ids) || !ids.length || !ids.every(id => g.members.includes(id))) return fail('Choose members of this group');
      release(state, ids); return { ok: true };
    }),
    setGroupMembers: withGroup((state, g, ids) => {
      if (!livingIds(state, ids)) return fail('Choose living soldiers');
      release(state, [...g.members, ...ids]); g.members = [...ids]; syncPriority(state, g); return { ok: true };
    }),
    disbandGroup: withGroup((state, g) => {
      release(state, g.members);
      state.zombie.groups = groupsOf(state).filter(other => other !== g);
      return { ok: true };
    }),
    setGroupPriority: withGroup((state, g, kind) => {
      const locked = lockedTool(state, 'targetPriority'); if (locked) return locked;
      if (kind !== null && !zombieKinds.includes(kind)) return fail('Unknown zombie type');
      if (kind === null) delete g.priorityKind; else g.priorityKind = kind;
      syncPriority(state, g); return { ok: true };
    }),
    // Group fallback plans: named anchors A–D in order (one before
    // multiFallback unlocks). Letters follow list position.
    addGroupFallback: withGroup((state, g, x, y, layer = 0, name) => {
      if (g.fallbacks.length >= fallbackLimit(state))
        return g.fallbacks.length < rules.maxFallbacks ? lockedTool(state, 'multiFallback') : fail(`At most ${rules.maxFallbacks} fallbacks`);
      if (standingNode(state, x, y, layer) === null) return fail('Choose a wall top, bridge, keep roof or open ground');
      const letter = LETTERS[g.fallbacks.length];
      if (name !== undefined && !validCommandName(name)) return fail('Name the fallback');
      g.fallbacks.push({ x, y, layer, name: name?.trim() ?? `Fallback ${letter}` });
      return { ok: true, letter };
    }),
    renameGroupFallback: withGroup((state, g, letter, name) => {
      const i = fbIndex(g, letter); if (i < 0) return fail('Choose a fallback');
      if (!validCommandName(name)) return fail('Name the fallback');
      g.fallbacks[i].name = name.trim(); return { ok: true };
    }),
    moveGroupFallback: withGroup((state, g, letter, delta) => {
      const i = fbIndex(g, letter), j = i + delta;
      if (i < 0 || ![-1, 1].includes(delta) || j < 0 || j >= g.fallbacks.length) return fail('Cannot move that fallback');
      [g.fallbacks[i], g.fallbacks[j]] = [g.fallbacks[j], g.fallbacks[i]]; return { ok: true };
    }),
    removeGroupFallback: withGroup((state, g, letter) => {
      const i = fbIndex(g, letter); if (i < 0) return fail('Choose a fallback');
      g.fallbacks.splice(i, 1); return { ok: true };
    }),
    // Each fallback with its status and the route from the group's first
    // member (for the map preview).
    groupFallbacks: run((state, id) => {
      const g = group(state, id); if (!g) return [];
      const lead = state.zombie.archers.find(a => alive(a) && g.members.includes(a.id));
      return g.fallbacks.map((fb, i) => {
        const node = standingNode(state, fb.x, fb.y, fb.layer);
        const path = lead && node !== null ? hooks.route(state, nodeOf(lead), node) : null;
        const status = node === null ? 'lost' : lead && !path && nodeOf(lead) !== node ? 'blocked' : 'available';
        return { letter: LETTERS[i], ...fb, status, path: path?.map(centerOf) ?? null };
      });
    }),
    groupFallBack: withGroup((state, g) => hooks.groupFallBack(state, g)),
    addOrder: withGroup((state, g, spec = {}) => {
      const locked = lockedTool(state, 'orders'); if (locked) return locked;
      const order = { cond: spec.cond, action: spec.action, enabled: spec.enabled ?? true };
      const check = checkOrder(state, order); if (!check.ok) return check;
      const slots = commandSlots(state);
      if (g.orders.length >= slots) return fail(`No command slots left (${g.orders.length}/${slots})`);
      const made = { id: state.nextId++, cond: clean(order.cond), action: clean(order.action), enabled: order.enabled };
      const category = ACTIONS[made.action.type].category;
      const at = g.orders.findIndex(o => ACTIONS[o.action.type].category > category);
      g.orders.splice(at < 0 ? g.orders.length : at, 0, made);
      return { ok: true, id: made.id };
    }),
    updateOrder: withGroup((state, g, orderId, patch = {}) => {
      const i = findOrder(g, orderId); if (i < 0) return fail('Choose an order');
      const next = { ...g.orders[i], ...clean(patch), id: orderId };
      const check = checkOrder(state, next); if (!check.ok) return check;
      g.orders[i] = next; return { ok: true };
    }),
    setOrderEnabled: withGroup((state, g, orderId, enabled) => {
      const i = findOrder(g, orderId); if (i < 0) return fail('Choose an order');
      if (typeof enabled !== 'boolean') return fail('Enabled must be on or off');
      g.orders[i].enabled = enabled; return { ok: true };
    }),
    moveOrder: withGroup((state, g, orderId, delta) => {
      const i = findOrder(g, orderId), j = i + delta;
      if (i < 0 || ![-1, 1].includes(delta) || j < 0 || j >= g.orders.length) return fail('Cannot move that order');
      [g.orders[i], g.orders[j]] = [g.orders[j], g.orders[i]]; return { ok: true };
    }),
    removeOrder: withGroup((state, g, orderId) => {
      const i = findOrder(g, orderId); if (i < 0) return fail('Choose an order');
      g.orders.splice(i, 1); return { ok: true };
    }),
    alarms: run(state => alarmList(state).map(a => {
      const live = state.zombie.command?.alarms?.[a.id];
      return { ...a, active: !!live?.active, soundedAt: live?.soundedAt ?? null, by: live?.by ?? null };
    })),
    addAlarm: run((state, name) => {
      const bad = editable(state); if (bad) return bad;
      const locked = lockedTool(state, 'customAlarms'); if (locked) return locked;
      const alarms = state.zombie.alarms ??= [];
      if (alarms.length >= rules.maxAlarms) return fail(`At most ${rules.maxAlarms} custom alarms`);
      if (!validCommandName(name)) return fail('Name the alarm');
      const id = state.nextId++;
      alarms.push({ id, name: name.trim() });
      return { ok: true, id };
    }),
    removeAlarm: run((state, id) => {
      const bad = editable(state); if (bad) return bad;
      const alarms = state.zombie.alarms ?? [];
      if (!alarms.some(a => a.id === id)) return fail('Choose a custom alarm');
      if (groupsOf(state).some(g => g.orders.some(o => o.cond.alarm === id || o.action.alarm === id))) return fail('An order uses this alarm');
      state.zombie.alarms = alarms.filter(a => a.id !== id);
      return { ok: true };
    }),
    raiseAlarm: run((state, id) => {
      const locked = lockedTool(state, 'alarms'); if (locked) return locked;
      if (state.phase !== 'live') return fail('Live campaign only');
      if (!alarmList(state).some(a => a.id === id)) return fail('Choose an alarm');
      return hooks.soundAlarm(state, id, 'Commander');
    }),
    resetAlarm: run((state, id) => {
      if (state.phase !== 'live') return fail('Live campaign only');
      const live = state.zombie.command?.alarms?.[id];
      if (!live?.active) return fail('That alarm is not sounding');
      live.active = false; return { ok: true };
    }),
    commandLog: run((state, id) => (state.zombie.command?.log ?? []).filter(e => e.group === id).slice(-rules.groupLogLines).map(e => ({ ...e, ...(e.at ? { at: { ...e.at } } : {}) }))),
    commandFeed: run(state => {
      const feed = state.zombie.command?.feed ?? [];
      return feed.filter(e => state.time - e.time < rules.feedSeconds).slice(-rules.feedLines).map(e => ({ ...e, ...(e.at ? { at: { ...e.at } } : {}) }));
    }),
  };
}

// Save validation for groups and custom alarms (zones load in zones.js).
export function loadCommand(state, ids) {
  const z = state.zombie;
  z.groups ??= []; z.alarms ??= [];
  delete z.command;
  if (!Array.isArray(z.groups) || z.groups.length > rules.maxGroups || !Array.isArray(z.alarms) || z.alarms.length > rules.maxAlarms) throw new Error('Invalid command groups');
  for (const a of z.alarms) {
    if (!Number.isSafeInteger(a?.id) || ids.has(a.id) || !validCommandName(a.name)) throw new Error('Invalid custom alarm');
    ids.add(a.id);
  }
  const members = new Set(), archers = new Set([...z.archers, ...(z.reserve ?? [])].map(a => a.id));
  for (const g of z.groups) {
    if (!Number.isSafeInteger(g?.id) || ids.has(g.id) || !validCommandName(g.name) || !Array.isArray(g.members) ||
      !Array.isArray(g.fallbacks) || g.fallbacks.length > rules.maxFallbacks || !Array.isArray(g.orders) ||
      g.orders.length > CONFIG.zombie.progression.commandSlots.at(-1) ||
      g.priorityKind !== undefined && !zombieKinds.includes(g.priorityKind)) throw new Error('Invalid command group');
    ids.add(g.id);
    for (const id of g.members) { if (!archers.has(id) || members.has(id)) throw new Error('Invalid group member'); members.add(id); }
    for (const fb of g.fallbacks) if (!validCommandTile(fb?.x, fb?.y) || !validLayer(state, fb.layer) || !validCommandName(fb.name)) throw new Error('Invalid group fallback');
    for (const o of g.orders) {
      if (!Number.isSafeInteger(o?.id) || ids.has(o.id) || !checkOrder(state, o).ok) throw new Error('Invalid conditional order');
      ids.add(o.id);
    }
    syncPriority(state, g);
  }
  for (const a of z.archers) if (a.priorityKind !== undefined && !members.has(a.id)) delete a.priorityKind;
}
