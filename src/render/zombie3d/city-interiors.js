import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { W, N, levelOf, storeyOf, nodeAt } from '../../sim/zombie/graph.js';
import { sides } from '../../sim/zombie/city-layout.js';
import { drawDoorLeaf } from './city-exteriors.js';

const storey = CONFIG.zombie.keepHeight / 3;
const dark = 0x353d3d;
const steel = 0x7f8985;
const timber = 0x937355;
const amber = 0xe0a74d;
const plaster = 0xb8b19c;
const floorTone = 0x8b8170;
const ceilingTone = 0x88897e;
const concrete = 0x8f8a7f;
const tread = 0x6f6a61;

// All pieces of one storey share a single draw call. Only the instance
// buffers belong to the storey and are released on eviction. `lift` raises
// everything drawn into the batch to the storey's floor (SPEC §21.6).
class InteriorBatch {
  constructor(lift = 0) {
    this.parts = [];
    this.lift = lift;
    this.transform = new THREE.Object3D();
  }

  tint(color) {
    return color.hex ?? color;
  }

  box(x, h, z, width, height, depth, color, yaw = 0, pitch = 0, roll = 0) {
    const t = this.transform;
    t.position.set(x, h + this.lift, z);
    t.rotation.set(pitch, yaw, roll, 'YXZ');
    t.scale.set(width, height, depth);
    t.updateMatrix();
    this.parts.push({ matrix: t.matrix.clone(), color: this.tint(color) });
  }

  mesh(geometry, material) {
    const mesh = new THREE.InstancedMesh(geometry, material, this.parts.length);
    const tint = new THREE.Color();
    this.parts.forEach(({ matrix, color }, index) => {
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, tint.setHex(color));
    });
    return mesh;
  }
}

/**
 * The plan of a 2×2 switchback core (SPEC §21.5, sim `stairCores`). `up` and
 * `down` share the landing row of each storey; the mid-landing row (`well`)
 * lies toward `direction`. A flight rises from `up` into the well, turns,
 * and rises back to `down` one storey higher. Floors and the roof are open
 * over the well and the inner half of the landing row.
 */
export function coreGeometry(core) {
  const x = core.up % W, y = Math.floor(core.up / W);
  const dir = core.direction === 'n' ? -1 : 1, well = y + dir;
  const inner = y + .5;
  const hole = dir < 0 ? { x0: x, x1: x + 2, y0: well, y1: inner } : { x0: x, x1: x + 2, y0: inner, y1: well + 1 };
  return { x, y, dir, well, inner, outer: dir < 0 ? well : well + 1, hole };
}

/** A horizontal slab over `rect` with rectangular holes, as few boxes as bands. */
export function slab(batch, rect, holes, top, thick, color) {
  const cuts = [rect.y0, rect.y1, ...holes.flatMap(h => [h.y0, h.y1])]
    .filter(v => v >= rect.y0 && v <= rect.y1).sort((a, b) => a - b);
  const put = (x0, x1, y0, y1) => {
    if (x1 - x0 > 1e-3 && y1 - y0 > 1e-3)
      batch.box((x0 + x1) / 2, top - thick / 2, (y0 + y1) / 2, x1 - x0, thick, y1 - y0, color);
  };
  for (let i = 0; i + 1 < cuts.length; i++) {
    const y0 = cuts[i], y1 = cuts[i + 1], mid = (y0 + y1) / 2;
    if (y1 - y0 < 1e-3) continue;
    let x = rect.x0;
    for (const h of holes.filter(h => h.y0 < mid && h.y1 > mid).sort((a, b) => a.x0 - b.x0)) {
      put(x, Math.min(h.x0, rect.x1), y0, y1);
      x = Math.max(x, h.x1);
    }
    put(x, rect.x1, y0, y1);
  }
}

