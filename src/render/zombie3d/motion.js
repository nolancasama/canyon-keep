import { surfaceHeight, canStand, N } from '../../sim/zombie/graph.js';

// Retain one pair of samples per visible id. A paused game, a new arrival,
// or a discontinuity in the route has no intervening walk to draw.
export function sampleFeet(track, nav, unit, tick, fraction) {
  const { x, y } = unit;
  const h = surfaceHeight(nav, unit);
  const changed = track.x !== x || track.y !== y || track.h !== h;
  if (track.tick !== tick || changed) {
    const steps = tick - track.tick;
    const dx = x - track.x, dy = y - track.y, dh = h - track.h;
    const smooth = steps > 0 && dx * dx + dy * dy + dh * dh <= 4;
    track.dx = smooth ? dx / steps : 0;
    track.dy = smooth ? dy / steps : 0;
    track.dh = smooth ? dh / steps : 0;
    track.tick = tick;
    track.x = x;
    track.y = y;
    track.h = h;
  }
  const back = 1 - fraction;
  track.position.x = x - track.dx * back;
  track.position.y = h - track.dh * back;
  track.position.z = y - track.dy * back;
  return track.position;
}

export function layerAtHit(nav, tile, height) {
  return canStand(nav, N + tile) && height >= nav.deckHeight[tile] - .01 ? 1 : 0;
}
