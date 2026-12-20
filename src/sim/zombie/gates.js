import { CONFIG } from '../../config.js';
import { W, isGate, nodeOf, invalidate } from './graph.js';
import { clearPressure, pressureStatus } from './pressure.js';

export const GATE_MODES = ['auto', 'open', 'locked'];
const intact = gate => isGate(gate) && !gate.destroyed && !gate.rubble && gate.hp > 0;
const modeOf = gate => gate.mode ?? (gate.open ? 'open' : 'auto');
const tileOf = gate => gate.y * W + gate.x;
const changed = state => { state.zombie.structureRevision++; invalidate(state); };

// Logical endpoints matter as well as the figure's tile: a step is occupied
// until it finishes, even after the figure has crossed its tile boundary.
function occupies(unit, tile, active = unit.hp > 0) {
  return active && (nodeOf(unit) === tile || unit._moveTo === tile ||
    unit.climb?.from === tile || unit.climb?.to === tile ||
    unit.layer !== 1 && Math.floor(unit.y) * W + Math.floor(unit.x) === tile);
}

function useOf(state, gate) {
  const tile = tileOf(gate);
  // Every friendly unit counts: soldiers on routes and civilians on work
  // paths. 'soldier' in `obstructed` names the friendly side (kept for saves/UI).
  let users = 0, request = false, friendly = false, zombie = false;
  for (const unit of state.zombie.archers) {
    if (unit.hp <= 0) continue;
    const occupied = occupies(unit, tile);
    if (occupied) friendly = true;
    const path = unit.route ?? [], current = nodeOf(unit), offset = path[0] === current ? 1 : 0;
    if (path[offset] === tile) request = true;
    if (occupied || path.slice(offset, offset + CONFIG.zombie.gateApproachSteps).includes(tile)) users++;
  }
  for (const unit of state.zombie.civilians ?? []) {
    if (unit.alive === false || unit.sheltered || !unit.work) continue;
    const occupied = occupies(unit, tile, true), path = unit.work.path ?? [], offset = unit.work.index;
    if (occupied) friendly = true;
    if (path[offset] === tile) request = true;
    if (occupied || path.slice(offset, offset + CONFIG.zombie.gateApproachSteps).includes(tile)) users++;
  }
  for (const unit of state.zombie.zombies) if (occupies(unit, tile)) { zombie = true; break; }
  return { users, request, obstructed: friendly ? zombie ? 'both' : 'soldier' : zombie ? 'zombie' : null };
}

function physical(state, gate, open) {
  if (gate.open === open) return;
  gate.open = open;
  clearPressure(gate);
  changed(state);
}

/** Only a friendly unit (soldier or civilian) whose NEXT step is the passage calls this. */
export function requestGateOpening(state, gate) {
  if (!intact(gate) || modeOf(gate) !== 'auto') return;
  gate._gateIdle = 0;
  if (gate.open) {
    // Closing reverses immediately; the passage has remained physically open.
    delete gate.motion;
  } else if (gate.motion?.to !== 'open') {
    const total = CONFIG.zombie.gateOpenSeconds;
    gate.motion = { to: 'open', remaining: total, total };
  }
}

export function setGateMode(state, id, mode) {
  if (!['prep', 'siege'].includes(state.phase)) return { ok: false, reason: 'Preparation or battle only' };
  const gate = state.zombie.structures.find(s => s.id === id);
  if (!intact(gate)) return { ok: false, reason: 'Choose an intact gate' };
  if (!GATE_MODES.includes(mode)) return { ok: false, reason: 'Choose Automatic, Hold Open or Locked' };
  const previous = modeOf(gate);
  gate.mode = mode;
  if (previous !== mode) changed(state);
  if (previous !== mode) { delete gate.motion; delete gate._gateIdle; }
  if (mode === 'open') {
    // The manual Hold Open control opens now, including for the horde.
    delete gate.motion; delete gate._gateIdle;
    physical(state, gate, true);
  } else {
    // A preparation command on an empty passage takes effect at once, even
    // while paused; after that, running preparation uses battle timing in
    // tickGates (SPEC §16.33).
    const use = useOf(state, gate);
    if (state.phase === 'prep') {
      delete gate.motion;
      if (!use.obstructed) physical(state, gate, false);
    } else if (mode === 'locked' && gate.open && !use.obstructed) {
      const total = CONFIG.zombie.gateCloseSeconds;
      gate.motion ??= { to: 'closed', remaining: total, total };
    }
  }
  return { ok: true, mode: gate.mode, open: gate.open };
}

