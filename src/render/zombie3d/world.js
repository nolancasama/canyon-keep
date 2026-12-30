import * as THREE from '../../../vendor/three/three.module.js';
import { W } from '../../sim/zombie/graph.js';
import { visibility } from '../../sim/zombie/fog.js';
import { buildScenery } from './scenery.js';
import { buildFortress } from './fortress.js';
import { surfaceMaterial } from './materials.js';
import { Skyline } from './skyline.js';
import { buildCityExteriors, buildCityShells, disposeCitySigns } from './city-exteriors.js';

const chunkSize = 16;
const veil = new THREE.Color(0x424a4e);

// Keep the original colour and tile for each instance so a change in line of
// sight only updates the colour buffer. Chunking lets Three cull whole blocks.
class Instances {
  constructor(scene, geometry, material, shadows) {
    this.scene = scene;
    this.geometry = geometry;
    this.material = material;
    this.shadows = shadows;
    this.transforms = [];
    this.colors = [];
    this.color = new THREE.Color();
  }

  add(matrix, tint) {
    const index = this.colors.length;
    if (!this.transforms[index]) this.transforms[index] = new THREE.Matrix4();
    this.transforms[index].copy(matrix);
    this.colors.push(tint);
  }

  upload(state) {
    const count = this.colors.length;
    if (!count) {
      if (this.mesh) this.mesh.count = 0;
      return;
    }
    if (!this.mesh || count > this.mesh.instanceMatrix.count) {
      this.dispose();
      const capacity = Math.max(16, 2 ** Math.ceil(Math.log2(count)));
      this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
      this.mesh.castShadow = this.shadows;
      this.mesh.receiveShadow = this.shadows;
      this.scene.add(this.mesh);
    }
    this.mesh.count = count;
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, this.transforms[i]);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere();
    this.recolor(state);
  }

  recolor(state) {
    if (!this.colors.length) return;
    // Survival city (SPEC §19.1): fog hides contents, never the place itself,
    // so streets, scenery and facades keep their true colour at any distance.
    const city = !!state.zombie?.city;
    for (let i = 0; i < this.colors.length; i++) {
      const { color, x, z } = this.colors[i];
      this.color.setHex(color);
      const seen = city ? 2 : visibility(state, x, z);
      if (!seen) this.color.multiplyScalar(.24).lerp(veil, .4);
      else if (seen === 1) this.color.multiplyScalar(.72);
      this.mesh.setColorAt(i, this.color);
    }
    this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.mesh = null;
  }
}

export class World {
  constructor(scene, shadows, renderer) {
    this.scene = scene;
    this.shadows = shadows;
    this.renderer = renderer;
    this.geometries = new Map([['box', new THREE.BoxGeometry()]]);
    this.materials = new Map();
    this.fixed = new Map();
    this.moving = new Map();
    this.callbacks = [];
    this.transform = new THREE.Object3D();
    this.fogElapsed = 0;
  }

  // A colour is a hex number (plain grime) or surface(kind, hex).
  tint(color, x, z) {
    return typeof color === 'number' ? { color, kind: 'plain', x, z } : { color: color.hex, kind: color.kind, x, z };
  }

  box(x, h, z, width, height, depth, tint, yaw = 0, pitch = 0, roll = 0, opacity = 1) {
    this.place('box', x, h, z, width, height, depth, tint, yaw, pitch, roll, opacity);
  }

  cylinder(x, h, z, top, bottom, height, tint, yaw = 0) {
    const ratio = Math.round(top / bottom * 100) / 100;
    if (!this.geometries.has(ratio)) {
      this.geometries.set(ratio, new THREE.CylinderGeometry(ratio, 1, 1, 7));
    }
    this.place(ratio, x, h, z, bottom, height, bottom, tint, yaw, 0, 0, 1);
  }

