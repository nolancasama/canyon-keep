import { CONFIG } from '../../config.js';
import { random } from '../rng.js';
import { W, N, graph, invalidate, nodeOf, pileHeight, rampThreshold } from './graph.js';
import { burnFarmTile, damageBuilding } from './buildings.js';
import { rubbleSpeedAt } from './terrain.js';
import { zombieVisible } from './fog.js';

// Fire (SPEC §16.12): burning zombies, contact spread, wooden pieces, corpse
// piles and the rare scream of a burning zombie that seems, for a moment, to
// remember being human. Deterministic: every roll uses the seeded rng, and
// every limit is a hard cap, so a burning horde can never run away.
const F = () => CONFIG.zombie.fire;
const alive = u => u.hp > 0;
const fireOf = state => state.zombie.fire ??= { clock: 0, lastScream: -Infinity, screaming: null, burned: 0, events: [] };
export const burning = zombie => (zombie.burning ?? 0) > 0;
export const burnFactor = zombie => 1 - F().massLoss * Math.min(1, (zombie.burnSeconds ?? 0) / F().seconds);
export const pieceBurning = s => (s.burning ?? 0) > 0 && !s.destroyed && s.hp > 0;

// All ways of lighting a piece share the same cap. A crop tile is lost as
// soon as it catches; its remaining fire can spread to neighbouring crops.
export function ignitePiece(state, s, count = null) {
  const f = F();
  if (!f.combustible.includes(s.type) || s.destroyed || s.hp <= 0 || pieceBurning(s)) return false;
  if ((count ?? state.zombie.structures.filter(pieceBurning).length) >= f.maxBurningPieces) return false;
  s.burning = f.pieceSeconds; s.burnedFor = 0; s.spread = false;
  if (s.type === 'farm') burnFarmTile(state, s);
  return true;
}

export function resetFire(state) {
  state.zombie.fire = { clock: 0, lastScream: -Infinity, screaming: null, burned: 0, events: [] };
  for (const s of state.zombie.structures) { delete s.burning; delete s.exposure; delete s.burnedFor; delete s.spread; }
}

function burningCount(state) {
  let n = 0;
  for (const z of state.zombie.zombies) if (alive(z) && burning(z)) n++;
  return n;
}

// Sets a zombie alight. Returns false when it is already burning, recently
// put out, or the burning cap is reached.
export function ignite(state, zombie, count = null) {
  const f = F(), fire = fireOf(state);
  if (!alive(zombie) || burning(zombie) || zombie.neutralised || state.time < (zombie.fireImmune ?? -1) - 1e-9) return false;
  if ((count ?? burningCount(state)) >= f.maxBurning) return false;
  zombie.burning = f.seconds;
  if (random(state.rng) < f.staggerChance) { zombie.staggerUntil = state.time + f.staggerSeconds; zombie.staggerAngle = random(state.rng) * Math.PI * 2; }
  // A brief return of awareness: rare, one at a time, with a global pause.
  if (!fire.screaming && state.time - fire.lastScream >= f.screamCooldown - 1e-9 && random(state.rng) < f.screamChance) {
    const line = f.screamLines[Math.floor(random(state.rng) * f.screamLines.length)];
    fire.screaming = zombie.id; fire.lastScream = state.time;
    zombie.scream = { until: state.time + f.screamSeconds, line };
    zombie.staggerUntil = Math.max(zombie.staggerUntil ?? 0, state.time + f.screamSeconds);
    zombie.staggerAngle ??= random(state.rng) * Math.PI * 2;
    if (!state.zombie.city || zombieVisible(state, zombie))
      fire.events.push({ type: 'zombieScream', id: zombie.id, line, x: zombie.x, y: zombie.y, time: state.time });
    screamFear(state, zombie);
  }
  return true;
}

