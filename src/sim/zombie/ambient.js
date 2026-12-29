import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { random } from '../rng.js';
import { W, graph } from './graph.js';
import { spawnZombie } from './combat.js';
import { isVisiblePoint, visibleZombies } from './fog.js';

const rules = () => CONFIG.zombie.ambient;
const grace = state => state.zombie.campaign === 'survival' ? CONFIG.zombie.survival.wandererGrace : rules().grace;
// Static terrain candidates only; dynamic occupancy, distance and vision are
// checked at a spawn event, never by a per-tick map scan.
const edgeTiles = [];
for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
  if ((x === 0 || y === 0 || x === W - 1 || y === W - 1) && ZOMBIE_MAP.map[y][x] === '.')
    edgeTiles.push({ x, y, edge: x === 0 ? 'west' : x === W - 1 ? 'east' : y === 0 ? 'north' : 'south' });
}
const groupInterval = state => rules().groupMinInterval + random(state) * (rules().groupMaxInterval - rules().groupMinInterval);
export function initializeAmbient(state) {
  return state.zombie.ambient ??= { wandererCountdown: grace(state),
    groupCountdown: (state.zombie.campaign === 'survival' ? 0 : rules().grace) + groupInterval(state), nextGroup: 1 };
}
function candidates(state) {
  const z = state.zombie, nav = graph(state), distance = rules().structureDistance;
  return edgeTiles.filter(p => nav.walk[p.y * W + p.x] && (!z.city || z.roads[p.y * W + p.x]) && !isVisiblePoint(state, p.x, p.y) &&
    [z.keep, ...z.structures].every(s => {
      // Tile centres measure distance to the closest occupied structure tile.
      const dx = Math.max(s.x - p.x, 0, p.x - (s.x + (s.w ?? 1) - 1));
      const dy = Math.max(s.y - p.y, 0, p.y - (s.y + (s.h ?? 1) - 1));
      return Math.hypot(dx, dy) >= distance;
    }));
}
function spawn(state, count, group = null) {
  const allowed = candidates(state);
  if (!allowed.length) return;
  const origin = allowed[Math.floor(random(state) * allowed.length)];
  for (let i = 0; i < count; i++) {
    const entry = group === null ? allowed[Math.floor(random(state) * allowed.length)] : origin;
    const kind = group !== null && state.siegeIndex >= rules().runnerHorde && random(state) < rules().runnerShare ? 'runner' : 'shambler';
    // Ambient placement must use the checked tile exactly: the authored-horde
    // crowd spill can otherwise move a spawn into vision or too near a wall.
    spawnZombie(state, { ...entry, kind, ambient: group === null ? 'wanderer' : 'group', group, exact: true });
  }
}
export function stepAmbient(state, dt) {
  const z = state.zombie, a = initializeAmbient(state), r = rules();
  const survival = z.campaign === 'survival';
  a.wandererCountdown -= dt;
  if (!survival || z.hq.established) a.groupCountdown -= dt;
  if (state.time + 1e-9 < grace(state)) return;
  if (a.wandererCountdown <= 1e-9) {
    a.wandererCountdown = r.wandererInterval;
    const alive = z.zombies.filter(a => a.hp > 0 && !a.neutralised && a.ambient === 'wanderer').length;
    const classicCap = r.wandererCap + r.capPerHorde * z.survived;
    const cap = survival ? Math.min(classicCap, CONFIG.zombie.survival.wandererCap + (z.joinedSurvivors ?? 0)) : classicCap;
    const count = Math.min(cap - alive,
      r.wandererMin + Math.floor(random(state) * (r.wandererMax - r.wandererMin + 1)));
    if (count > 0) spawn(state, count);
  }
  if ((!survival || z.hq.established) && a.groupCountdown <= 1e-9) {
    // Recheck after the exclusion window rather than accumulating missed waves.
    a.groupCountdown = groupInterval(state);
    if (z.horde.active || z.horde.countdown > r.hordeExclusion)
      spawn(state, Math.min(r.groupCap, r.groupSize + r.groupPerHorde * z.survived), a.nextGroup++);
  }
}
export function ambientStatus(state) {
  const seen = visibleZombies(state);
  return { wanderers: seen.filter(z => z.ambient === 'wanderer').length,
    groups: new Set(seen.filter(z => z.ambient === 'group').map(z => z.group)).size };
}
