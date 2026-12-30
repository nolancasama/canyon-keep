import { CONFIG } from '../../config.js';
import { W, N, nodeAt, levelOf } from './graph.js';
import { createRng, random } from '../rng.js';

const rules = () => CONFIG.zombie.survival.city;
export const sides = ['n', 'e', 's', 'w'];
const offsets = [-W, 1, W, -1];
export const pick = (rng, list) => list[Math.floor(random(rng) * list.length)];
export const integer = (rng, min, max) => min + Math.floor(random(rng) * (max - min + 1));
export const point = node => ({ x: node % W, y: Math.floor((node % N) / W), layer: levelOf(node) });
export function tiles({ x, y, w, h, layer = 0 }) {
  const result = [];
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) result.push(nodeAt(row * W + col, layer));
  }
  return result;
}

// Both faces of an edge always carry the same bit, including the street side.
export function markEdge(mask, node, side) {
  const index = sides.indexOf(side);
  mask[node] |= 1 << index;
  if (side === 'n' && node % N < W || side === 's' && node % N >= N - W ||
      side === 'w' && node % W === 0 || side === 'e' && node % W === W - 1) return;
  mask[node + offsets[index]] |= 1 << ((index + 2) % 4);
}

function doorway(node, side, kind, state = 'open') {
  const reason = { jammed: 'Jammed — force with crowbar', blocked: 'Collapsed ceiling' }[state] ?? null;
  return { ...point(node), node, side, kind, state, reason, outside: node + offsets[sides.indexOf(side)] };
}

// The turn is at the far end. A blocked first tread leaves the landing and
// its door free, including for a traveller arriving from the floor below.
function stairCores(b) {
  if (b.floors === 1 && b.archetype !== 'parking') return [];
  const compact = b.archetype === 'shop' || b.archetype === 'parking';
  function core(south) {
    const up = (b.y + (south ? b.h - 2 : 1)) * W + b.x, down = up + 1;
    const delta = south ? W : -W, midLanding = [up + delta, down + delta];
    return { up, down, tiles: [up, ...midLanding, down], midLanding, direction: south ? 's' : 'n',
      doorSide: compact ? b.facing : 'e', roofDoor: down };
  }
  return b.archetype === 'school' && b.h >= 11 ? [core(false), core(true)] : [core(compact && b.facing === 'n')];
}

function splitRooms(b, layer, rng) {
  const { x, y, w, h, archetype, facing } = b;
  const rooms = [];
  function add(kind, dx, dy, width, height, side) {
    const room = { kind, layer, x: x + dx, y: y + dy, w: width, h: height, cutOff: false };
    if (side) {
      const col = side === 'e' ? width - 1 : side === 'w' ? 0 : Math.floor(width / 2);
      const row = side === 'n' ? 0 : side === 's' ? height - 1 : Math.floor(height / 2);
      room.door = nodeAt((room.y + row) * W + room.x + col, layer);
      room.side = side;
    }
    rooms.push(room);
  }
  if (archetype === 'shop' || archetype === 'parking') {
    const back = facing === 'n' ? h - 2 : 0;
    add(archetype === 'parking' ? 'garage' : layer ? 'flat' : 'shop floor', 0, back ? 0 : 2, w, h - 2);
    if (archetype === 'shop' && !layer) {
      const inset = b.floors > 1 ? 2 : 0;
      add('storeroom', inset, back, w - inset, 2, facing);
    }
  } else if (archetype === 'warehouse' || archetype === 'supermarket') {
    const back = facing === 'n' ? h - 3 : 0;
    const split = integer(rng, 3, w - 3), market = archetype === 'supermarket';
    add(market ? 'storeroom' : 'office', 0, back, split, 3, facing);
    add(market ? 'checkouts' : 'loading bay', split, back, w - split, 3, facing);
    add(market ? 'aisles' : 'warehouse floor', 0, back ? 0 : 3, w, h - 3);
  } else {
    const corridor = Math.floor(w / 2);
    // Rooms on each side stop at the stair landings.
    function bank(left, start, end, kinds) {
      const dx = left ? 0 : corridor + 1, width = left ? corridor : w - dx;
      const row = i => start + Math.floor((end - start) * i / kinds.length);
      kinds.forEach((kind, i) => add(kind, dx, row(i), width, row(i + 1) - row(i), left ? 'e' : 'w'));
    }
    if (archetype === 'school') {
      bank(true, 2, h - 2, ['office', 'classroom']);
      bank(false, 0, h, !layer && w >= 11 ? ['classroom', 'classroom', 'gym'] : ['classroom', 'classroom']);
    } else if (archetype === 'apartment' && layer) {
      bank(true, 2, h, ['flat', 'bedroom']);
      bank(false, 0, h, ['flat', 'bedroom']);
    } else {
      bank(true, 2, h, [layer ? 'meeting room' : 'lobby']);
      bank(false, 0, h, [archetype === 'apartment' ? 'flat' : 'workspace']);
    }
  }
  return rooms;
}