function partition(batch, edge, height, door) {
  const yaw = (2 - sides.indexOf(edge.side)) * Math.PI / 2;
  const x = edge.x + .5 + Math.sin(yaw) * .5;
  const z = edge.y + .5 + Math.cos(yaw) * .5;
  const panel = (offset, h, w, tall, depth, color) =>
    batch.box(x + Math.cos(yaw) * offset, h, z - Math.sin(yaw) * offset, w, tall, depth, color, yaw);
  if (door) {
    for (const side of [-1, 1]) panel(side * .44, .475, .12, .95, .1, timber);
    panel(0, (height + .95) / 2, 1, height - .95, .08, plaster);
    panel(0, .97, .86, .04, .11, timber);
    drawDoorLeaf(batch, edge);
  } else {
    panel(0, height / 2, 1.04, height, .065, plaster);
    panel(0, .055, 1.04, .11, .085, timber);
    panel(0, .45, 1.04, .026, .071, steel);
  }
}

function furnish(batch, prop, cache) {
  const x = prop.x + .5, z = prop.y + .5;
  const part = (dx, h, dz, w, tall, depth, color) => batch.box(x + dx, h, z + dz, w, tall, depth, color);
  const stocked = cache?.amount > 0;
  const supply = cache?.resource === 'food' ? 0x9cb46e : amber;
  switch (prop.kind) {
    case 'pillar':
      part(0, storey / 2, 0, .36, storey, .36, plaster);
      part(0, .23, 0, .38, .12, .38, amber);
      break;
    case 'shelf':
      for (const dx of [-.34, .34]) part(dx, .45, 0, .045, .9, .54, steel);
      for (const h of [.12, .39, .66, .89]) {
        part(0, h, 0, .72, .04, .53, dark);
        if (stocked && h < .89) {
          part(-.16, h + .1, 0, .22, .16, .38, supply);
          part(.12, h + .09, 0, .18, .14, .32, timber);
        }
      }
      break;
    case 'fridge':
    case 'cabinet':
    case 'locker':
      part(0, .48, 0, .65, .96, .59, prop.kind === 'fridge' ? 0xc3c9bb : steel);
      part(0, .71, 0, .66, .025, .6, dark);
      part(.22, .52, .31, .035, .24, .05, dark);
      break;
    case 'vehicle':
      part(0, .22, 0, .74, .28, .92, 0x794639);
      part(0, .43, 0, .62, .18, .48, dark);
      part(0, .54, 0, .64, .05, .5, 0x794639);
      for (const dx of [-.36, .36]) for (const dz of [-.3, .3]) part(dx, .12, dz, .12, .24, .23, dark);
      break;
    case 'pallet':
      for (const dz of [-.28, 0, .28]) part(0, .06, dz, .8, .12, .18, timber);
      if (stocked) {
        part(0, .35, 0, .7, .46, .65, 0xb19265);
        for (const dx of [-.22, .22]) part(dx, .36, 0, .05, .48, .67, dark);
      }
      break;
    case 'toolbox':
      part(0, .14, 0, .52, .28, .35, 0x9b3d2d);
      part(0, .3, 0, .2, .04, .06, dark);
      break;
    case 'sign':
      part(-.44, .72, 0, .025, .32, .55, amber);
      break;
    default:
      part(0, .43, 0, .78, .06, .62, timber);
      for (const dx of [-.33, .33]) for (const dz of [-.24, .24]) part(dx, .2, dz, .05, .4, .05, dark);
      if (prop.kind === 'desk') part(-.23, .23, 0, .24, .39, .52, timber);
  }
  if (stocked) part(0, prop.kind === 'pallet' ? .59 : prop.kind === 'toolbox' ? .33 :
    prop.kind === 'vehicle' ? .58 : .98, 0, .24, .025, .14, supply);
}

// The ladder and hatch of a one-storey building, and the parking ramp. Both
// keep today's timed transition (SPEC §21.5).
function access(batch, b, node, ramp) {
  const x = node % W + .5, z = Math.floor(node % N / W) + .5;
  const h = b.height;
  batch.box(x, h + .025, z, .83, .05, .83, dark);
  batch.box(x, h + .055, z, .73, .015, .73, steel);
  for (const side of [-1, 1]) {
    batch.box(x + side * .37, h + .07, z, .045, .03, .8, amber);
    batch.box(x + side * .42, .48, z, .045, .96, .045, steel);
  }
  if (ramp) {
    batch.box(x, .15, z - .21, .82, .07, .64, steel, 0, .42);
    for (const side of [-1, 1]) batch.box(x + side * .36, .2, z - .23, .07, .08, .6, amber, 0, .42);
    return;
  }
  for (let i = 0; i < 7; i++) batch.box(x, .06 + i * .1, z - .15 - i * .048, .72, .1, .12, steel);
}