  place(shape, x, h, z, width, height, depth, tint, yaw, pitch, roll, opacity) {
    const chunk = Math.floor(tint.z / chunkSize) * (W / chunkSize) + Math.floor(tint.x / chunkSize);
    const look = `${tint.kind}:${opacity}`, key = `${chunk}:${shape}:${look}`;
    let group = this.groups.get(key);
    if (!group) {
      if (!this.materials.has(look)) this.materials.set(look, surfaceMaterial(tint.kind, opacity, this.renderer));
      group = new Instances(this.scene, this.geometries.get(shape), this.materials.get(look), this.shadows);
      this.groups.set(key, group);
    }
    const t = this.transform;
    t.position.set(x, h, z);
    t.rotation.set(pitch, yaw, roll, 'YXZ');
    t.scale.set(width, height, depth);
    t.updateMatrix();
    group.add(t.matrix, tint);
  }

  dynamic(callback) {
    this.callbacks.push(callback);
  }

  rebuild(state) {
    this.callbacks.length = 0;
    this.groups = this.fixed;
    for (const group of this.fixed.values()) group.colors.length = 0;
    this.skyline ??= new Skyline(this.scene, state, this.renderer);
    buildScenery(state, this);
    // Facades are static across fog, clearance and construction revisions.
    const city = state.zombie.city;
    if (city && (city !== this.city || this.facadeIds.some(id => city.buildings[id - 1].demolished))) {
      this.city = city;
      if (!this.citySigns) {
        this.citySigns = new THREE.Group();
        this.scene.add(this.citySigns);
        this.cityFixed = new Map();
      }
      for (const group of this.cityFixed.values()) group.colors.length = 0;
      this.groups = this.cityFixed;
      buildCityExteriors(state, this);
      this.cityCallbacks = this.callbacks.splice(0);
      for (const group of this.cityFixed.values()) group.upload(state);
      this.groups = this.fixed;
    }
    if (city) buildCityShells(state, this);
    buildFortress(state, this);
    for (const group of this.fixed.values()) group.upload(state);
  }

  update(state, elapsed) {
    const z = state.zombie;
    const revision = `${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision}`;
    const fog = z.fog, revealed = !!z.debug?.fogOff;
    const fogKey = `${fog?.revision}:${revealed}`;
    this.fogElapsed += elapsed;
    let rebuild = this.revision !== revision;
    if (rebuild || this.fogElapsed >= 1) {
      const explored = fog?.explored;
      rebuild ||= this.revealed !== revealed || explored?.some((value, i) => value !== this.explored?.[i]);
      this.explored = explored?.slice();
      this.revealed = revealed;
      this.fogElapsed = 0;
    }
    if (rebuild) {
      this.rebuild(state);
      this.revision = revision;
    } else if (this.fogKey !== fogKey && !z.city) {
      for (const group of this.fixed.values()) group.recolor(state);
    }
    this.fogKey = fogKey;
    // Real-time clock for presentation-only animation (the keep's flag).
    this.frameSeconds = Math.min(elapsed, .1);
    this.clock = (this.clock ?? 0) + this.frameSeconds;
    // Moving leaves, gates, construction progress and changing heap heights
    // share a small pool of instance buffers separate from the city blocks.
    this.groups = this.moving;
    for (const group of this.moving.values()) group.colors.length = 0;
    for (const callback of this.callbacks) callback(state);
    if (this.cityCallbacks) {
      this.chargeIds = [];
      for (const callback of this.cityCallbacks) callback(state);
    }
    for (const group of this.moving.values()) group.upload(state);
  }

  dispose() {
    this.skyline?.dispose();
    if (this.citySigns) {
      this.citySigns.removeFromParent();
      disposeCitySigns(this.citySigns);
      for (const group of this.cityFixed.values()) group.dispose();
    }
    for (const group of this.fixed.values()) group.dispose();
    for (const group of this.moving.values()) group.dispose();
    for (const geometry of this.geometries.values()) geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
  }
}