function passages(b, layer, rooms, cores, rng) {
  const { x, y, w, h, archetype, facing } = b, doors = [];
  if (!layer) {
    const front = (facing === 'n' ? y : y + h - 1) * W + x + Math.floor(w / 2);
    doors.push(doorway(front, facing, 'entrance'));
    const back = facing === 'n' ? 's' : 'n';
    const rear = front + (facing === 'n' ? 1 : -1) * W * (h - 1);
    const outside = rear + offsets[sides.indexOf(back)];
    if (archetype !== 'shop' && outside >= 0 && outside < N) {
      const state = b.condition === 'damaged' ? pick(rng, ['open', 'jammed', 'blocked']) : 'open';
      const loading = archetype === 'warehouse' || archetype === 'supermarket';
      doors.push(doorway(rear, back, loading ? 'loading' : 'entrance', state));
    }
  }
  for (const core of cores) doors.push(doorway(nodeAt(core.down, layer), core.doorSide, 'interior'));
  for (const room of rooms) if (room.side) doors.push(doorway(room.door, room.side, 'interior'));
  return doors;
}

function walls(b, layer, rooms, cores, doors, rng) {
  const owners = new Map(tiles({ ...b, layer }).map(node => [node, null]));
  for (const room of rooms) if (room.side) for (const t of tiles(room)) owners.set(t, room);
  for (const core of cores) for (const t of core.tiles) owners.set(nodeAt(t, layer), core);
  const walls = [], windows = [];
  for (const [node, owner] of owners) {
    for (const [index, side] of sides.entries()) {
      const next = node + offsets[index];
      const exterior = !owners.has(next);
      if (!exterior && (next < node || owners.get(next) === owner)) continue;
      if (doors.some(d => d.node === node && d.outside === next || d.outside === node && d.node === next)) continue;
      const edge = { ...point(node), node, side };
      if (exterior && (b.archetype === 'parking' || random(rng) < rules().windowChance)) windows.push(edge);
      else walls.push(edge);
    }
  }
  return { walls, windows };
}

function furnishing(b, layer, rooms, cores, doors, supplies, rng) {
  const props = [], containers = [], reserved = new Set(doors.flatMap(d => [d.node, d.outside]));
  // Nothing blocks a landing, doorway, or corridor.
  const free = rooms.flatMap(tiles).filter(t => !reserved.has(t));
  const take = node => free.splice(free.indexOf(node), 1)[0];
  const stair = cores.length ? nodeAt(cores[0].up, layer) :
    take(pick(rng, free.filter(t => !rooms.some(r => r.side && tiles(r).includes(t)))));
  const ramp = b.archetype === 'parking' ? free.shift() : null;
  const place = (kind, node, blocking = true) => {
    props.push({ ...point(node), node, kind, blocking });
    take(node);
  };
  for (const [kind, resource, amount] of supplies) {
    const room = rooms.find(r => r.kind === 'storeroom' || r.kind === 'flat' && kind === 'fridge' ||
      r.kind === 'aisles' && kind === 'shelf');
    const preferred = room ? free.filter(t => tiles(room).includes(t)) : [];
    const node = pick(rng, preferred.length ? preferred : free);
    containers.push({ ...point(node), node, kind, resource, amount });
    place(kind, node);
  }
  const fixture = { warehouse: 'shelf', supermarket: 'shelf', parking: 'pillar' }[b.archetype];
  if (fixture) {
    const [dx, dy] = rules().fixtureSpacing;
    for (const node of free.slice()) {
      const { x, y } = point(node);
      if ((x - b.x) % dx === 1 && (y - b.y) % dy === 1) place(fixture, node);
    }
  } else if (free.length > 2 && random(rng) < rules().furnishedShare) {
    place(pick(rng, ['desk', 'table', 'cabinet']), pick(rng, free));
  }
  const rubble = b.condition === 'damaged' && !layer ? [pick(rng, free)] : [];
  // Larger rooms need an area budget, including the blocking containers.
  // Start at the kitchen corner in flats and keep a free ring around each
  // new piece, so it cannot isolate a door, another prop or a pile.
  if (!fixture) {
    const budget = Math.round(b.w * b.h * rules().blockingDensity);
    const corners = rooms.filter(r => r.w >= 3 && r.h >= 3).map(r => {
      const list = tiles(r);
      return { room: r, nodes: [list[0], list.at(-1), list[r.w - 1], list.at(-r.w)] };
    });
    for (let i = 0; i < 4; i++) for (const { room, nodes } of corners) {
      const node = nodes[i];
      if (props.length >= budget || !free.includes(node) || node === rubble[0]) continue;
      const close = t => Math.abs(node % W - t % W) <= 1 && Math.abs(Math.floor(node / W) - Math.floor(t / W)) <= 1;
      if (props.some(p => close(p.node)) || rubble.some(close)) continue;
      place(room.kind === 'flat' ? 'cabinet' : room.kind === 'workspace' ? 'desk' : 'table', node);
    }
  }
  const trim = free.find(t => t !== rubble[0] && t % W === b.x);
  if (trim !== undefined) place('sign', trim, false);
  return { stair, ramp, props, containers, rubble };
}

