// Headless trench kill-zone probe: `node test/zombie-trench-probe.js [layout] [count] [seconds]`.
// Releases a northern horde, with no archers, into a trench layout. A fixed
// share of the zombies standing in trench tiles is killed each half second
// (a stand-in for archer fire), so the trenches fill as a kill zone would.
// Reports progress, stalls, trench re-entries, crossing spread and fill.
import { CONFIG } from '../src/config.js';
import { damageZombie } from '../src/sim/zombie/combat.js';
import { flow, graph, nodeOf, N } from '../src/sim/zombie/graph.js';
import { isStuck } from '../src/sim/zombie/diagnostics.js';
import { zombieGameAt } from './zombie-helpers.js';
import { releaseHorde } from './zombie-defences.js';

export const TRENCH_LAYOUTS = {
  single: g => row(g, 14, 8, 55),
  parallel: g => { row(g, 12, 8, 55); row(g, 15, 8, 55); row(g, 18, 8, 55); },
  field: g => { for (let y = 12; y <= 17; y++) row(g, y, 8, 55); },
  wall: g => { wallRow(g, 20, 8, 55, []); row(g, 19, 8, 55); },
  narrow: g => { wallRow(g, 20, 8, 55, [30, 31]); for (let y = 15; y <= 19; y++) row(g, y, 24, 37); },
  mixed: g => { row(g, 13, 8, 55); for (let x = 8; x <= 55; x += 2) g.api.place('halfwall', x, 16); row(g, 18, 8, 55); },
  full: g => { row(g, 14, 8, 55); fill(g, 14, 8, 55, 1); },
  ring: g => { for (let y = 23; y <= 26; y++) row(g, y, 22, 40); for (let y = 27; y <= 40; y++) for (const x of [22, 23, 39, 40]) g.api.place('ditch', x, y); },
  partial: g => { row(g, 14, 8, 55); fill(g, 14, 8, 55, 0); for (const x of [20, 21, 40, 41]) g.z.corpses[14 * 64 + x] = CONFIG.zombie.ditchFillMass; },
};
function row(g, y, x0, x1) { for (let x = x0; x <= x1; x++) g.api.place('ditch', x, y); }
function wallRow(g, y, x0, x1, gaps) { for (let x = x0; x <= x1; x++) if (!gaps.includes(x)) g.api.place('wall', x, y); }
function fill(g, y, x0, x1, share) { for (let x = x0; x <= x1; x++) g.z.corpses[y * 64 + x] = CONFIG.zombie.ditchFillMass * share; }

export function trenchProbe(layout = 'single', { count = 150, seconds = 90, killShare = 0.12, seed = 777, archers = false } = {}) {
  const g = zombieGameAt(6, seed);
  g.state.salvage = 1e6;
  if (!archers) g.z.archers = []; g.z.keep.hp = g.z.keep.maxHp = 1e9;
  TRENCH_LAYOUTS[layout](g);
  releaseHorde(g, count, [{ id: 'north', x: 30, y: 0, name: 'North', edge: 'north' }]);
  const track = new Map(), crossings = new Map();
  let reentries = 0, maxStuck = 0, stuckSamples = 0, samples = 0, kills = 0;
  const rows = [];
  const dt = 0.5;
  for (let t = 0; t < seconds; t += dt) {
    g.api.step(dt);
    const nav = graph(g.state), field = flow(g.state);
    const live = g.z.zombies.filter(z => z.hp > 0);
    // Kill zone: deterministic share of zombies inside trenches.
    const inside = live.filter(z => z.layer === 0 && nav.ditches[nodeOf(z) % N]).sort((a, b) => a.id - b.id);
    for (let i = 0; i < Math.floor(inside.length * killShare + (t * 7 % 1)); i++) { damageZombie(g.state, inside[i * 3 % inside.length], 1e6); kills++; }
    for (const z of live) {
      if (z.hp <= 0) continue;
      const tile = nodeOf(z) % N, info = track.get(z.id) ?? { last: -1, left: new Set(), best: Infinity, since: 0 };
      if (tile !== info.last) {
        if (nav.ditches[info.last] && !nav.ditches[tile]) info.left.add(info.last);
        if (nav.ditches[tile] && info.left.has(tile)) reentries++;
        if (nav.ditches[tile] && !nav.ditches[info.last]) crossings.set(tile % 64, (crossings.get(tile % 64) ?? 0) + 1);
        info.last = tile;
      }
      const d = field.dist[nodeOf(z)];
      if (d < info.best - 1e-6) { info.best = d; info.since = g.state.time; }
      track.set(z.id, info);
      const nearTrench = [tile, tile - 1, tile + 1, tile - 64, tile + 64].some(t => t >= 0 && t < N && nav.ditches[t]);
      if (!nearTrench) { samples++; continue; }
      if (g.state.time - info.since > 8 && Number.isFinite(d)) stuckSamples++;
      maxStuck = Math.max(maxStuck, g.state.time - info.since);
      samples++;
    }
    if (Math.abs(t % 10 - 9.5) < 1e-9) {
      const ditchTiles = nav.ditches.map((d, i) => d ? i : -1).filter(i => i >= 0);
      const fillShare = ditchTiles.reduce((s, i) => s + Math.min(1, (g.z.corpses[i] ?? 0) / CONFIG.zombie.ditchFillMass), 0) / Math.max(1, ditchTiles.length);
      rows.push({ t: +(t + dt).toFixed(1), alive: live.length, arrived: live.filter(z => field.dist[nodeOf(z)] <= 2).length,
        inTrench: inside.length, diagStuck: live.filter(isStuck).length, kills, fill: +(fillShare * 100).toFixed(1) });
    }
  }
  if (process.env.WHERE) { const field = flow(g.state); const c = {}; for (const z of g.z.zombies.filter(z => z.hp > 0 && field.dist[nodeOf(z)] > 2)) { const k = `${Math.floor(z.x)},${Math.floor(z.y)} ${z._act}/${z._via} d=${field.dist[nodeOf(z)].toFixed(1)}`; c[k] = (c[k] ?? 0) + 1; } console.log(c); }
  const used = [...crossings.values()];
  return { layout, rows, reentries, maxStuckSeconds: +maxStuck.toFixed(1), stuckShare: +(stuckSamples / Math.max(1, samples)).toFixed(3),
    crossingColumns: used.length, busiestColumnShare: +(Math.max(0, ...used) / Math.max(1, used.reduce((a, b) => a + b, 0))).toFixed(2) };
}

if (process.argv[1]?.endsWith('zombie-trench-probe.js')) {
  const layouts = process.argv[2] && process.argv[2] !== 'all' ? [process.argv[2]] : Object.keys(TRENCH_LAYOUTS);
  for (const layout of layouts) {
    const r = trenchProbe(layout, { count: Number(process.argv[3] ?? 150), seconds: Number(process.argv[4] ?? 90), archers: !!process.env.ARCHERS, killShare: process.env.ARCHERS ? 0 : 0.12 });
    console.log(`\n== ${layout}: re-entries ${r.reentries} · longest no-progress ${r.maxStuckSeconds}s · stalled share ${r.stuckShare} · crossing columns ${r.crossingColumns} · busiest ${r.busiestColumnShare}`);
    console.table(r.rows);
  }
}
