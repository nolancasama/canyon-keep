// Shared, deterministic defence layouts for the crossfire balance test and the
// headless probe (`node test/zombie-probe.js`). Each plan spends a comparable
// amount and posts the same twelve archers facing a compact northern horde.
import { CONFIG } from '../src/config.js';
import { canShoot } from '../src/sim/zombie/combat.js';
import { flow, graph, nodeOf } from '../src/sim/zombie/graph.js';
import { zombieGameAt } from './zombie-helpers.js';

export const DEFENCES = {
  // One long line across the approach with a central two-tile opening.
  straight(g) {
    for (let x = 18; x <= 43; x++) if (x !== 30 && x !== 31) put(g, x === 18 || x === 43 ? 'stairs' : 'wall', x, 18);
    return [26, 27, 28, 29, 25, 24, 32, 33, 34, 35, 36, 37].map(x => ({ x, y: 18, layer: 1 }));
  },
  // A single arm projecting toward the horde; archers stand along its tip.
  // A scuttle connector at its root lets the commander cut it off.
  salient(g) {
    for (let y = 6; y <= 29; y++) put(g, y === 29 ? 'stairs' : y === 22 ? 'connector' : 'wall', 29, y);
    return [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(y => ({ x: 29, y, layer: 1 }));
  },
  // Two parallel walls form a corridor the route runs down; a flying bridge
  // joins their battlements so archers can shift sides overhead.
  corridor(g) {
    for (const x of [26, 33]) for (let y = 12; y <= 27; y++) put(g, y === 27 ? 'stairs' : y === 24 ? 'connector' : 'wall', x, y);
    // Funnel wings angle the horde into the corridor mouth.
    for (let x = 20; x <= 25; x++) put(g, 'wall', x, 12);
    for (let x = 34; x <= 39; x++) put(g, 'wall', x, 12);
    const bridge = g.api.placeBridge(26, 16, 33, 16);
    if (!bridge.ok) throw new Error(`corridor bridge: ${bridge.reason}`);
    return [13, 15, 17, 19, 21, 23].flatMap(y => [{ x: 26, y, layer: 1 }, { x: 33, y, layer: 1 }]);
  },
};

function put(g, type, x, y) {
  if(type==='stairs') {
    const wall=g.api.place('wall',x,y);
    if(!wall.ok) throw new Error(`wall ${x},${y}: ${wall.reason}`);
  }
  const r = g.api.place(type, x, y, type==='stairs'?{dir:y===18?'s':y===29||y===27?'s':'n'}:undefined);
  if (!r.ok) throw new Error(`${type} ${x},${y}: ${r.reason}`);
}

export function buildDefence(kind, seed = 777) {
  const g = zombieGameAt(kind === 'corridor' ? 7 : kind === 'salient' ? 6 : 1, seed), start = g.state.salvage;
  // Compare defence geometry with soldiers holding their assigned firing posts.
  g.api.stance(g.z.archers.map(a => a.id), 'hold');
  const posts = DEFENCES[kind](g);
  posts.forEach((p, i) => {
    const r = g.api.post(g.z.archers[i].id, p.x, p.y, p.layer);
    if (!r.ok) throw new Error(`${kind} post ${p.x},${p.y}: ${r.reason}`);
  });
  return { g, spent: start - g.state.salvage };
}

// Siege 1 density at a controlled horde size and approach so plans face the
// same pressure even when their tools unlock at different campaign stages.
export function releaseHorde(g, count = 180, entries = [{ id: 'north', x: 30, y: 0, name: 'North', edge: 'north' }]) {
  const r = g.api.startSiege();
  if (!r.ok) throw new Error(`start: ${r.reason}`);
  g.z.entries = entries;
  const rules = CONFIG.zombie, groups = Math.ceil(count / rules.spawnGroupSize);
  g.z.schedule = Array.from({ length: count }, (_, i) => ({
    t: (Math.floor(i / rules.spawnGroupSize) + (i % rules.spawnGroupSize) / rules.spawnGroupSize * rules.spawnGroupWindow) * rules.spawnSeconds / groups,
    ...entries[Math.floor(i / rules.spawnGroupSize) % entries.length] }));
  g.z.totalZombies = count;
}

// The commander: when zombies reach a battlement that holds a connector,
// archers on that battlement fall back past the connector (toward the keep),
// then it is detonated once they are clear or after eight seconds.
export function command(g, state) {
  const nav = graph(g.state);
  for (const c of g.z.structures) {
    if (c.type !== 'connector' || c.hp <= 0 || c.destroyed || c.fuse != null || state.ordered.has(c.id)) continue;
    const component = nav.components[4096 + c.y * 64 + c.x];
    if (!g.z.zombies.some(z => z.hp > 0 && z.layer === 1 && nav.components[nodeOf(z)] === component)) continue;
    const exposed = g.z.archers.filter(a => a.hp > 0 && a.layer === 1 && nav.components[nodeOf(a)] === component && a.y < c.y);
    exposed.forEach((a, i) => g.api.move([a.id], c.x, c.y + 1 + i % 4, 1));
    state.ordered.set(c.id, { at: g.state.time, ids: exposed.map(a => a.id) });
  }
  for (const [id, order] of state.ordered) {
    const c = g.z.structures.find(s => s.id === id);
    if (c.fuse != null || c.hp <= 0 || c.rubble) continue;
    const clear = order.ids.every(aid => { const a = g.z.archers.find(x => x.id === aid); return !a || a.hp <= 0 || a.y > c.y + 1; });
    if (clear || g.state.time - order.at > 8) { g.api.detonate(id); state.scuttled++; }
  }
}

export function measure(kind, { seconds = 120, count = 180, seed = 777, commander = true } = {}) {
  const { g, spent } = buildDefence(kind, seed);
  releaseHorde(g, count);
  const orders = { ordered: new Map(), scuttled: 0 };
  const wallHp = () => g.z.structures.reduce((sum, s) => sum + s.hp, 0), hp0 = wallHp(), keep0 = g.z.keep.hp;
  const start = flow(g.state).dist, startDist = new Map(), closest = new Map(), reachedInner = new Set();
  let underFire = 0, killsBeforeKeep = null, maxPile = 0;
  const dt = .25;
  for (let i = 0; i < Math.ceil(seconds / dt) && g.state.phase === 'live' && g.z.horde.active; i++) {
    g.api.step(dt);
    if (commander) command(g, orders);
    const field = flow(g.state).dist, archers = g.z.archers.filter(a => a.hp > 0);
    for (const z of g.z.zombies) if (!startDist.has(z.id)) startDist.set(z.id, start[Math.floor(z.y) * 64 + Math.floor(z.x)]);
    for (const z of g.z.zombies) if (z.hp > 0 && !z.neutralised) {
      const d = field[Math.floor(z.y) * 64 + Math.floor(z.x) + (z.layer ? 4096 : 0)];
      if (Number.isFinite(d)) closest.set(z.id, Math.min(closest.get(z.id) ?? Infinity, d));
      if (Math.hypot(z.x - 31.5, z.y - 31.5) <= 6) reachedInner.add(z.id);
      if (archers.some(a => canShoot(g.state, a, z))) underFire += dt;
    }
    if (killsBeforeKeep === null && g.z.keep.hp < keep0) killsBeforeKeep = g.z.killed;
    for (let i = 0; i < 4096; i++) maxPile = Math.max(maxPile, g.z.corpses[i]);
  }
  let advanced = 0;
  for (const [id, d0] of startDist) advanced += Math.max(0, d0 - (closest.get(id) ?? d0));
  return {
    kind, spent, phase: g.state.phase, time: +g.state.time.toFixed(1), killed: g.z.killed,
    killsBeforeKeep: killsBeforeKeep ?? g.z.killed,
    meanAdvance: +(advanced / startDist.size).toFixed(1), underFireSeconds: Math.round(underFire),
    wallDamage: Math.round(hp0 - wallHp()), keepDamage: Math.round(keep0 - g.z.keep.hp),
    maxPile, ramps: g.api.observations().ramps.length, reachedInner: reachedInner.size,
    climbed: g.z.zombies.filter(z => z.layer === 1).length, scuttled: orders.scuttled,
    archersAlive: g.z.archers.filter(a => a.hp > 0).length,
  };
}
