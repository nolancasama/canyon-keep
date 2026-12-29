import { CONFIG } from '../../config.js';
import {
  graph, doorNodes, centerOf, nodeOf, surfaceHeight, isGate, isStairPiece,
  isWalkwayStair, stairEntry, trenchIsTransition, W, N
} from './graph.js';
import { damageZombie } from './combat.js';
import { clearRubbleTile, siteAt } from './terrain.js';
import { clearPayout } from './urban.js';
import { claimHQ, secureEntrance, contactSurvivor, radioReveal, deposit, inspectCandidate, survivorNeed, survivorReady } from './survival.js';

const settings = CONFIG.zombie.commander;
const rules = () => CONFIG.zombie.survival.player;
const relocationSeconds = .3;

// Both perspectives use the same completed geometry and physical graph.
export function roofPose(state, door) {
  const hatch = centerOf(door.roof), outside = centerOf(door.ground);
  const dx = outside.x - hatch.x, dy = outside.y - hatch.y;
  return {
    node: door.roof, x: hatch.x - dx * .1, y: hatch.y - dy * .1,
    h: surfaceHeight(state, door.roof), yaw: Math.atan2(dx, -dy), pitch: -.3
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

// A vanished node has lost its incident edges. Seed the search with its
// former neighbours, then follow only live commander edges. Prefer the
// original layer, with the ground directly below a lost deck as a fallback.
function relocationNode(nav, node, previous, fallback) {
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
  return fallback;
}

function relocate(nav, pose, previous, fallback) {
  const node = relocationNode(nav, pose.node, previous, fallback);
  const { x, y } = centerOf(node);
  const to = { node, x, y, h: heightAt(nav, { node, x, y }), yaw: pose.yaw, pitch: pose.pitch };
  // Clear a newly completed solid before moving sideways out of its footprint.
  const from = { ...pose, h: Math.max(pose.h, nav.deckHeight[pose.node % N]) };
  delete from.transition;
  return { ...from, node, transition: { kind: 'relocate', from, to, elapsed: 0 } };
}

function advanceTransition(nav, pose, elapsed, transitionSeconds) {
  const transition = { ...pose.transition, elapsed: pose.transition.elapsed + elapsed };
  const { kind, from, to } = transition;
  const duration = kind === 'relocate' ? relocationSeconds : transitionSeconds;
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
  const entrance = kind === 'return' ? from : centerOf(from.node);
  const approach = Math.min(1, progress * 4);
  const sink = Math.max(0, progress * 4 - 1);
  return {
    ...from, transition, x: from.x + (entrance.x - from.x) * approach,
    y: from.y + (entrance.y - from.y) * approach,
    h: from.h + (kind === 'ascend' ? 1 : -1) * settings.eyeHeight * sink
  };
}

export function walkPose(state, pose, forward, right, speed, elapsed, previous = graph(state), transitionSeconds = settings.transitionSeconds) {
  // A pose without a node is a free review camera (visual evidence specs
  // write the pose directly); it is left exactly where it was put.
  if (!Number.isInteger(pose.node)) return pose;
  const nav = graph(state);
  if (!commanderStandable(nav, pose.node)) pose = relocate(nav, pose, previous, doorNodes(state).roof);
  if (pose.transition) {
    const next = advanceTransition(nav, pose, elapsed, transitionSeconds);
    return commanderStandable(nav, next.node) ? next : relocate(nav, next, previous, doorNodes(state).roof);
  }
  const distance = speed * elapsed / (Math.hypot(forward, right) || 1);
  const sin = Math.sin(pose.yaw), cos = Math.cos(pose.yaw);
  return clampCommander(state, pose, {
    x: pose.x + distance * (forward * sin + right * cos),
    y: pose.y + distance * (right * sin - forward * cos)
  });
}

export function createPlayer(state) {
  const { hp, stamina } = rules();
  state.zombie.player = {
    ...roofPose(state, doorNodes(state)), layer: 1, weapon: 'crowbar',
    hp, maxHp: hp, stamina, maxStamina: stamina, alive: true, sprinting: false,
    swing: null, hurt: null, transition: null, carry: { salvage: 0, food: 0 }, work: null
  };
  state.zombie.playerInput = {};
}

const active = state => state.phase === 'live' && state.zombie.player?.alive;
const axis = value => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;

// Commands are sampled at tick boundaries. Clearing input also releases E.
export function setPlayerInput(state, input = {}) {
  if (!active(state)) return false;
  const z = state.zombie;
  if (!Object.keys(input).length) {
    z.playerInput = { release: true };
    return true;
  }
  Object.assign(z.playerInput, {
    forward: axis(input.forward), strafe: axis(input.strafe), sprint: !!input.sprint
  });
  if (Number.isFinite(input.yaw)) z.playerInput.yaw = input.yaw;
  if (Number.isFinite(input.pitch)) z.playerInput.pitch = input.pitch;
  return true;
}

export function swingPlayer(state) {
  if (!active(state) || state.zombie.player.swing || state.zombie.player.transition) return false;
  state.zombie.playerInput.swing = true;
  return true;
}

export function usePlayer(state, action = true) {
  if (!active(state) || state.zombie.player.transition) return false;
  const input = state.zombie.playerInput;
  input.release = action === false;
  input.action = action || null;
  return true;
}

export function damagePlayer(state, damage, attacker) {
  const p = state.zombie.player;
  if (!p?.alive || damage <= 0) return;
  p.hp = Math.max(0, p.hp - damage);
  p.hurt = { time: state.time, x: attacker.x, y: attacker.y };
  p.work = null;
  if (!p.hp) {
    p.alive = false;
    p.swing = null;
    p.sprinting = false;
    state.zombie.playerInput = {};
  }
}

function spendStamina(state, amount) {
  const p = state.zombie.player;
  p.stamina = Math.max(0, p.stamina - amount);
  p.spentAt = state.time;
}

const distance = (p, target) => Math.hypot(target.x - p.x, target.y - p.y);
function faces(p, target, cosine) {
  const dx = target.x - p.x, dy = target.y - p.y;
  return dx * Math.sin(p.yaw) - dy * Math.cos(p.yaw) >= Math.hypot(dx, dy) * cosine;
}

function strike(state, swing) {
  const { player: p, zombies } = state.zombie;
  const m = rules().melee, cosine = Math.cos(m.arc * Math.PI / 180);
  const targets = zombies.filter(a => a.hp > 0 && !a.neutralised && a.layer === p.layer &&
    distance(p, a) <= m.range && faces(p, a, cosine));
  targets.sort((a, b) => distance(p, a) - distance(p, b) || a.id - b.id);
  for (const a of targets.slice(0, m.targets)) {
    a.hitAt = state.time;
    if (damageZombie(state, a, swing.damage)) continue;
    a.stagger = m.stagger;
    a._moveTo = null;
    a.climb = null;
    const length = distance(p, a);
    const dx = length ? (a.x - p.x) / length : Math.sin(p.yaw);
    const dy = length ? (a.y - p.y) / length : -Math.cos(p.yaw);
    const pose = clampCommander(state, { ...a, node: nodeOf(a) }, {
      x: a.x + dx * m.knockback, y: a.y + dy * m.knockback
    });
    if ((pose.node >= N) === (p.layer === 1)) {
      a.x = pose.x;
      a.y = pose.y;
      a.node = pose.node;
    }
  }
}

function tickSwing(state, dt, requested) {
  const p = state.zombie.player, m = rules().melee;
  if (requested && !p.swing && !p.transition) {
    p.swing = { elapsed: 0, damage: p.stamina < m.cost ? m.damage / 2 : m.damage, hit: false };
    p.work = null;
    spendStamina(state, m.cost);
  }
  if (!p.swing) return;
  p.swing.elapsed += dt;
  if (!p.swing.hit && p.swing.elapsed + 1e-9 >= m.windup) {
    p.swing.hit = true;
    strike(state, p.swing);
  }
  if (p.swing.elapsed + 1e-9 >= m.cooldown) p.swing = null;
}

const room = p => rules().carry - p.carry.salvage - p.carry.food;
const tileCentre = tile => ({ x: tile.x + .5, y: tile.y + .5 });
const nearby = (p, target) => distance(p, target) <= rules().reach && faces(p, target, .3);

function access(state, candidate, action) {
  const z = state.zombie, p = z.player;
  const door = { ground: candidate.door.node, roof: candidate.hatch.node };
  const outside = centerOf(door.ground), hatch = centerOf(door.roof);
  const nav = graph(state);
  if (p.layer === 1) {
    if (distance(p, hatch) <= settings.hatchRadius && commanderStandable(nav, door.ground))
      return { type: 'descend', id: candidate.id };
    return null;
  }
  if (distance(p, outside) > settings.doorRadius) return null;
  const facing = Math.cos(p.yaw - roofPose(state, door).yaw) < -.3;
  const home = z.hq.candidateId === candidate.id;
  if (home && action === 'radio') return { type: 'radio', id: candidate.id };
  if (!facing) return null;
  if (home && room(p) < rules().carry && (!action || action === 'deliver'))
    return { type: 'deliver', id: candidate.id };
  if (!home && !z.hq.established && (!action || action === 'claim'))
    return { type: 'claim', id: candidate.id };
  if (!action || action === 'ascend') return { type: 'ascend', id: candidate.id };
  return null;
}

// The prompt and the action use the same target. Explicit actions disambiguate
// shared door controls, such as the radio and the stairs.
export function playerInteraction(state, action) {
  const z = state.zombie, p = z.player;
  if (!active(state) || p.transition) return null;
  const choices = [];
  const offer = (type, id, target, duration = 0, progress = 0, details = {}) => {
    if (action && action !== type) return;
    const current = p.work?.type === type && p.work.id === id;
    choices.push({ type, id, x: target.x, y: target.y, duration, ...details,
      progress: current ? p.work.elapsed : progress });
  };
  for (const group of z.survivors) {
    if (p.layer !== group.layer || !['spotted', 'contacted'].includes(group.state) ||
        distance(p, group) > CONFIG.zombie.survival.contactRange) continue;
    const type = group.state === 'spotted' ? 'contact' : survivorReady(state, group) ? 'follow' : 'give';
    if (type !== 'give' || group.need.amount)
      offer(type, group.id, group, 0, 0, { need: survivorNeed(state, group) });
  }
  if (!p.layer) {
    for (const cache of z.caches) {
      const point = tileCentre(cache);
      if (cache.amount > 0 && room(p) > 0 && nearby(p, point))
        offer('search', cache.id, point, rules().searchSeconds, 0, { resource: cache.resource, amount: cache.amount });
    }
    for (const entry of z.hq.entrances) {
      const point = tileCentre(entry);
      // Securing commits salvage to this HQ, and its first entrance is the
      // door: it is never E's default, only an explicit 'secure' (G) or the
      // hold already in progress.
      const chosen = action === 'secure' || p.work?.type === 'secure';
      if (chosen && !entry.secured && nearby(p, point) && state.salvage >= CONFIG.zombie.survival.secureCost)
        offer('secure', entry.index, point, CONFIG.zombie.survival.secureSeconds, entry.progress,
          { cost: CONFIG.zombie.survival.secureCost });
    }
  }
  for (const candidate of z.candidates) {
    const entry = access(state, candidate, action);
    if (entry) offer(entry.type, entry.id, tileCentre(p.layer ? candidate.hatch : candidate.door));
    if (action === 'inspect' || !p.layer && !candidate.inspected) {
      const point = { x: candidate.x + candidate.w / 2, y: candidate.y + candidate.h / 2 };
      const reach = action === 'inspect' ? CONFIG.zombie.survival.inspectionRadius : rules().reach;
      if (distance(p, point) <= reach && faces(p, point, .3)) offer('inspect', candidate.id, point);
    }
  }
  if (!p.layer) {
    const nav = graph(state), radius = Math.ceil(rules().reach);
    for (let y = Math.max(0, Math.floor(p.y) - radius); y <= Math.min(W - 1, Math.floor(p.y) + radius); y++) {
      for (let x = Math.max(0, Math.floor(p.x) - radius); x <= Math.min(W - 1, Math.floor(p.x) + radius); x++) {
        const tile = y * W + x, point = centerOf(tile);
        if (!nearby(p, point)) continue;
        if (z.rubble[tile] && !siteAt(state, x, y)) offer('clear', tile, point, rules().clearSeconds);
        const piece = nav.walls[tile] ?? nav.decks[tile] ?? nav.halfwalls[tile] ?? nav.ditches[tile];
        if (piece?.hp < piece?.maxHp) offer('repair', tile, point);
        if (nav.roof[tile] && z.keep.hp < z.keep.maxHp) offer('repair', null, point);
      }
    }
  }
  for (const bp of z.blueprints) {
    if (bp.progress >= 1 || bp.waitingFor?.length) continue;
    const tile = bp.tiles.find(t => nearby(p, tileCentre(t)));
    if (tile) offer('build', bp.id, tileCentre(tile), bp.seconds, bp.progress * bp.seconds);
  }
  // Several targets can share a tile (an HQ door is also its first entrance):
  // the most urgent use of E wins, and climbing in is the fallback.
  choices.sort((a, b) => (PRIORITY[a.type] ?? 5) - (PRIORITY[b.type] ?? 5));
  return choices.find(t => p.work?.type === t.type && p.work.id === t.id) ?? choices[0] ?? null;
}
const PRIORITY = { contact: 0, give: 0, follow: 0, deliver: 1, search: 2, secure: 3, claim: 4,
  build: 5, repair: 5, clear: 5, inspect: 6, radio: 7, ascend: 8, descend: 8 };

function useDoor(state, target) {
  const z = state.zombie, p = z.player;
  const candidate = z.candidates.find(c => c.id === target.id);
  const door = { ground: candidate.door.node, roof: candidate.hatch.node };
  const roof = roofPose(state, door);
  const to = target.type === 'ascend' ? roof : {
    ...centerOf(door.ground), node: door.ground, h: surfaceHeight(state, door.ground), yaw: roof.yaw, pitch: 0
  };
  const { x, y, node, h, yaw, pitch } = p;
  p.transition = { kind: target.type, from: { x, y, node, h, yaw, pitch }, to, elapsed: 0 };
}

function startInteraction(state, target) {
  const p = state.zombie.player;
  p.work = null;
  switch (target.type) {
    case 'ascend': case 'descend': useDoor(state, target); break;
    case 'deliver': deposit(state, p.carry); break;
    case 'claim': claimHQ(state, target.id); break;
    case 'inspect': inspectCandidate(state, target.id); break;
    case 'radio': radioReveal(state); break;
    case 'contact': case 'give': case 'follow': contactSurvivor(state, target.id); break;
    default: p.work = { type: target.type, id: target.id, elapsed: target.progress };
  }
}

function tickWork(state, dt, repair) {
  const z = state.zombie, p = z.player, work = p.work;
  const target = playerInteraction(state, work.type);
  if (!target || target.id !== work.id) {
    p.work = null;
    return;
  }
  work.elapsed += dt;
  if (work.type === 'secure') {
    secureEntrance(state, work.id, dt);
    const entry = z.hq.entrances.find(e => e.index === work.id);
    if (!entry || entry.secured) p.work = null;
    else work.elapsed = entry.progress;
    return;
  }
  // The shared builder count applies labour in stepWork.
  if (work.type === 'build') return;
  if (work.type === 'repair') {
    const x = work.id === null ? null : work.id % W;
    const y = work.id === null ? null : Math.floor(work.id / W);
    repair(state, x, y, dt);
    return;
  }
  if (work.elapsed + 1e-9 < target.duration) return;
  if (work.type === 'search') {
    const cache = z.caches.find(c => c.id === work.id);
    const amount = Math.min(cache.amount, room(p));
    cache.amount -= amount;
    p.carry[cache.resource] += amount;
    z.suppliesFound = true;
  } else {
    const tile = work.id, payout = clearPayout(state, tile);
    if (clearRubbleTile(state, tile % W, Math.floor(tile / W))) {
      p.carry.salvage += Math.min(payout, room(p));
      if (payout > 0) z.suppliesFound = true;
      delete z.clearance[tile];
      if (z.workTotals) z.workTotals.rubbleCleared++;
    }
  }
  p.work = null;
}

export function stepPlayer(state, dt, repair) {
  if (!active(state) || state.speed === 0 || state.zombie.pause?.size) return;
  const z = state.zombie, p = z.player, input = z.playerInput, r = rules();
  const moving = !!(input.forward || input.strafe);
  if (!p.transition) {
    p.yaw = input.yaw ?? p.yaw;
    p.pitch = input.pitch ?? p.pitch;
  }
  delete input.yaw;
  delete input.pitch;
  if (moving || input.release) p.work = null;
  if (input.action && !input.swing && !moving) {
    const target = playerInteraction(state, input.action === true ? undefined : input.action);
    if (target) startInteraction(state, target);
  }
  tickSwing(state, dt, input.swing);
  delete input.swing;
  delete input.action;
  delete input.release;
  p.sprinting = !p.transition && moving && input.sprint && p.stamina > 0;
  if (p.sprinting) spendStamina(state, dt * r.sprintDrain);
  if (state.time - (p.spentAt ?? -Infinity) >= r.staminaDelay)
    p.stamina = Math.min(p.maxStamina, p.stamina + r.staminaRegen * dt);
  if (state.time - (p.hurt?.time ?? -Infinity) >= r.hpDelay)
    p.hp = Math.min(p.maxHp, p.hp + r.hpRegen * dt);
  const speed = r.walkSpeed * (p.sprinting ? r.sprintFactor : 1);
  const { x, y, node, h, yaw, pitch, transition } = walkPose(state, p,
    input.forward ?? 0, input.strafe ?? 0, speed, dt, graph(state), r.transitionSeconds);
  Object.assign(p, { x, y, node, h, yaw, pitch, layer: node >= N ? 1 : 0, transition: transition ?? null });
  if (p.work) tickWork(state, dt, repair);
}
