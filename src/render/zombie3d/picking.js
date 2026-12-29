import * as THREE from '../../../vendor/three/three.module.js';
import { graph, W, N, surfaceHeight, isThinDeck, isGate, pieceHeight } from '../../sim/zombie/graph.js';
import { CONFIG } from '../../config.js';
import { layerAtHit } from './motion.js';
import { pieceVisible } from './commander-world.js';

const box = new THREE.Box3();
const point = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
const cursor = new THREE.Vector2();

export function tileHit(state, x, y, layer = 0) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= W || y >= W) return null;
  const tile = y * W + x, nav = graph(state);
  const piece = state.zombie.structures.find(p => p.x === x && p.y === y && pieceVisible(state, p));
  const blueprint = state.zombie.blueprints?.find(b => b.tiles.some(p => p.x === x && p.y === y));
  const city = state.zombie.city;
  const buildingId = city ? state.zombie.buildingAt[tile] : 0;
  if (buildingId && nav.roof[tile]) {
    const home = buildingId === state.zombie.hq.candidateId;
    return { kind: home ? 'structure' : 'building', id: home ? 'keep' : buildingId,
      buildingId, x, y, piece, blueprint, layer };
  }
  const id = nav.roof[tile] ? 'keep' : piece?.id;
  return {
    kind: id == null ? 'terrain' : 'structure', id, x, y, piece, blueprint,
    layer: piece || id === 'keep' ? layerAtHit(nav, tile, surfaceHeight(nav, tile + layer * N)) : 0
  };
}

export function unitHit(track) {
  return { kind: track.type, id: track.unit.id, unit: track.source, garrison: track.source !== track.unit };
}

// The ray is tested against one box per figure and occupied tile. The only
// ground intersection needed is the plane at zero, with a cutout for ditches.
export function pick(state, camera, tracks, pointer) {
  cursor.set(pointer.x, pointer.y);
  raycaster.setFromCamera(cursor, camera);
  const ray = raycaster.ray, nav = graph(state), z = state.zombie;
  let nearest = camera.far, hit = null;
  function intersects(x, y, h, bottom, half = .5) {
    box.min.set(x - half, bottom, y - half);
    box.max.set(x + half, h, y + half);
    // A walkable blueprint or sloping stair can enclose the eye in its
    // coarse pick box. Its exit face would mask everything beyond it.
    if (box.containsPoint(ray.origin)) return false;
    if (!ray.intersectBox(box, point)) return false;
    const distance = point.distanceTo(ray.origin);
    if (distance >= nearest || distance < camera.near) return false;
    nearest = distance;
    return true;
  }

  const ground = -ray.origin.y / ray.direction.y;
  if (ground > 0 && ground < nearest) {
    ray.at(ground, point);
    const x = Math.floor(point.x), y = Math.floor(point.z);
    if (x >= 0 && y >= 0 && x < W && y < W && !nav.ditches[y * W + x]) {
      nearest = ground;
      hit = tileHit(state, x, y);
    }
  }
  const k = z.keep;
  for (let y = k.y; y < k.y + k.h; y++) for (let x = k.x; x < k.x + k.w; x++) {
    const h = nav.deckHeight[y * W + x];
    if (intersects(x + .5, y + .5, h, 0)) hit = tileHit(state, x, y, layerAtHit(nav, y * W + x, point.y));
  }
  for (const p of z.structures) {
    if (!pieceVisible(state, p)) continue;
    const tile = p.y * W + p.x;
    const ruined = p.destroyed || p.rubble || p.hp <= 0;
    let h = nav.deckHeight[tile] || pieceHeight(p);
    if (ruined || !h) h = p.type === 'halfwall' && !ruined ? CONFIG.zombie.halfWallHeight : .22;
    let bottom = 0;
    if (p.type === 'ditch' && !ruined) {
      h = surfaceHeight(nav, tile);
      bottom = h - .08;
    } else if (!ruined && p.type === 'drawbridge' && p.raised) {
      // Raised leaves stand against the two anchors, leaving the span open.
      const [a, b] = p.anchors;
      if (![a, b].some(anchor => Math.abs(p.x - anchor.x) + Math.abs(p.y - anchor.y) === 1)) continue;
      bottom = h - .15;
      h += (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) - 1) / 2;
    } else if (!ruined && (isThinDeck(p) || (isGate(p) && p.open))) {
      bottom = h - (isGate(p) ? .48 : .15);
    }
    if (intersects(p.x + .5, p.y + .5, h, bottom)) hit = tileHit(state, p.x, p.y, layerAtHit(nav, tile, point.y));
  }
  for (const bp of z.blueprints ?? []) {
    for (const p of bp.pieces ?? []) {
      if (intersects(p.x + .5, p.y + .5, pieceHeight(p) || .18, 0)) hit = tileHit(state, p.x, p.y);
    }
  }
  for (const track of tracks.values()) {
    const { position: p, scale } = track;
    if (intersects(p.x, p.z, p.y + .94 * scale, p.y, .21 * scale)) hit = unitHit(track);
  }
  return hit;
}
