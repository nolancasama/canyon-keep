import { CONFIG } from '../../config.js';
import { N, W, graph, flow, isGate, nodeOf } from './graph.js';

// Gate pressure, gates out of favour and the stalemate clock (SPEC §16.17).
// Nobody hacks a gate down alone: it gives way to the crowd pressing on it.
const rules = () => CONFIG.zombie;
const ruleOf = gate => rules().gatePressure[gate.type];
const massOf = zombie => rules().pressureMass[zombie.kind] ?? rules().pressureMass.shambler;
const around = tile => {
  const x = tile % W, result = [];
  if (x < W - 1) result.push(tile + 1);
  if (tile + W < N) result.push(tile + W);
  if (x > 0) result.push(tile - 1);
  if (tile >= W) result.push(tile - W);
  return result;
};
const tileOf = s => s.y * W + s.x;

/** All pressure state is transient: opening, settling or losing a gate drops it. */
export function clearPressure(gate) {
  for (const key of ['_gateStress', '_gatePressure', '_gateCrowd', '_gateHeld', '_gatePeak', '_gateAvoid', '_gateRest', '_gateWarned']) delete gate[key];
}

// Closed gates standing side by side are one gatehouse.
function gatehouses(nav) {
  if (nav.gatehouses) return nav.gatehouses;
  const seen = new Set(), houses = [];
  for (let tile = 0; tile < N; tile++) {
    if (!isGate(nav.walls[tile]) || seen.has(tile)) continue;
    const tiles = [tile]; seen.add(tile);
    for (const t of tiles) for (const other of around(t)) if (isGate(nav.walls[other]) && !seen.has(other)) { seen.add(other); tiles.push(other); }
    houses.push(tiles);
  }
  return nav.gatehouses = houses;
}

/**
 * The crowd pushing on a gatehouse: occupied ground tiles whose shared field
 * leads into it, each joined to the last through other occupied tiles, at most
 * `depth` tiles deep. Not a radius: a body beside the gate on its way elsewhere,
 * or cut off from the crush by a gap, adds nothing.
 */
function press(nav, next, house, mass, bodies) {
  const leaves = new Set(house), pushed = new Set(), seen = new Set();
  let layer = [], value = 0, crowd = 0;
  for (const leaf of house) for (const tile of around(leaf)) if (nav.walk[tile] && bodies[tile] && next[tile] === leaf) { pushed.add(leaf); seen.add(tile); layer.push(tile); }
  for (let depth = 0; depth < rules().gatePressure.depth && layer.length; depth++) {
    const behind = [];
    for (const tile of layer) {
      value += mass[tile]; crowd += bodies[tile];
      for (const other of around(tile)) if (!seen.has(other) && !leaves.has(other) && nav.walk[other] && bodies[other] && next[other] === tile) { seen.add(other); behind.push(other); }
    }
    layer = behind;
  }
  return { value, crowd, pushed, tiles: seen };
}

// Anything that shows the battle is still moving restarts the clock.
function battleMark(state) {
  const z = state.zombie;
  let standing = 0, soldiers = 0;
  for (const s of z.structures) if (!s.destroyed && s.hp > 0) standing++;
  for (const a of z.archers) if (a.hp > 0) soldiers++;
  return `${z.killed ?? 0}:${soldiers}:${standing}:${z.keep.hp}:${z.keep.door?.hp}`;
}

/** True once the last wave is in and nothing has been lost on either side for a while. */
export const stalemate = state => !!state.zombie._stalemate?.active;

export function tickStalemate(state) {
  const z = state.zombie, mark = battleMark(state);
  let clock = z._stalemate;
  if (!clock || clock.since > state.time) {
    clock = { mark, since: state.time, active: false };
    Object.defineProperty(z, '_stalemate', { value: clock, writable: true, configurable: true, enumerable: false });
  }
  if (clock.mark !== mark || z.spawnIndex < z.schedule.length) { clock.mark = mark; clock.since = state.time; }
  clock.active = state.time - clock.since >= rules().stalemate.seconds - 1e-9;
}

/** Structure damage per second one zombie does to masonry (gates take none). */
export const masonryDps = (state, zombie) => Math.max(rules().masonryDps[zombie.kind] ?? rules().masonryDps.shambler, stalemate(state) ? rules().stalemate.masonryDps : 0);

/**
 * One tick of every closed gatehouse. `_push` is set by the zombie's own step
 * when it heads along the shared field; the dead never count. Returns the
 * leaves that failed, for the caller's ordinary destruction path.
 */
