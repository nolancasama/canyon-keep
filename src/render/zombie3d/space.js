import { CONFIG } from '../../config.js';
import {
  graph, keepRoofNodes, doorNodes, centerOf, surfaceHeight, isGate, isStairPiece,
  isWalkwayStair, stairEntry, trenchIsTransition, W, N
} from '../../sim/zombie/graph.js';

const settings = CONFIG.zombie.commander;
const door = doorNodes();
const hatch = centerOf(door.roof);
const outside = centerOf(door.ground);
const dx = outside.x - hatch.x, dy = outside.y - hatch.y;
const outward = Math.atan2(dx, -dy);
const relocationSeconds = .3;

export function toWorld(x, y, h) {
  return { x, y: h, z: y };
}

export function roofArea(state) {
  const nav = graph(state);
  const tiles = new Set(keepRoofNodes(state).map(node => node - N));
  const height = nav.deckHeight[tiles.values().next().value];
  return { tiles, height };
}

// Start centred above the door, looking slightly down over the parapet.
// Yaw grows clockwise from north, pitch up is positive.
export function commanderSpawn(state) {
  return {
    node: door.roof, x: hatch.x - dx * .1, y: hatch.y - dy * .1,
    h: surfaceHeight(state, door.roof), yaw: outward, pitch: -.3
  };
}

export function commanderStandable(nav, node) {
  if (node >= N) {
    const tile = node - N;
    return !!(nav.roof[tile] || nav.decks[tile] && !nav.unstable[tile]);
  }
  const piece = nav.decks[node];
  return !!nav.walk[node] && !(isGate(piece) && piece.motion?.to === 'closed');
}

// Use the physical graph. Its ground edges include ditch steps, and its
// stair edges already resolve the entrance direction and lower surface.
function commanderEdge(nav, from, edge) {
  const to = edge.node;
  if (!commanderStandable(nav, to)) return false;
  if (from < N && to < N) return !edge.climb || trenchIsTransition(edge);
  if (edge.transition === 'stair') {
    return isStairPiece(nav.decks[from - N]) || isStairPiece(nav.decks[to - N]);
  }
  return from >= N && to >= N && (!edge.climb || edge.transition === 'keep-join');
}

function neighbour(nav, node, offset) {
  const tile = node % N + offset;
  return nav.adj[node].find(edge => edge.node % N === tile && commanderEdge(nav, node, edge))?.node;
}

function heightAt(nav, pose) {
  const { node, x, y } = pose;
  const height = surfaceHeight(nav, node);
  const stair = nav.decks[node - N];
  if (!isStairPiece(stair)) return height;
  const entry = stairEntry(nav, node - N, stair.dir, height, isWalkwayStair(stair));
  if (entry === null || !commanderStandable(nav, entry)) return height;
  const top = centerOf(node), foot = centerOf(entry);
  const rise = .5 + (x - top.x) * (top.x - foot.x) + (y - top.y) * (top.y - foot.y);
  const low = surfaceHeight(nav, entry);
  return low + (height - low) * rise;
}

function moveAxis(nav, pose, axis, stride, position) {
  const centre = centerOf(pose.node)[axis];
  const side = Math.sign(position - centre);
  const next = neighbour(nav, pose.node, side * stride);
  if (next === undefined) {
    const inset = nav.roof[pose.node - N] ? settings.parapetInset : settings.bodyRadius;
    const limit = centre + side * (.5 - inset);
    pose[axis] = side > 0 ? Math.min(position, limit) : Math.max(position, limit);
  } else {
    pose[axis] = position;
    if (position >= centre + .5 || position < centre - .5) pose.node = next;
  }
}

// Short steps prevent tunnelling on a slow frame. Recheck the perpendicular
// face after crossing a seam, since the new tile can have a different wall.
export function clampCommander(state, from, to) {
  const nav = graph(state);
  const pose = { ...from };
  const x = to.x - from.x, y = to.y - from.y;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x), Math.abs(y)) / settings.bodyRadius));
  let targetX = from.x, targetY = from.y;
  for (let i = 0; i < steps; i++) {
    // Use absolute targets on an unobstructed axis to avoid accumulating
    // rounding error. After a collision, apply only the next step's delta.
    const nextX = i + 1 === steps ? to.x : from.x + x * (i + 1) / steps;
    const nextY = i + 1 === steps ? to.y : from.y + y * (i + 1) / steps;
    const before = pose.node;
    moveAxis(nav, pose, 'x', 1, nextX + (pose.x - targetX));
    if (before !== pose.node) moveAxis(nav, pose, 'y', W, pose.y);
    moveAxis(nav, pose, 'y', W, nextY + (pose.y - targetY));
    if (before !== pose.node) moveAxis(nav, pose, 'x', 1, pose.x);
    targetX = nextX;
    targetY = nextY;
  }
  pose.h = heightAt(nav, pose);
  return pose;
}

export function commanderPrompt(state, pose) {
  if (!pose || pose.transition) return '';
  const nav = graph(state);
  if (nav.roof[pose.node - N] && commanderStandable(nav, door.ground) &&
      Math.hypot(pose.x - hatch.x, pose.y - hatch.y) <= settings.hatchRadius) return 'E — Descend';
  if (pose.node < N && Math.hypot(pose.x - outside.x, pose.y - outside.y) <= settings.doorRadius &&
      Math.cos(pose.yaw - outward) < -.3) return 'E — Ascend';
  return '';
}

