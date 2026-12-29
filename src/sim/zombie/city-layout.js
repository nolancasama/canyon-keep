import { CONFIG } from '../../config.js';
import { ZOMBIE_SIZE as W } from '../../data/zombie/map.js';
import { createRng, random } from '../rng.js';

const rules = () => CONFIG.zombie.survival.city;
export const sides = ['n', 'e', 's', 'w'];
const offsets = [-W, 1, W, -1];
export const pick = (rng, list) => list[Math.floor(random(rng) * list.length)];
export const integer = (rng, min, max) => min + Math.floor(random(rng) * (max - min + 1));
export const point = node => ({ x: node % W, y: Math.floor(node / W) });
export function tiles({ x, y, w, h }) {
  const result = [];
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) result.push(row * W + col);
  }
  return result;
}

// Both faces of an edge always carry the same bit, including the street side.
export function markEdge(mask, node, side) {
  const index = sides.indexOf(side);
  mask[node] |= 1 << index;
  if (side === 'w' && node % W === 0 || side === 'e' && node % W === W - 1) return;
  mask[node + offsets[index]] |= 1 << ((index + 2) % 4);
}

function doorway(node, side, kind, state = 'open') {
  const reason = { jammed: 'Jammed — force with crowbar', blocked: 'Collapsed ceiling' }[state] ?? null;
  return { ...point(node), node, side, kind, state, reason, outside: node + offsets[sides.indexOf(side)] };
}

function splitRooms(b, rng) {
  const { x, y, w, h, archetype } = b;
  const rooms = [];
  const add = (kind, dx, dy, width, height) => rooms.push({
    kind, x: x + dx, y: y + dy, w: width, h: height, cutOff: false
  });
  if (archetype === 'shop' || archetype === 'parking') {
    add(archetype === 'shop' ? 'shop floor' : 'garage', 0, 0, w, h);
  } else if (archetype === 'warehouse' || archetype === 'supermarket') {
    const back = b.facing === 'n' ? h - 2 : 0;
    const split = integer(rng, 2, w - 2);
    const market = archetype === 'supermarket';
    add(market ? 'storeroom' : 'office', 0, back, split, 2);
    add(market ? 'checkouts' : 'loading bay', split, back, w - split, 2);
    add(market ? 'aisles' : 'warehouse floor', 0, back ? 0 : 2, w, h - 2);
  } else {
    const corridor = Math.floor(w / 2);
    const rows = archetype === 'school' ? 3 : 2;
    const kinds = {
      apartment: ['lobby', 'flat', 'flat', 'flat'],
      office: ['lobby', 'workspace', 'meeting room', 'meeting room'],
      school: ['office', 'classroom', 'classroom', 'storeroom', 'classroom', w >= 9 ? 'gym' : 'classroom'],
    }[archetype];
    for (let row = 0; row < rows; row++) {
      const start = Math.floor(row * h / rows), end = Math.floor((row + 1) * h / rows);
      add(kinds[row * 2], 0, start, corridor, end - start);
      add(kinds[row * 2 + 1], corridor + 1, start, w - corridor - 1, end - start);
    }
  }
  return rooms;
}

function passages(b, rooms, rng) {
  const { x, y, w, h, archetype, facing } = b;
  const front = (facing === 'n' ? y : y + h - 1) * W + x + Math.floor(w / 2);
  const doors = [doorway(front, facing, 'entrance')];
  const back = facing === 'n' ? 's' : 'n';
  const rear = front + (facing === 'n' ? 1 : -1) * W * (h - 1);
  const loading = archetype === 'warehouse' || archetype === 'supermarket';
  if (archetype !== 'shop' && rear + offsets[sides.indexOf(back)] >= 0 && rear + offsets[sides.indexOf(back)] < W * W) {
    const state = b.condition === 'damaged' ? pick(rng, ['open', 'jammed', 'blocked']) : 'open';
    doors.push(doorway(rear, back, loading ? 'loading' : 'entrance', state));
  }
  const partitions = loading ? rooms.slice(0, 2) : rooms.length > 1 ? rooms : [];
  for (const room of partitions) {
    const left = room.x === x;
    const side = loading ? facing : left ? 'e' : 'w';
    const col = loading ? room.x + Math.floor(room.w / 2) : left ? room.x + room.w - 1 : room.x;
    const row = loading ? (side === 'n' ? room.y : room.y + room.h - 1) : room.y + Math.floor(room.h / 2);
    const door = doorway(row * W + col, side, 'interior');
    room.door = door.node;
    doors.push(door);
  }
  if (b.condition === 'damaged' && partitions.length) {
    const room = pick(rng, partitions.filter(r => !doors.some(d => d.kind !== 'interior' && tiles(r).includes(d.node))));
    const index = doors.findIndex(d => d.node === room.door && d.kind === 'interior');
    const state = pick(rng, ['jammed', 'blocked']);
    doors[index] = doorway(room.door, doors[index].side, 'interior', state);
    room.cutOff = state === 'blocked';
  }
  return doors;
}