export function tickGatePressure(state, dt) {
  const z = state.zombie, nav = graph(state), houses = gatehouses(nav), p = rules().gatePressure, failed = [];
  if (!houses.length) return failed;
  const mass = new Float32Array(N), bodies = new Uint16Array(N), next = flow(state).next;
  for (const zombie of z.zombies) if (zombie._push && zombie.hp > 0 && zombie.layer !== 1 && !zombie.climb && !zombie.neutralised) {
    const tile = nodeOf(zombie); mass[tile] += massOf(zombie); bodies[tile]++;
  }
  // Tiles in a crush this tick, read by the zombies' next step.
  const crush = nav.crush = new Uint8Array(N);
  let avoided = false, refresh = false;
  for (const house of houses) for (const tile of house) if (nav.walls[tile]._gateAvoid != null) {
    const gate = nav.walls[tile];
    if (state.time < gate._gateAvoid - 1e-9) avoided = true;
    else { delete gate._gateAvoid; gate._gateHeld = 0; gate._gateRest = state.time + rules().gateAvoidSeconds * 2; refresh = true; }
  }
  for (const house of houses) {
    const gates = house.map(tile => nav.walls[tile]), { value, crowd, pushed, tiles } = press(nav, next, house, mass, bodies);
    for (const tile of tiles) crush[tile] = 1;
    const before = gates[0]._gateStress ?? 0, rate = value > before ? p.buildSeconds : p.reliefSeconds;
    const stress = before + (value - before) * (1 - Math.exp(-dt / rate));
    for (const gate of gates) { gate._gateStress = stress < 1e-3 ? 0 : stress; gate._gatePressure = value; gate._gateCrowd = crowd; }
    if (!crowd) { for (const gate of gates) { gate._gateHeld = 0; gate._gatePeak = 0; } continue; }
    // The weakest pushed leaf gives first; the whole crowd leans on it.
    const weakest = gates.filter(g => pushed.has(tileOf(g))).sort((a, b) => ruleOf(a).hold - ruleOf(b).hold || a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id)[0];
    const { hold, rate: perMass } = ruleOf(weakest);
    const damage = perMass * Math.max(0, Math.min(stress, value, p.cap) - hold) + (stalemate(state) ? crowd * rules().stalemate.gateDps : 0);
    if (damage > 0) {
      weakest.hp = Math.max(0, weakest.hp - damage * dt);
      if (weakest.hp <= 1e-9) failed.push(weakest);
    }
    // A crowd too small for this gate, and no longer growing, tries elsewhere
    // for a while. One gatehouse at a time, so failed crowds join up.
    const lead = gates[0], growing = value > (lead._gatePeak ?? 0) + .5;
    if (value > hold || growing) { lead._gateHeld = 0; lead._gatePeak = Math.max(value, lead._gatePeak ?? 0); }
    else lead._gateHeld = (lead._gateHeld ?? 0) + dt;
    if (!avoided && lead._gateHeld >= rules().gatePatience - 1e-9 && state.time >= (lead._gateRest ?? 0)) {
      for (const gate of gates) gate._gateAvoid = state.time + rules().gateAvoidSeconds;
      avoided = refresh = true;
    }
  }
  // Only the shared field depends on favour; the physical graph is unchanged.
  if (refresh) nav.flow = null;
  return failed;
}

/** What the player is told about a gate: no countdown, only how it is faring. */
export function pressureStatus(gate) {
  const p = rules().gatePressure, { hold } = ruleOf(gate), value = gate._gatePressure ?? 0, stress = gate._gateStress ?? 0;
  const load = stress / hold, health = gate.hp / gate.maxHp, difference = value - stress;
  const closed = !gate.open && !gate.destroyed && gate.hp > 0;
  const failing = load > 1 && (health <= p.criticalHp || gate.hp <= p.criticalSeconds * ruleOf(gate).rate * (Math.min(stress, p.cap) - hold));
  const stage = !closed || load < p.buildingAt ? 'holding' : load <= 1 ? 'building' : failing ? 'critical' : 'straining';
  return {
    value, hold, stress, load, crowd: gate._gateCrowd ?? 0, stage,
    trend: Math.abs(difference) < 1 ? 'steady' : difference > 0 ? 'rising' : 'falling',
    damage: health <= 0 ? 'broken' : health <= p.criticalHp ? 'critical' : health <= p.damagedHp ? 'damaged' : 'sound',
  };
}