export function useCommanderAccess(state, pose, returnHome = false) {
  if (pose.transition) return pose;
  const nav = graph(state);
  const onRoof = nav.roof[pose.node - N];
  if (returnHome && onRoof) return commanderSpawn(state);
  if (!returnHome && !commanderPrompt(state, pose)) return pose;
  const to = onRoof
    ? { node: door.ground, x: outside.x, y: outside.y, h: surfaceHeight(nav, door.ground), yaw: outward, pitch: 0 }
    : commanderSpawn(state);
  const kind = returnHome ? 'return' : onRoof ? 'descend' : 'ascend';
  return { ...pose, transition: { kind, from: pose, to, elapsed: 0 } };
}

export function commanderFade(pose) {
  const t = pose?.transition;
  if (!t || t.kind === 'relocate') return 0;
  return 1 - Math.abs(2 * t.elapsed / settings.transitionSeconds - 1);
}

// A vanished node has lost its incident edges. Seed the search with its
// former neighbours, then follow only live commander edges. Prefer the
// original layer, with the ground directly below a lost deck as a fallback.
function relocationNode(nav, node, previous) {
  const tile = node % N;
  const queue = [node], seen = new Set(queue);
  let ground = node >= N && commanderStandable(nav, tile) ? tile : null;
  // A headless caller may only have the new graph. A removed tile then
  // has no outgoing edges, so check its immediate faces for an exit.
  if (!previous.adj[node].length) {
    for (const offset of [1, W, -1, -W]) {
      const next = node + offset;
      if (Math.abs(centerOf(next).x - centerOf(node).x) > 1) continue;
      if (commanderStandable(nav, next)) queue.push(next);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (commanderStandable(nav, current)) {
      if ((current >= N) === (node >= N)) return current;
      ground ??= current;
    }
    const source = i === 0 ? previous : nav;
    for (const edge of source.adj[current]) {
      if (seen.has(edge.node) || !commanderEdge(source, current, edge) || !commanderStandable(nav, edge.node)) continue;
      seen.add(edge.node);
      queue.push(edge.node);
    }
  }
  if (ground !== null) return ground;
  // Isolated decks can collapse into impassable rubble.
  for (const offset of [1, W, -1, -W]) {
    const next = tile + offset;
    if (Math.abs(centerOf(next).x - centerOf(tile).x) <= 1 && commanderStandable(nav, next)) return next;
  }
  return door.roof;
}

function relocate(nav, pose, previous) {
  const node = relocationNode(nav, pose.node, previous);
  const { x, y } = centerOf(node);
  const to = { node, x, y, h: heightAt(nav, { node, x, y }), yaw: pose.yaw, pitch: pose.pitch };
  // Clear a newly completed solid before moving sideways out of its footprint.
  const from = { ...pose, h: Math.max(pose.h, nav.deckHeight[pose.node % N]) };
  delete from.transition;
  return { ...from, node, transition: { kind: 'relocate', from, to, elapsed: 0 } };
}

function advanceTransition(nav, pose, elapsed) {
  const transition = { ...pose.transition, elapsed: pose.transition.elapsed + elapsed };
  const { kind, from, to } = transition;
  const duration = kind === 'relocate' ? relocationSeconds : settings.transitionSeconds;
  const progress = transition.elapsed / duration;
  if (progress >= 1) return to;
  if (kind === 'relocate') {
    const x = from.x + (to.x - from.x) * progress;
    const y = from.y + (to.y - from.y) * progress;
    const tile = Math.floor(y) * W + Math.floor(x);
    const h = Math.max(nav.deckHeight[tile], from.h + (to.h - from.h) * progress);
    return { ...to, transition, x, y, h };
  }
  if (progress >= .5) return { ...to, transition };
  const entrance = kind === 'descend' ? hatch : kind === 'ascend' ? outside : from;
  const approach = Math.min(1, progress * 4);
  const sink = Math.max(0, progress * 4 - 1);
  return {
    ...from, transition, x: from.x + (entrance.x - from.x) * approach,
    y: from.y + (entrance.y - from.y) * approach,
    h: from.h + (kind === 'ascend' ? 1 : -1) * settings.eyeHeight * sink
  };
}

export function walkCommander(state, pose, keys, elapsed, previous = graph(state)) {
  // A pose without a node is a free review camera (visual evidence specs
  // write the pose directly); it is left exactly where it was put.
  if (!Number.isInteger(pose.node)) return pose;
  const nav = graph(state);
  if (!commanderStandable(nav, pose.node)) pose = relocate(nav, pose, previous);
  if (pose.transition) {
    const next = advanceTransition(nav, pose, elapsed);
    return commanderStandable(nav, next.node) ? next : relocate(nav, next, previous);
  }
  const forward = Number(keys.has('w')) - Number(keys.has('s'));
  const right = Number(keys.has('d')) - Number(keys.has('a'));
  const speed = settings.walkSpeed * (keys.has('shift') ? settings.sprintFactor : 1);
  const distance = speed * elapsed / (Math.hypot(forward, right) || 1);
  const sin = Math.sin(pose.yaw), cos = Math.cos(pose.yaw);
  return clampCommander(state, pose, {
    x: pose.x + distance * (forward * sin + right * cos),
    y: pose.y + distance * (right * sin - forward * cos)
  });
}
