// Elevated walkways (SPEC §16.24): freestanding timber decks on pillars.
// Pure helpers for pillar placement, support and future rubble clearance.
import { W, isWalkway, isThinDeck, carriesDeck } from './graph.js';

const ORTHOGONAL = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const branch = state => state.zombie ?? state;

// Solid deck-carrying pieces (walls, stairs, gates, connectors, house roofs)
// hold a walkway end up; spans and other walkways without a pillar do not.
const solidDeck = s => !!s && carriesDeck(s) && !isThinDeck(s);
const standingPillar = s => isWalkway(s) && carriesDeck(s) && s.pillar === true;

function byTile(zombie) {
  const map = new Map();
  for (const s of zombie.structures) map.set(s.y * W + s.x, s);
  return map;
}
const inKeep = (keep, x, y) => !!keep && x >= keep.x && x < keep.x + keep.w && y >= keep.y && y < keep.y + keep.h;

/** True when an orthogonal neighbour of (x, y) can carry a non-pillar span. */
export function supported(state, x, y, tiles = byTile(branch(state))) {
  const zombie = branch(state);
  for (const [dx, dy] of ORTHOGONAL) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= W) continue;
    if (inKeep(zombie.keep, nx, ny)) return true;
    const s = tiles.get(ny * W + nx);
    if (solidDeck(s) || standingPillar(s)) return true;
  }
  return false;
}

/** Every other tile stands on a pillar; so does any tile with nothing beside it to rest on. */
export function pillarAt(state, x, y, tiles) {
  return (x + y) % 2 === 0 || !supported(state, x, y, tiles);
}

/** Older pieces without a stored flag derive it the same way (pillar tiles first). */
export function derivePillars(state) {
  const zombie = branch(state), tiles = byTile(zombie);
  const missing = zombie.structures.filter(s => isWalkway(s) && typeof s.pillar !== 'boolean');
  for (const s of missing) if ((s.x + s.y) % 2 === 0) s.pillar = true;
  for (const s of missing) if (typeof s.pillar !== 'boolean') s.pillar = pillarAt(zombie, s.x, s.y, tiles);
}

/** Intact non-pillar walkways that have lost everything they rested on. */
export function unsupportedWalkways(state) {
  const zombie = branch(state), tiles = byTile(zombie);
  return zombie.structures.filter(s => isWalkway(s) && carriesDeck(s) && !s.pillar && !supported(zombie, s.x, s.y, tiles));
}

/**
 * Ground tiles a future rubble system must clear before this piece stands:
 * only a walkway's pillar, the whole footprint of anything solid.
 */
export function foundationTiles(piece) {
  if (!piece) return [];
  if (isWalkway(piece)) return piece.pillar ? [{ x: piece.x, y: piece.y }] : [];
  return [{ x: piece.x, y: piece.y }];
}
