import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { graph, W } from '../../sim/zombie/graph.js';
import { isVisiblePoint } from '../../sim/zombie/fog.js';
import { burning, pieceBurning } from '../../sim/zombie/fire.js';
import { dropOrigin } from '../../sim/zombie/combat.js';

// Soft-edged billboards share a single texture per effect. All animation
// comes from simulation time, including the expansion of a paused blast.
function spriteMap(flame) {
  const size = 32, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = (y + .5) / size;
    const u = (x + .5) / size * 2 - 1;
    const d = flame
      ? Math.hypot((u + .15 * Math.sin(v * 12)) / (1 - .85 * v), (v - .36) * 1.6)
      : Math.hypot(u, 2 * v - 1);
    const i = (y * size + x) * 4;
    pixels[i] = 255;
    pixels[i + 1] = flame ? 235 - 170 * v : 255;
    pixels[i + 2] = flame ? 90 * (1 - v) : 255;
    pixels[i + 3] = Math.max(0, Math.min(255, (1 - d) * (flame ? 600 : 255)));
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

class Sprites {
  constructor(scene, limit, flame) {
    this.scene = scene;
    this.limit = limit;
    this.map = spriteMap(flame);
    this.pool = [];
    this.count = 0;
  }

  add(x, height, z, width, length, tint, alpha) {
    if (this.count >= this.limit) return;
    let sprite = this.pool[this.count++];
    if (!sprite) {
      sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.map, depthWrite: false, toneMapped: false }));
      this.scene.add(sprite);
      this.pool.push(sprite);
    }
    sprite.visible = true;
    sprite.position.set(x, height, z);
    sprite.scale.set(width, length, 1);
    sprite.material.color.setHex(tint);
    sprite.material.opacity = alpha;
  }

  finish() {
    for (let i = this.count; i < this.pool.length; i++) this.pool[i].visible = false;
    this.count = 0;
  }

  dispose() {
    for (const sprite of this.pool) {
      this.scene.remove(sprite);
      sprite.material.dispose();
    }
    this.map.dispose();
  }
}

const up = new THREE.Vector3(0, 1, 0);
const transform = new THREE.Object3D();
const direction = new THREE.Vector3();
const color = new THREE.Color();

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.flames = new Sprites(scene, 64, true);
    this.smoke = new Sprites(scene, 32, false);
    this.flashes = new Sprites(scene, 32, false);
    this.lines = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ toneMapped: false }), 96);
    this.cones = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 12),
      new THREE.MeshBasicMaterial({ color: 0xff8725, transparent: true, opacity: .65, depthWrite: false }));
    this.lines.frustumCulled = this.cones.frustumCulled = false;
    scene.add(this.lines, this.cones);
  }

  beam(mesh, start, end, radius, tint) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    direction.subVectors(end, start);
    transform.position.lerpVectors(start, end, .5);
    transform.scale.set(radius, direction.length(), radius);
    transform.quaternion.setFromUnitVectors(up, direction.normalize());
    transform.updateMatrix();
    mesh.setMatrixAt(mesh.count, transform.matrix);
    if (tint) mesh.setColorAt(mesh.count, color.setHex(tint));
    mesh.count++;
  }

  fire(x, height, z, time, high) {
    const size = .78 + .14 * Math.sin(time * 17);
    this.flames.add(x, height + size / 2, z, .55, size, 0xffffff, .95);
    if (high) {
      const drift = time % 1;
      this.smoke.add(x + drift * .35, height + .8 + drift, z, .6 + drift, .8 + drift, 0x443d38, .6 * (1 - drift));
    }
  }

  weapon(state, track) {
    const { unit, position, yaw, shotAge } = track;
    const sniper = unit.kind === 'sniper';
    const start = new THREE.Vector3(position.x + .42 * Math.sin(yaw), position.y + .7, position.z + .42 * Math.cos(yaw));
    if (unit.window) start.set(unit.x, unit.standHeight + .7, unit.y);
    if (unit.burst > 0) {
      const { range, coneDegrees } = CONFIG.zombie.flamer;
      const end = new THREE.Vector3(unit.x + range * Math.cos(unit.aim), .25, unit.y + range * Math.sin(unit.aim));
      const o = unit.burstFrom;
      if (o) start.set(o.x, o.h, o.y);
      this.beam(this.cones, end, start, range * Math.tan(coneDegrees * Math.PI / 360));
      this.flashes.add(start.x, start.y, start.z, .6, .6, 0xffd56a, .9);
      return;
    }
    if (shotAge >= .18 || unit.kind === 'flamer') return;
    const target = track.impact;
    if (!target || !isVisiblePoint(state, target.x, target.y)) return;
    const o = dropOrigin(state, unit, target);
    if (o) start.set(o.x, o.h, o.y);
    const end = new THREE.Vector3(target.x, target.h, target.y);
    if (sniper) {
      this.beam(this.lines, start, end, .018, 0xffefbb);
      if (shotAge < .09) this.flashes.add(start.x, start.y, start.z, .46, .46, 0xffe591, 1);
    } else {
      // Rifleman: a brief muzzle flash and a short tracer racing out.
      if (shotAge < .06) this.flashes.add(start.x, start.y, start.z, .3, .3, 0xffe591, 1);
      const t = Math.min(1, shotAge / .11);
      const head = start.clone().lerp(end, t);
      if (!isVisiblePoint(state, head.x, head.z)) return;
      const tail = start.clone().lerp(end, Math.max(0, t - .25));
      this.beam(this.lines, tail, head, .016, 0xfff0c0);
    }
  }

  update(state, tracks, high) {
    this.lines.count = this.cones.count = 0;
    const z = state.zombie, nav = graph(state);
    for (const track of tracks.values()) {
      const { unit, position } = track;
      if (track.type === 'soldier' && (track.firing || unit.burst > 0)) this.weapon(state, track);
      if (track.type === 'zombie' && burning(unit)) this.fire(position.x, position.y + .3, position.z, state.time + unit.id, high);
    }
    for (const p of z.structures) {
      if (!pieceBurning(p) || !isVisiblePoint(state, p.x, p.y)) continue;
      const height = nav.deckHeight[p.y * W + p.x];
      this.fire(p.x + .5, height, p.y + .5, state.time + p.id, high);
    }
    for (const blast of z.blasts ?? []) {
      const age = state.time - blast.t;
      if (age < 0 || age > 1.6 || !isVisiblePoint(state, blast.x, blast.y)) continue;
      const size = blast.radius * (.8 + age * 3);
      if (age < .55) this.flashes.add(blast.x, .45 + age, blast.y, size, size, age < .14 ? 0xfff0b2 : 0xff7e27, 1 - age / .55);
      if (high) this.smoke.add(blast.x, .65 + age, blast.y, size, size * .8, 0x55463b, .8 * (1 - age / 1.6));
    }
    for (const pool of [this.flames, this.smoke, this.flashes]) pool.finish();
    for (const mesh of [this.lines, this.cones]) {
      if (mesh.count) mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    for (const pool of [this.flames, this.smoke, this.flashes]) pool.dispose();
    for (const mesh of [this.lines, this.cones]) {
      this.scene.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