function walls(b, rooms, doors, rng) {
  const owners = new Map(tiles(b).map(node => [node, -1]));
  rooms.forEach((room, index) => tiles(room).forEach(node => owners.set(node, index)));
  const walls = [], windows = [];
  for (const [node, owner] of owners) {
    for (const [index, side] of sides.entries()) {
      const next = node + offsets[index];
      const exterior = !owners.has(next);
      if (!exterior && (next < node || owners.get(next) === owner)) continue;
      if (doors.some(d => d.node === node && d.outside === next || d.outside === node && d.node === next)) continue;
      const edge = { ...point(node), node, side };
      if (exterior && (b.archetype === 'parking' || random(rng) < 0.4)) windows.push(edge);
      else walls.push(edge);
    }
  }
  return { walls, windows };
}

function furnishing(b, rooms, doors, rng) {
  const nodes = tiles(b), props = [], containers = [];
  const reserved = new Set(doors.flatMap(d => [d.node, d.outside]));
  const free = nodes.filter(t => !reserved.has(t) && !rooms.some(r => r.cutOff && tiles(r).includes(t)));
  const corridor = free.filter(t => !rooms.some(r => tiles(r).includes(t)));
  const stair = pick(rng, corridor.length ? corridor : free);
  free.splice(free.indexOf(stair), 1);
  const ramp = b.archetype === 'parking' ? free.shift() : null;
  const place = (kind, node, blocking = true) => {
    props.push({ ...point(node), kind, blocking });
    free.splice(free.indexOf(node), 1);
  };
  for (const [kind, resource, amount] of rules().containers[b.use]) {
    const room = rooms.find(r => !r.cutOff && (
      r.kind === 'storeroom' || r.kind === 'flat' && kind === 'fridge' || r.kind === 'aisles' && kind === 'shelf'
    ));
    const preferred = room ? free.filter(t => tiles(room).includes(t)) : [];
    const node = pick(rng, preferred.length ? preferred : free);
    containers.push({ ...point(node), kind, resource, amount });
    place(kind, node);
  }
  const fixture = { warehouse: 'shelf', supermarket: 'shelf', parking: 'pillar' }[b.archetype];
  if (fixture) {
    for (const node of free.slice()) {
      const { x, y } = point(node);
      if ((x - b.x) % 3 === 1 && (y - b.y) % 3 === 1) place(fixture, node);
    }
  } else if (free.length > 2) {
    place(pick(rng, ['desk', 'table', 'cabinet']), pick(rng, free));
  }
  const rubble = b.condition === 'damaged' ? [pick(rng, free)] : [];
  const trim = free.find(t => t !== rubble[0] && t % W === b.x);
  if (trim !== undefined) place('sign', trim, false);
  return { stair, ramp, props, containers, rubble };
}

// Test the traversable component with jammed doors forced. The cut-off
// room and its blocked door remain outside this component.
export function validateLayout(b, layout, doors) {
  const { rooms, props, walls, windows, stair, ramp, rubble } = layout;
  const footprint = new Set(tiles(b));
  const blocked = new Set([...rubble, ...props.filter(p => p.blocking).map(p => p.y * W + p.x)]);
  const excluded = new Set(rooms.filter(r => r.cutOff).flatMap(tiles));
  if (!footprint.has(stair) || b.archetype === 'parking' && !footprint.has(ramp)) return false;
  if (rooms.some(r => r.w < 2 || r.h < 2 || tiles(r).some(t => !footprint.has(t)))) return false;
  if (doors.some(d => !footprint.has(d.node) || d.outside < 0 || d.outside >= W * W ||
      footprint.has(d.outside) !== (d.kind === 'interior'))) return false;
  const mask = new Uint8Array(W * W);
  for (const e of [...walls, ...windows, ...doors.filter(d => d.state === 'blocked')]) markEdge(mask, e.node, e.side);
  const queue = [doors[0].node], reached = new Set(queue);
  for (const node of queue) {
    for (const [i, delta] of offsets.entries()) {
      const next = node + delta;
      if (footprint.has(next) && !blocked.has(next) && !reached.has(next) && !(mask[node] & (1 << i))) {
        reached.add(next);
        queue.push(next);
      }
    }
  }
  if (!reached.has(stair) || ramp !== null && !reached.has(ramp)) return false;
  if (rooms.some(r => !r.cutOff && !tiles(r).some(t => reached.has(t)))) return false;
  for (const node of footprint) {
    if (excluded.has(node) === reached.has(node) && !blocked.has(node)) return false;
    if (blocked.has(node) && !offsets.some((delta, i) => reached.has(node + delta) && !(mask[node] & (1 << i)))) return false;
  }
  return true;
}

export function layoutFor(seed, b) {
  const rng = createRng(seed ^ b.layoutSeed);
  const rooms = splitRooms(b, rng);
  const doors = passages(b, rooms, rng);
  const layout = { rooms, ...walls(b, rooms, doors, rng), ...furnishing(b, rooms, doors, rng) };
  return { layout, doors };
}