/** Preparation and siege boundaries discard motion, never save it. */
export function settleGates(state) {
  for (const gate of state.zombie.structures) if (isGate(gate)) {
    delete gate.motion; delete gate._gateIdle; clearPressure(gate);
    if (intact(gate)) physical(state, gate, modeOf(gate) === 'open');
  }
}

export function tickGates(state, dt) {
  // No navigation query here: dormant gates do not rebuild or traverse graphs.
  for (const gate of state.zombie.structures) {
    if (!isGate(gate)) continue;
    if (!intact(gate)) { delete gate.motion; delete gate._gateIdle; continue; }
    const mode = modeOf(gate);
    if (mode === 'open') continue;
    // Preparation and battle share this timing: civilians and soldiers open
    // automatic gates whenever time runs (SPEC §16.33).
    const use = useOf(state, gate);
    if (mode === 'auto' && use.request) requestGateOpening(state, gate);
    if (gate.open) {
      if (use.obstructed || mode === 'auto' && use.users) {
        delete gate.motion; gate._gateIdle = 0;
        continue;
      }
      if (!gate.motion) {
        const before = gate._gateIdle ?? 0;
        gate._gateIdle = before + dt;
        const hold = mode === 'auto' ? CONFIG.zombie.gateHoldSeconds : 0;
        if (gate._gateIdle + 1e-9 < hold) continue;
        const total = CONFIG.zombie.gateCloseSeconds;
        gate.motion = { to: 'closed', remaining: total, total };
        // Only the fraction after the hold expires counts toward closing.
        gate.motion.remaining -= Math.max(0, dt - Math.max(0, hold - before));
      } else gate.motion.remaining -= dt;
      if (gate.motion.remaining <= 1e-9) {
        delete gate.motion; delete gate._gateIdle;
        physical(state, gate, false);
      }
    } else if (gate.motion?.to === 'open') {
      gate.motion.remaining -= dt;
      if (gate.motion.remaining <= 1e-9) {
        delete gate.motion; gate._gateIdle = 0;
        physical(state, gate, true);
      }
    }
  }
}

export function gateStatus(state, id) {
  const gate = state.zombie.structures.find(s => s.id === id);
  if (!isGate(gate)) return null;
  const mode = modeOf(gate), use = intact(gate) ? useOf(state, gate) : { users: 0, obstructed: null };
  const wantsClosed = mode !== 'open' && !(mode === 'auto' && use.users);
  const obstructed = gate.open && wantsClosed ? use.obstructed : null;
  const motion = intact(gate) && gate.motion ? gate.motion.to === 'open' ? 'opening' : 'closing' : null;
  const progress = motion ? Math.max(0, Math.min(1, 1 - gate.motion.remaining / gate.motion.total)) : 0;
  let message;
  if (!intact(gate)) message = 'Destroyed. The passage is open.';
  else if (obstructed) message = `Waiting to close: ${obstructed === 'both' ? 'friendly units and zombies are' : obstructed === 'soldier' ? 'a friendly unit is' : 'a zombie is'} in the passage.`;
  else if (motion === 'opening') message = 'Opening for friendly units.';
  else if (motion === 'closing') message = 'Closing.';
  else if (mode === 'open') message = 'Held open for everyone, zombies included.';
  else if (mode === 'locked') message = 'Locked. Soldiers and civilians cannot use it.';
  else if (gate.open) message = use.users ? 'Open for friendly units passing through.' : 'Open. Waiting to close.';
  else message = 'Closed. Soldiers and civilians open it when they need to pass.';
  return { id: gate.id, type: gate.type, name: gate.type === 'highgate' ? 'High Gate' : 'Gate', mode,
    open: gate.open, motion, progress, obstructed, users: use.users, message, pressure: pressureStatus(gate) };
}