// A single flood covers the entrance, every landing and all free tiles.
// Forceable doors are passable here. Each obstruction must be approachable.
export function validateLayout(b, layout) {
  const { level, rooms, props, doors, walls, windows, stair, ramp, rubble, cores } = layout;
  const footprint = new Set(tiles({ ...b, layer: level }));
  const blocked = new Set([...rubble, ...props.filter(p => p.blocking).map(p => p.node)]);
  const small = rooms.filter(r => r.w < 3 || r.h < 3);
  if (small.length > 1 || small.some(r => r.kind !== 'storeroom' || r.w < 2 || r.h < 2)) return false;
  const used = new Set();
  for (const room of rooms) {
    if (room.x < b.x || room.y < b.y || room.x + room.w > b.x + b.w || room.y + room.h > b.y + b.h) return false;
    for (const t of tiles(room)) {
      if (!footprint.has(t) || used.has(t)) return false;
      used.add(t);
    }
  }
  for (const core of cores) for (const tile of core.tiles) {
    const node = nodeAt(tile, level);
    if (!footprint.has(node) || used.has(node)) return false;
    used.add(node);
  }
  if (!footprint.has(stair) || blocked.has(stair) && !rubble.includes(stair) ||
      b.archetype === 'parking' && (!footprint.has(ramp) || blocked.has(ramp))) return false;
  if (level ? !cores.length : doors[0]?.kind !== 'entrance') return false;
  if (cores.some(c => blocked.has(nodeAt(c.down, level)))) return false;
  if (doors.some(d => !footprint.has(d.node) || levelOf(d.outside) !== level ||
      footprint.has(d.outside) !== (d.kind === 'interior'))) return false;
  const mask = new Uint8Array(N);
  for (const e of [...walls, ...windows, ...doors.filter(d => d.state === 'blocked')]) markEdge(mask, e.node % N, e.side);
  const queue = [level ? nodeAt(cores[0].down, level) : doors[0].node], reached = new Set(queue);
  if (blocked.has(queue[0])) return false;
  for (const node of queue) {
    for (const [i, delta] of offsets.entries()) {
      const next = node + delta;
      if (footprint.has(next) && !blocked.has(next) && !reached.has(next) && !(mask[node % N] & (1 << i))) {
        reached.add(next);
        queue.push(next);
      }
    }
  }
  if (blocked.has(queue[0]) || rooms.some(r => !tiles(r).some(t => reached.has(t)))) return false;
  for (const node of footprint) {
    if (!reached.has(node) && !blocked.has(node)) return false;
    if (blocked.has(node) && !offsets.some((delta, i) => reached.has(node + delta) && !(mask[node % N] & (1 << i)))) return false;
  }
  return true;
}

export function layoutFor(seed, b) {
  const rng = createRng(seed ^ b.layoutSeed), cores = stairCores(b);
  const storeys = [], supplies = rules().containers[b.use];
  const blocked = b.condition === 'damaged' && b.floors > 1 && cores.length === 1 &&
    random(rng) < rules().blockedFlightChance ? integer(rng, 0, b.floors - 2) : null;
  for (let s = 0; s < b.floors; s++) {
    const level = s ? s + 1 : 0;
    const rooms = splitRooms(b, level, rng), doors = passages(b, level, rooms, cores, rng);
    const contents = supplies.filter((_, i) => Math.floor(i * b.floors / supplies.length) === s);
    const layout = { level, layer: level, cores, rooms, doors, ...walls(b, level, rooms, cores, doors, rng),
      ...furnishing(b, level, rooms, cores, doors, contents, rng) };
    if (s === blocked) layout.rubble.push(layout.stair);
    storeys.push(layout);
  }
  const doors = storeys.flatMap(l => l.doors);
  if (b.condition === 'damaged' && blocked === null) {
    const partitions = doors.filter(d => d.kind === 'interior' && !cores.some(c => c.down === d.node % N));
    if (partitions.length) {
      const d = pick(rng, partitions);
      Object.assign(d, doorway(d.node, d.side, d.kind, 'jammed'));
    }
  }
  return { layout: storeys[0], storeys, cores, doors };
}
