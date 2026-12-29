import { CONFIG } from '../../config.js';
import { graph, keepRoofNodes, doorNodes, centerOf, surfaceHeight, N } from '../../sim/zombie/graph.js';
import { commanderStandable, roofPose, walkPose } from '../../sim/zombie/player.js';

export { commanderStandable, clampCommander } from '../../sim/zombie/player.js';

const settings = CONFIG.zombie.commander;

export function toWorld(x, y, h) {
  return { x, y: h, z: y };
}

export function roofArea(state) {
  const nav = graph(state);
  const tiles = new Set(keepRoofNodes(state).map(node => node - N));
  const height = nav.deckHeight[tiles.values().next().value];
  return { tiles, height };
}

export function commanderSpawn(state) {
  return roofPose(state, doorNodes(state));
}

export function commanderPrompt(state, pose) {
  if (!pose || pose.transition) return '';
  const nav = graph(state), door = doorNodes(state);
  const hatch = centerOf(door.roof), outside = centerOf(door.ground);
  const outward = Math.atan2(outside.x - hatch.x, hatch.y - outside.y);
  if (nav.roof[pose.node - N] && commanderStandable(nav, door.ground) &&
      Math.hypot(pose.x - hatch.x, pose.y - hatch.y) <= settings.hatchRadius) return 'E — Descend';
  if (pose.node < N && Math.hypot(pose.x - outside.x, pose.y - outside.y) <= settings.doorRadius &&
      Math.cos(pose.yaw - outward) < -.3) return 'E — Ascend';
  return '';
}

export function useCommanderAccess(state, pose, returnHome = false) {
  if (pose.transition) return pose;
  const nav = graph(state), door = doorNodes(state);
  const outside = centerOf(door.ground);
  const onRoof = nav.roof[pose.node - N];
  if (returnHome && onRoof) return commanderSpawn(state);
  if (!returnHome && !commanderPrompt(state, pose)) return pose;
  const to = onRoof
    ? { node: door.ground, x: outside.x, y: outside.y, h: surfaceHeight(nav, door.ground), yaw: commanderSpawn(state).yaw, pitch: 0 }
    : commanderSpawn(state);
  const kind = returnHome ? 'return' : onRoof ? 'descend' : 'ascend';
  return { ...pose, transition: { kind, from: pose, to, elapsed: 0 } };
}

export function commanderFade(pose) {
  const t = pose?.transition;
  if (!t || t.kind === 'relocate') return 0;
  return 1 - Math.abs(2 * t.elapsed / settings.transitionSeconds - 1);
}

export function walkCommander(state, pose, keys, elapsed, previous = graph(state)) {
  const forward = Number(keys.has('w')) - Number(keys.has('s'));
  const right = Number(keys.has('d')) - Number(keys.has('a'));
  const speed = settings.walkSpeed * (keys.has('shift') ? settings.sprintFactor : 1);
  return walkPose(state, pose, forward, right, speed, elapsed, previous);
}