// One half-flight: four treads over one tile of run, a sloped soffit under
// them and a balustrade on the core's centre line. `dir` is the travel
// direction along z while rising from h0 to h1.
function flight(batch, x, z, dir, h0, h1, rail) {
  const steps = 4, rise = h1 - h0;
  for (let i = 0; i < steps; i++) {
    const h = h0 + rise * (i + 1) / steps;
    batch.box(x, h - .03, z + dir * (i + .5) / steps, .9, .06, 1 / steps + .01, tread);
    batch.box(x, h - .065, z + dir * (i + .9) / steps, .9, .012, .02, amber);
  }
  const slope = Math.atan2(rise, 1), length = Math.hypot(1, rise);
  batch.box(x, h0 + rise / 2 - .07, z + dir / 2, .9, .05, length, concrete, 0, -dir * slope);
  // The balustrade sits between the two flights, on the core's centre line.
  batch.box(rail, h0 + rise / 2 + .3, z + dir / 2, .04, .5, length, plaster, 0, -dir * slope);
  batch.box(rail, h0 + rise / 2 + .56, z + dir / 2, .07, .035, length + .02, timber, 0, -dir * slope);
}

function stairCore(batch, core) {
  const g = coreGeometry(core), half = storey / 2;
  // First half-flight: from the foot at `up` into the well.
  flight(batch, g.x + .5, g.y + .5, g.dir, 0, half, g.x + 1);
  // Half-landing across the outer half of the well row.
  const landing = g.well + .5 + g.dir * .25;
  batch.box(g.x + 1, half - .04, landing, 1.96, .08, .5, concrete);
  batch.box(g.x + 1, half - .085, landing, 1.96, .01, .5, dark);
  // Second half-flight: back along the other column to `down` one storey up.
  flight(batch, g.x + 1.5, g.well + .5, -g.dir, half, storey, g.x + 1);
  // Newel posts at the turn and the foot carry the handrails.
  batch.box(g.x + 1, half + .3, g.well + .5, .09, .62, .09, timber);
  batch.box(g.x + 1, .3, g.y + .5, .09, .62, .09, timber);
}

function rubbleHeap(batch, node) {
  const x = node % W + .5, z = Math.floor(node % N / W) + .5, seed = node % 7;
  batch.box(x, .12, z, .82, .24, .78, 0x898476, seed * .3);
  batch.box(x - .18, .3, z + .1, .42, .2, .36, 0xaca99c, 0, .3, -.2);
  batch.box(x + .2, .26, z - .16, .5, .16, .28, 0x6f6a61, .5, 0, .25);
  batch.box(x + .05, .38, z + .05, .62, .05, .07, 0x394449, 1.1, 0, .2);
}

function buildStorey(z, b, layout, index, caches) {
  const batch = new InteriorBatch(index * storey);
  const level = layout.level;
  const tall = (b.archetype === 'warehouse' ? 2 : 1) * storey - .06;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const rect = { x0: b.x + .025, x1: b.x + b.w - .025, y0: b.y + .025, y1: b.y + b.h - .025 };
  const cores = b.cores ?? [], holes = cores.map(core => coreGeometry(core).hole);
  if (index === 0) batch.box(cx, .003, cy, b.w - .05, .009, b.h - .05, b.archetype === 'parking' ? steel : floorTone);
  else slab(batch, rect, holes, .004, .03, floorTone);
  // The underside of the next storey; the top storey's sits inside the roof.
  if (b.floors > 1) slab(batch, rect, holes, tall + .048, .048, ceilingTone);
  for (let row = 1; row < b.h; row += 2) {
    const y = b.y + row;
    slab(batch, { x0: b.x + .04, x1: b.x + b.w - .04, y0: y - .05, y1: y + .05 }, holes, tall, .07, dark);
    if (!holes.some(h => cx > h.x0 - .4 && cx < h.x1 + .4 && y > h.y0 && y < h.y1))
      batch.box(cx, tall - .077, y, .66, .02, .08, 0xc5c2a7);
  }
  for (const wall of layout.walls) {
    const next = wall.node + [-W, 1, W, -1][sides.indexOf(wall.side)];
    if (z.buildingAt[next % N] === b.id) partition(batch, wall, tall, false);
  }
  for (const door of b.doors) if (door.kind === 'interior' && (door.layer ?? levelOf(door.node)) === level)
    partition(batch, door, tall, true);
  for (const prop of layout.props) furnish(batch, prop, caches.find(c =>
    c.x === prop.x && c.y === prop.y && (c.layer ?? 0) === level));
  for (const core of cores) stairCore(batch, core);
  if (level > 1) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    const node = nodeAt(y * W + x, level);
    if (z.rubble[node]) rubbleHeap(batch, node);
  }
  if (index === 0) {
    if (!cores.length && layout.stair != null) access(batch, b, layout.stair, false);
    if (layout.ramp != null) access(batch, b, layout.ramp, true);
  }
  return batch;
}

