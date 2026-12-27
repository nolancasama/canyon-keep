import { CONFIG } from '../../config.js';
import { graph, keepRoofNodes, doorNodes, W, N } from '../../sim/zombie/graph.js';

export function toWorld(x, y, h) {
  return { x, y: h, z: y };
}

export function roofArea(state) {
  const nav = graph(state);
  const tiles = new Set(keepRoofNodes(state).map(node => node - N));
  const height = nav.deckHeight[tiles.values().next().value];
  return { tiles, height };
}

// The keep footprint is a solid rectangle. Clamp to its outer faces, leaving
// the seams between adjacent roof tiles free for walking.
export function clampCommander(state, from, to) {
  const { tiles, height } = roofArea(state);
  const inset = CONFIG.zombie.commander.parapetInset;
  let left = W, right = 0, top = W, bottom = 0;
  for (const tile of tiles) {
    const x = tile % W, y = Math.floor(tile / W);
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
  }
  return {
    ...from,
    x: Math.max(left + inset, Math.min(right - inset, to.x)),
    y: Math.max(top + inset, Math.min(bottom - inset, to.y)),
    h: height
  };
}

// h is the deck underfoot. Yaw grows clockwise from north, pitch up is
// positive. The commander starts at the parapet above the keep door, looking
// out and slightly down over the settlement (a chest-high parapet hides the
// near ground from the middle of the roof), beside the door's defender.
export function commanderSpawn(state) {
  const { tiles, height } = roofArea(state);
  let x = 0, y = 0;
  for (const tile of tiles) {
    x += tile % W + .5;
    y += Math.floor(tile / W) + .5;
  }
  x /= tiles.size; y /= tiles.size;
  const { ground, roof } = doorNodes();
  const dx = ground % W - roof % W;
  const dy = Math.floor(ground / W) - Math.floor((roof - N) / W);
  const length = Math.hypot(dx, dy) || 1;
  const reach = Math.sqrt(tiles.size) / 2 - CONFIG.zombie.commander.parapetInset - .6;
  // Keep-garrison firing positions sit at parapet tile centres, the first one
  // over the door (garrison.js), so stand half a tile along the face: the
  // seam between two tiles is a crenel and never a firing position.
  const fx = dx / length, fy = dy / length;
  const at = clampCommander(state, { x, y, h: height }, { x: x + fx * reach + fy * .5, y: y + fy * reach - fx * .5 });
  return { x: at.x, y: at.y, h: height, yaw: Math.atan2(dx, -dy), pitch: -.3 };
}