// A scream frightens defenders within screamRadius, falling off with
// distance, at most once per archer per screamRepeat seconds.
function screamFear(state, zombie) {
  const f = F(), m = CONFIG.zombie.morale;
  for (const a of state.zombie.archers) {
    if (!alive(a) || state.time < (a.screamCalm ?? -1) - 1e-9) continue;
    const d = Math.hypot(a.x - zombie.x, a.y - zombie.y);
    if (d > f.screamRadius) continue;
    let fear = f.screamFear * (1 - d / f.screamRadius);
    if (a.stance !== 'distance') fear *= m.holdFactor;
    fear *= state.zombie.leadership ? leadershipFactor(state) : 1;
    a.morale = Math.max(0, (a.morale ?? 100) - fear);
    a.screamCalm = state.time + f.screamRepeat;
  }
}
function leadershipFactor(state) {
  const { ranks, fearPerRank } = CONFIG.zombie.leadership;
  return 1 - fearPerRank * Math.max(0, ranks.findIndex(r => r.name === state.zombie.leadership.rank));
}

// A staggering or screaming zombie lurches about inside its own tile: no
// attack, no progress, never through masonry.
export function stagger(state, zombie, dt) {
  if (state.time >= (zombie.staggerUntil ?? -1) - 1e-9) return false;
  if (zombie.climb || zombie._moveTo != null) return false;
  const tile = nodeOf(zombie) % N, x0 = tile % W + .08, y0 = Math.floor(tile / W) + .08;
  zombie.staggerAngle += (Math.sin(state.time * 7 + zombie.id) * 2.5) * dt;
  const step = F().staggerSpeed * (zombie.speed ?? 1) * dt * (zombie.layer ? 1 : rubbleSpeedAt(state, zombie.x, zombie.y));
  let x = zombie.x + Math.cos(zombie.staggerAngle) * step, y = zombie.y + Math.sin(zombie.staggerAngle) * step;
  if (x < x0 || x > x0 + .84) { zombie.staggerAngle = Math.PI - zombie.staggerAngle; x = Math.min(x0 + .84, Math.max(x0, x)); }
  if (y < y0 || y > y0 + .84) { zombie.staggerAngle = -zombie.staggerAngle; y = Math.min(y0 + .84, Math.max(y0, y)); }
  zombie.x = x; zombie.y = y;
  return true;
}

export function tickFire(state, dt, damageZombie, destroyPiece) {
  const z = state.zombie, f = F(), fire = fireOf(state);
  if (fire.screaming != null) {
    const s = z.zombies.find(u => u.id === fire.screaming);
    if (!s || !alive(s) || state.time >= s.scream.until - 1e-9) { if (s) delete s.scream; fire.screaming = null; }
  }
  let any = false;
  for (const u of z.zombies) {
    if (!burning(u)) continue;
    if (!alive(u)) { u.burning = 0; continue; }
    any = true;
    u.burnSeconds = (u.burnSeconds ?? 0) + dt;
    u.burning -= dt;
    damageZombie(state, u, f.dps * dt);
    if (u.burning <= 1e-9) { u.burning = 0; u.fireImmune = state.time + f.immuneSeconds; }
  }
  for (const s of z.structures) if (pieceBurning(s)) {
    any = true;
    s.burning -= dt; s.burnedFor = (s.burnedFor ?? 0) + dt;
    if (s.type === 'farm') burnFarmTile(state, s);
    else if (s.building != null) damageBuilding(state, s, f.pieceDps * dt);
    else s.hp = Math.max(0, s.hp - f.pieceDps * dt);
    if (s.hp <= 1e-9) { s.burning = 0; destroyPiece(state, s); }
    else if (s.burning <= 1e-9) s.burning = 0;
  }
  fire.active = any;
  fire.clock += dt;
  if (!any || fire.clock + 1e-9 < f.spreadEvery) return;
  const step = fire.clock; fire.clock = 0;
  spread(state, step);
}