// Which storeys to show: the player's own and the ones next to it in the
// building the player is in or on, else the ground storey and the first
// floor seen through the street windows (SPEC §21.6).
function wantedStoreys(z, b) {
  const p = z.player, node = p.node ?? -1;
  const inside = node >= 0 && z.buildingAt[node % N] === b.id;
  const own = !inside ? 0 : levelOf(node) === 1 ? b.floors - 1 : storeyOf(node);
  const from = inside ? own - 1 : 0, to = inside ? own + 1 : 1;
  const result = [];
  for (let s = Math.max(0, from); s <= Math.min(b.floors - 1, to); s++) result.push(s);
  return result;
}

export class CityInteriors {
  constructor(scene, streamed) {
    this.scene = scene;
    // Building ids with any storey shown; `streamed.storeys` holds the
    // `${id}:${storey}` keys the exterior's dark storey shells read.
    this.streamed = streamed;
    this.streamed.storeys ??= new Set();
    this.meshes = new Map();
    this.geometry = new THREE.BoxGeometry();
    this.material = new THREE.MeshLambertMaterial();
  }

  remove(key) {
    const { mesh, id } = this.meshes.get(key);
    mesh.removeFromParent();
    mesh.dispose();
    this.meshes.delete(key);
    this.streamed.storeys.delete(key);
    if (![...this.meshes.values()].some(entry => entry.id === id)) this.streamed.delete(id);
  }

  removeBuilding(id) {
    for (const [key, entry] of [...this.meshes]) if (entry.id === id) this.remove(key);
  }

  update(z) {
    const p = z.player;
    for (const b of z.city.buildings) {
      const shown = [...this.meshes.values()].some(entry => entry.id === b.id);
      if (!b.claimable) {
        if (shown) this.removeBuilding(b.id);
        continue;
      }
      const dx = Math.max(0, b.x - p.x, p.x - b.x - b.w);
      const dy = Math.max(0, b.y - p.y, p.y - b.y - b.h);
      if (dx * dx + dy * dy > (shown ? 20 * 20 : 14 * 14)) {
        if (shown) this.removeBuilding(b.id);
        continue;
      }
      const wanted = new Set(wantedStoreys(z, b));
      const storeys = b.storeys ?? [b.layout];
      for (const [index, layout] of storeys.entries()) {
        const key = `${b.id}:${index}`, existing = this.meshes.get(key);
        if (!wanted.has(index)) {
          if (existing) this.remove(key);
          continue;
        }
        const level = layout.level ?? 0;
        const caches = z.caches.filter(c => c.buildingId === b.id && (c.layer ?? 0) === level);
        let rubble = '';
        if (level > 1) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++)
          if (z.rubble[nodeAt(y * W + x, level)]) rubble += x + ',' + y + ';';
        const signature = b.doors.filter(d => d.kind === 'interior' && (d.layer ?? 0) === level)
          .map(d => d.state).join('/') + caches.map(c => c.amount > 0 ? 1 : 0).join('') + rubble;
        if (existing?.signature === signature) continue;
        if (existing) this.remove(key);
        const mesh = buildStorey(z, b, layout, index, caches).mesh(this.geometry, this.material);
        this.scene.add(mesh);
        this.meshes.set(key, { mesh, id: b.id, signature });
        this.streamed.storeys.add(key);
        this.streamed.add(b.id);
      }
    }
  }

  dispose() {
    for (const key of [...this.meshes.keys()]) this.remove(key);
    this.geometry.dispose();
    this.material.dispose();
  }
}
