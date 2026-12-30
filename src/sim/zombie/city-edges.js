import { ZOMBIE_SIZE as W } from '../../data/zombie/map.js';

// Each edge is stored on both tiles. Windows retain their movement bit.
export function edgeBlocked(z, from, to, sight = false) {
  if (!z.edges) return false;
  const step = to - from;
  const mask = step === -W ? 1 : step === 1 ? 2 : step === W ? 4 : 8;
  return !!(z.edges[from] & mask) && !(sight && (z.windows[from] & mask));
}

// Traverse the exact grid crossings of the ray. At a corner both ways around
// the vertex have to be clear. A target prop is visible from its exposed side.
export function citySight(state, from, to, windows = true) {
  const z = state.zombie ?? state;
  if (!z.city) return true;
  const dx = to.x - from.x, dy = to.y - from.y;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const x = Math.floor(from.x), y = Math.floor(from.y);
  let tile = y * W + x;
  const gx = Math.floor(to.x), gy = Math.floor(to.y);
  const goal = gy * W + gx;
  if (![x, y, gx, gy].every(v => v >= 0 && v < W)) return false;
  const standing = t => z.city.buildings[z.buildingAt[t] - 1]?.claimable;
  // A ray stays in its source storey. It may leave through an upstairs
  // window to see the street, but never enter another interior from there.
  const source = from.layer ?? 0, target = to.layer ?? 0;
  const upper = source > 1, building = z.buildingAt[tile];
  if (target > 1 && (source !== target || z.buildingAt[goal] !== building)) return false;
  if (upper && (!standing(tile) || target === 1 || target === 0 && standing(goal))) return false;
  const offset = upper ? source * W * W : 0;
  if (from.layer === 1 && to.layer === 1) return true;
  const elevated = from.layer === 1 || to.layer === 1;
  if (elevated && (from.layer !== 1 && standing(tile) || to.layer !== 1 && standing(goal))) return false;
  const roof = elevated ? z.buildingAt[from.layer === 1 ? tile : goal] : 0;
  const pass = (a, b) => {
    if (elevated) return !standing(b) || z.buildingAt[b] === roof;
    if (upper && z.buildingAt[b] !== building && standing(b)) return false;
    return !edgeBlocked(z, offset + a, offset + b, windows) && (!z.props[offset + b] || b === goal);
  };
  let tx = sx ? (x + (sx > 0 ? 1 : 0) - from.x) / dx : Infinity;
  let ty = sy ? (y + (sy > 0 ? 1 : 0) - from.y) / dy : Infinity;
  while (tile !== goal) {
    if (tile % W === gx) tx = Infinity;
    if (Math.floor(tile / W) === gy) ty = Infinity;
    const across = tile + sx, down = tile + sy * W;
    if (Math.abs(tx - ty) < 1e-10) {
      const diagonal = across + sy * W;
      if (!pass(tile, across) || !pass(tile, down) || !pass(across, diagonal) || !pass(down, diagonal)) return false;
      tile = diagonal;
      tx += 1 / Math.abs(dx);
      ty += 1 / Math.abs(dy);
    } else if (tx < ty) {
      if (!pass(tile, across)) return false;
      tile = across;
      tx += 1 / Math.abs(dx);
    } else {
      if (!pass(tile, down)) return false;
      tile = down;
      ty += 1 / Math.abs(dy);
    }
  }
  return true;
}