// Every spreadEvery seconds: contact between zombies on the same layer,
// burning zombies against wooden pieces, wooden pieces to wooden neighbours,
// and burning bodies on corpse piles.
function spread(state, step) {
  const z = state.zombie, f = F(), units = z.zombies;
  const heads = new Int32Array(graph(state).adj.length).fill(-1), next = new Int32Array(units.length);
  const hot = new Set();
  let count = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]; if (!alive(u)) continue;
    const node = nodeOf(u); if (node < 0) continue;
    next[i] = heads[node]; heads[node] = i;
    if (burning(u)) { count++; hot.add(node); }
  }
  // Contact: each burning zombie may light one neighbour within spreadRadius.
  for (const node of [...hot]) for (let i = heads[node]; i >= 0; i = next[i]) {
    const u = units[i]; if (!burning(u) || count >= f.maxBurning) continue;
    if (random(state.rng) >= f.spreadChance) continue;
    const tile = node % N, layer = node - tile, tx = tile % W, ty = Math.floor(tile / W);
    let lit = false;
    for (let dy = -1; dy <= 1 && !lit; dy++) for (let dx = -1; dx <= 1 && !lit; dx++) {
      const x = tx + dx, y = ty + dy; if (x < 0 || y < 0 || x >= W || y >= W) continue;
      for (let j = heads[layer + y * W + x]; j >= 0; j = next[j]) {
        const v = units[j];
        if (v === u || burning(v) || Math.hypot(v.x - u.x, v.y - u.y) > f.spreadRadius) continue;
        if (ignite(state, v, count)) { count++; lit = true; break; }
      }
    }
  }
  // Wooden pieces: a burning zombie on or beside one for pieceIgnite seconds.
  const tiles = new Set([...hot].filter(n => n < 2 * N).map(n => n % N));
  let burningPieces = z.structures.filter(pieceBurning).length;
  for (const s of z.structures) {
    if (!f.combustible.includes(s.type) || s.destroyed || s.hp <= 0) continue;
    const t = s.y * W + s.x, near = tiles.has(t) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => s.x + dx >= 0 && s.y + dy >= 0 && s.x + dx < W && s.y + dy < W && tiles.has(t + dy * W + dx));
    s.exposure = near ? (s.exposure ?? 0) + step : 0;
    if (s.exposure >= f.pieceIgnite - 1e-9 && ignitePiece(state, s, burningPieces)) burningPieces++;
  }
  // Wood to wood, once per fire, never across stone (only touching wood).
  for (const s of z.structures) {
    if (!pieceBurning(s) || s.spread || (s.burnedFor ?? 0) < f.pieceSpreadAfter - 1e-9) continue;
    s.spread = true;
    for (const o of z.structures) {
      if (o === s || pieceBurning(o) || !f.combustible.includes(o.type) || o.destroyed || o.hp <= 0 || Math.abs(o.x - s.x) + Math.abs(o.y - s.y) !== 1) continue;
      if (burningPieces < f.maxBurningPieces && random(state.rng) < f.pieceSpreadChance && ignitePiece(state, o, burningPieces)) burningPieces++;
    }
  }
  // Corpse piles under burning bodies lose mass; a ramp burned below its
  // threshold stops being a ramp.
  const nav = graph(state), ramps = new Set(nav.ramps.map(r => r.ground));
  let lost = 0, dropped = false;
  for (const node of hot) {
    if (node >= N) continue;
    const mass = z.corpses[node]; if (!mass) continue;
    const loss = mass * Math.min(1, f.pileBurn * step);
    const wasRamp = ramps.has(node);
    z.corpses[node] = mass - loss; lost += loss;
    if (wasRamp && pileHeight(z.corpses, nav.walk, nav.walls, node, nav.ditches) < rampThreshold(nav, node)) dropped = true;
  }
  if (lost) fireOf(state).burned += lost;
  if (dropped) { z.rampRevision++; invalidate(state); }
}

// Fear from fire, per second, for one archer (added to morale.js's sum).
export function fireFear(state, archer) {
  const f = F(), z = state.zombie;
  if (!z.fire?.active) return 0;
  let n = 0;
  for (const u of z.zombies) if (alive(u) && burning(u) && (u.layer === archer.layer || !(u.layer > 1 || archer.layer > 1))
    && Math.hypot(u.x - archer.x, u.y - archer.y) <= f.fearRadius) n++;
  let fear = Math.min(f.fearCap, n * f.fearEach);
  if (!(archer.layer > 1) && z.structures.some(s => pieceBurning(s) && Math.hypot(s.x + .5 - archer.x, s.y + .5 - archer.y) <= f.pieceFearRadius)) fear += f.pieceFear;
  return fear;
}
