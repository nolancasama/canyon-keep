import { W, N, levelOf, centerOf, graph, friendlyGraph, isGate, isSpan, isWalkway, isStairPiece, isWalkwayStair, keepReach, keepPath, fromKeep, stairEntry, pieceHeight, surfaceHeight } from './graph.js';

// Who can get where from the keep, and why not (SPEC §16.9). Read-only: every
// answer comes from the same graph that units walk in battle.

const STEPS = [['n', 0, -1], ['e', 1, 0], ['s', 0, 1], ['w', -1, 0]];
export const DIR_NAME = { n: 'north', e: 'east', s: 'south', w: 'west' };
const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
const valid = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < W && y < W;
const intact = s => !s.destroyed && !s.rubble && s.hp > 0;
const isStair = isStairPiece;
const tileOf = s => s.y * W + s.x;
const sides = tile => STEPS.map(([dir, dx, dy]) => ({ dir, x: tile % W + dx, y: Math.floor(tile / W) + dy }))
  .filter(p => valid(p.x, p.y)).map(p => ({ ...p, tile: p.y * W + p.x }));

/**
 * The status of a stair's entrance. `blocked`: nothing to step onto there.
 * `isolated`: physically sound, but the garrison cannot walk to the entrance.
 * `connected`: it can. A walkable entrance tile alone is not a connection.
 */
export function stairStatus(state, s, dir, layout = graph(state)) {
  const entry = stairEntry(layout, tileOf(s), dir, pieceHeight(s), isWalkway(s) || isWalkwayStair(s)), name = DIR_NAME[dir] ?? '?';
  const step = STEPS.find(d => d[0] === dir), entrance = step ? { x: s.x + step[1], y: s.y + step[2] } : null;
  const distance = entry === null ? Infinity : keepReach(state).dist[entry];
  const status = entry === null ? 'blocked' : Number.isFinite(distance) ? 'connected' : 'isolated';
  const text = { connected: 'connected to keep', isolated: 'isolated from keep', blocked: 'blocked, nothing to step onto' }[status];
  return { dir, entrance, valid: entry !== null, connected: status === 'connected', status, distance,
    message: `Stair entrance: ${name[0].toUpperCase()}${name.slice(1)} — ${text}` };
}

/** Why a clicked tile has no standing surface on the intended level. */
export function missingSurface(state, x, y, layer) {
  if (!valid(x, y)) return 'Outside the map';
  if (layer > 1 && state.zombie.city) return 'No standing room on this storey';
  const s = state.zombie.structures.find(s => s.x === x && s.y === y);
  if (s?.type === 'drawbridge' && intact(s) && s.raised && layer === 1) return 'Drawbridge is raised: lower it first';
  if (s?.rubble) return 'Rubble: nobody can stand here';
  if (layer === 1) return s && !intact(s) ? 'Destroyed: rebuild it first' : 'No wall top here';
  return s && intact(s) ? 'Choose the wall top' : 'Nobody can stand here';
}

// Of the two ends of a stair edge, the stair itself is the higher deck.
const stairTile = (g, a, b) => (a < N ? b : b < N ? a : g.deckHeight[a - N] > g.deckHeight[b - N] ? a : b) % N;

/** The quickest walk from the keep to `target`, or the missing connection. */
export function accessReport(state, target) {
  const height = surfaceHeight(state, target), path = keepPath(state, target);
  if (!path) return { ...whyCut(state, target), height };
  const g = friendlyGraph(graph(state)), stairs = [];
  for (let i = 1; i < path.length; i++) {
    const edge = g.adj[path[i - 1]].find(e => e.node === path[i]);
    if (edge?.transition === 'stair') stairs.push(g.decks[stairTile(g, path[i - 1], path[i])].id);
  }
  return { ok: true, height, path: path.map(centerOf), stairs };
}

// Everything joined to a node, optionally without one stair's own entrance.
function connected(g, start, withoutStair = -1) {
  const seen = new Set([start]);
  for (const node of seen) for (const e of g.adj[node]) if (!(e.transition === 'stair' && stairTile(g, node, e.node) === withoutStair)) seen.add(e.node);
  return seen;
}

// Take everything connected to the target, then look along its border for the
// one thing that would join it to ground or walls the garrison can reach.
function whyCut(state, target) {
  const g = friendlyGraph(graph(state)), seen = connected(g, target), queue = [...seen], reached = node => fromKeep(state, node);
  const structures = state.zombie.structures.filter(intact);
  for (const s of structures) if (s.type === 'drawbridge' && s.raised) {
    const ends = s.anchors.map(p => N + tileOf(p));
    if (ends.some(n => seen.has(n)) && ends.some(reached)) return fail('Drawbridge is raised: lower it to connect this section', { fix: { x: s.x, y: s.y } });
  }
  // A stair the player only has to turn round, provided its own walkway still
  // leads to the target without the entrance it would lose.
  const stairs = structures.filter(s => isStair(s) && seen.has(N + tileOf(s)));
  for (const s of stairs) {
    if (!connected(g, target, tileOf(s)).has(N + tileOf(s))) continue;
    const better = STEPS.map(d => stairStatus(state, s, d[0])).filter(a => a.connected).sort((a, b) => a.distance - b.distance)[0];
    if (better) return fail(`Stair entrance faces ${DIR_NAME[s.dir]}, away from the reachable area: rotate it to face ${DIR_NAME[better.dir]}`, { fix: { x: s.x, y: s.y, dir: better.dir } });
  }
  for (const s of structures) if (isGate(s) && s.mode === 'locked' && !s.open) {
    const around = sides(tileOf(s));
    if (around.some(p => seen.has(p.tile)) && around.some(p => g.walk[p.tile] && reached(p.tile))) return fail('A locked gate cuts this off from the keep: change it to Automatic or Hold Open', { fix: { x: s.x, y: s.y } });
  }
  if (target < N) return fail('Walls cut this ground off from the keep');
  if (levelOf(target) > 1) return fail('No open route to this storey');
  // A neighbouring walkway the garrison can reach, at another height.
  for (const node of queue) if (levelOf(node) === 1) for (const p of sides(node - N)) {
    if (g.deckHeight[p.tile] > 0 && !g.roof[p.tile] && g.deckHeight[p.tile] !== g.deckHeight[node - N] && reached(N + p.tile))
      return fail('Standard wall and high wall need a stair transition', { fix: { x: (node - N) % W, y: Math.floor((node - N) / W) } });
  }
  if (stairs.length) {
    const s = stairs[0], status = stairStatus(state, s, s.dir);
    return fail(status.valid ? `Stair entrance (${DIR_NAME[s.dir]}) is cut off from the keep` : `Stair entrance (${DIR_NAME[s.dir]}) is blocked`, { fix: { x: s.x, y: s.y } });
  }
  return fail(`No staircase connects this ${isSpan(g.decks[target - N]) ? 'bridge' : isWalkway(g.decks[target - N]) ? 'walkway' : 'wall'} to accessible ground`);
}
