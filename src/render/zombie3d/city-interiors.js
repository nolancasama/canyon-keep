import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { W } from '../../sim/zombie/graph.js';
import { sides } from '../../sim/zombie/city-layout.js';
import { drawDoorLeaf } from './city-exteriors.js';

const storey = CONFIG.zombie.keepHeight / 3;
const dark = 0x353d3d;
const steel = 0x7f8985;
const timber = 0x937355;
const amber = 0xe0a74d;
const plaster = 0xb8b19c;

// All pieces of a room share a single draw call per building. Only the
// instance buffers belong to the building and are released on eviction.
class InteriorBatch {
  constructor() {
    this.parts = [];
    this.transform = new THREE.Object3D();
  }

  tint(color) {
    return color.hex ?? color;
  }

  box(x, h, z, width, height, depth, color, yaw = 0, pitch = 0, roll = 0) {
    const t = this.transform;
    t.position.set(x, h, z);
    t.rotation.set(pitch, yaw, roll, 'YXZ');
    t.scale.set(width, height, depth);
    t.updateMatrix();
    this.parts.push({ matrix: t.matrix.clone(), color });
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

function access(batch, b, node, ramp) {
  const x = node % W + .5, z = Math.floor(node / W) + .5;
  const h = b.height;
  // The climb keeps the camera at the tile centre. Leave that shaft clear.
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
  for (let i = 0; i < 7; i++) {
    batch.box(x, .06 + i * .1, z - .15 - i * .048, .72, .1, .12, steel);
  }
  for (let level = 1; level < b.floors; level++) {
    const base = level * storey;
    batch.box(x, base, z - .37, .9, .09, .24, dark);
    batch.box(x, base + .18, z - .34, .71, .32, .26, 0x81796d, 0, 0, -.22);
    batch.box(x - .2, base + .44, z - .37, .51, .24, .19, plaster, 0, 0, .31);
    batch.box(x, base + .38, z - .21, .87, .075, .04, amber, 0, 0, -.15);
  }
}

function buildInterior(z, b, caches) {
  const batch = new InteriorBatch();
  const { walls, props, stair, ramp } = b.layout;
  const height = (b.archetype === 'warehouse' ? 2 : 1) * storey - .06;
  const x = b.x + b.w / 2, y = b.y + b.h / 2;
  batch.box(x, .003, y, b.w - .05, .009, b.h - .05, b.archetype === 'parking' ? steel : 0x8b8170);
  // Single-storey halls already have the underside of the exterior roof.
  if (b.floors > 1) batch.box(x, height + .024, y, b.w - .04, .048, b.h - .04, 0x88897e);
  for (let row = 1; row < b.h; row += 2) {
    batch.box(x, height - .035, b.y + row, b.w - .08, .07, .1, dark);
    batch.box(x, height - .077, b.y + row, .66, .02, .08, 0xc5c2a7);
  }
  for (const wall of walls) {
    const next = wall.node + [-W, 1, W, -1][sides.indexOf(wall.side)];
    if (z.buildingAt[next] === b.id) partition(batch, wall, height, false);
  }
  for (const door of b.doors) if (door.kind === 'interior') partition(batch, door, height, true);
  for (const prop of props) furnish(batch, prop, caches.find(c => c.x === prop.x && c.y === prop.y));
  access(batch, b, stair, false);
  if (ramp != null) access(batch, b, ramp, true);
  return batch;
}

export class CityInteriors {
  constructor(scene, streamed) {
    this.scene = scene;
    this.streamed = streamed;
    this.meshes = new Map();
    this.geometry = new THREE.BoxGeometry();
    this.material = new THREE.MeshLambertMaterial();
  }

  remove(id) {
    const { mesh } = this.meshes.get(id);
    mesh.removeFromParent();
    mesh.dispose();
    this.meshes.delete(id);
    this.streamed.delete(id);
  }

  update(z) {
    const p = z.player;
    for (const b of z.city.buildings) {
      const existing = this.meshes.get(b.id);
      if (!b.claimable) {
        if (existing) this.remove(b.id);
        continue;
      }
      const dx = Math.max(0, b.x - p.x, p.x - b.x - b.w);
      const dy = Math.max(0, b.y - p.y, p.y - b.y - b.h);
      if (dx * dx + dy * dy > (existing ? 20 * 20 : 14 * 14)) {
        if (existing) this.remove(b.id);
        continue;
      }
      const caches = z.caches.filter(c => c.buildingId === b.id);
      const key = b.doors.filter(d => d.kind === 'interior').map(d => d.state).join('/') +
        caches.map(c => c.amount > 0 ? 1 : 0).join('');
      if (existing?.key === key) continue;
      if (existing) this.remove(b.id);
      const mesh = buildInterior(z, b, caches).mesh(this.geometry, this.material);
      this.scene.add(mesh);
      this.meshes.set(b.id, { mesh, key });
      this.streamed.add(b.id);
    }
  }

  dispose() {
    for (const id of this.meshes.keys()) this.remove(id);
    this.geometry.dispose();
    this.material.dispose();
  }
}
