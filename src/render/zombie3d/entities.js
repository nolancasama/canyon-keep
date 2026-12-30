import * as THREE from '../../../vendor/three/three.module.js';
import { graph, centerOf, surfaceHeight } from '../../sim/zombie/graph.js';
import { visibleZombies, isVisiblePoint } from '../../sim/zombie/fog.js';
import { usablePositions, positionUnit } from '../../sim/zombie/garrison.js';
import { figureParts, figurePalette, figureMaterial, disposeFigures, PROP_GRIP, propGeometry, REST_POSE } from './models.js';
import { sampleFeet } from './motion.js';
import { propBase } from './scenery.js';

const tools = { clear: 'shovel', salvage: 'pick', farm: 'hoe', builder: 'hammer', build: 'hammer' };
const root = new THREE.Object3D();
const joint = new THREE.Object3D();
const color = new THREE.Color();
const white = new THREE.Color(0xffffff);
const flash = new THREE.Color(0xff6250);

function toolFor(c) {
  const work = c.work;
  if (work?.load || c.carry || work?.state === 'carrying') return 'sack';
  if (work?.state === 'working' || work?.state === 'farming') return tools[work.target?.kind ?? c.job];
  return null;
}

function facing(track, target) {
  const { x, y, dx, dy, unit, type } = track;
  if (unit.window) {
    // A window shooter turns toward its target within the opening's arc.
    const out = Math.atan2(unit.nx, unit.ny);
    if (!target) return out;
    let turn = Math.atan2(target.x - x, target.y - y) - out;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    return out + Math.max(-.55, Math.min(.55, turn));
  }
  const step = unit.climb?.to ?? unit._step;
  if (unit.burst > 0) return Math.PI / 2 - unit.aim;
  if (target && (unit._act === 'melee' || track.firing)) return Math.atan2(target.x - x, target.y - y);
  if (unit.climb) target = centerOf(step);
  else if (dx || dy) return Math.atan2(dx, dy);
  else if (type === 'civilian' && unit.work?.target?.tile != null) target = centerOf(unit.work.target.tile);
  else if (step != null) target = centerOf(step);
  else if (type === 'zombie' && unit._act === 'keep') target = track.keep;
  else if (type === 'soldier' && !track.firing) target = null;
  if (target && (target.x !== x || target.y !== y)) return Math.atan2(target.x - x, target.y - y);
  return track.yaw;
}

function pose(track, part, stride, cycle) {
  const { unit, kind, tool, firing } = track;
  const rest = REST_POSE[kind][part] ?? {};
  let x = rest.x ?? 0;
  const left = part === 'armL' || part === 'legL';
  const sign = left ? 1 : -1;
  if (part === 'legL' || part === 'legR') {
    x = unit.climb ? -.38 + sign * cycle * .42 : sign * stride;
  } else if (part === 'armL' || part === 'armR') {
    if (unit.climb) x = -2.3 + sign * cycle * .6;
    else if (kind === 'zombie') {
      if (unit._hit != null || ['melee', 'door', 'keep'].includes(unit._act)) {
        x = -1.45 - .85 * Math.sin(track.phase * 1.8 + (left ? 0 : .7));
      } else x += stride * sign * .25;
    } else if (firing || unit.burst > 0) {
      x = -1.48 - track.elevation - Math.max(0, .14 - track.shotAge) * 1.9;
    } else if (tool === 'sack') x = -1.05;
    else if (tool && !left) x = -1.15 + cycle * .85;
    else x -= sign * stride * .65;
  } else if (part === 'torso' && tool && tool !== 'sack') {
    x = .25 + cycle * .18;
  }
  joint.rotation.set(x, rest.y ?? 0, rest.z ?? 0);
}

// Each joint has one stream of matrices. Grow geometrically and keep its
// geometry and material shared across all instances and capacity changes.
class Batch {
  constructor(scene, geometry, material) {
    this.scene = scene;
    this.geometry = geometry;
    this.material = material;
    this.count = 0;
  }

  reserve(capacity) {
    if (this.mesh?.instanceMatrix.count >= capacity) return;
    this.dispose();
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(8, 2 ** Math.ceil(Math.log2(capacity))));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.mesh = mesh;
  }

  add(matrix, tint) {
    this.mesh.setMatrixAt(this.count, matrix);
    if (tint) this.mesh.setColorAt(this.count, tint);
    this.count++;
  }

  upload(shadows) {
    if (!this.mesh) return;
    this.mesh.count = this.count;
    this.mesh.castShadow = shadows;
    if (this.count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
    this.count = 0;
  }

  dispose() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.dispose();
  }
}

export class Entities {
  constructor(scene) {
    this.scene = scene;
    this.tracks = new Map();
    this.kinds = new Map();
    this.tools = new Map();
    this.ring = new Batch(scene, new THREE.RingGeometry(.31, .36, 32), new THREE.MeshBasicMaterial({ color: 0xffdf6a, side: THREE.DoubleSide }));
    this.ring.reserve(8);
    this.frame = 0;
  }

  record(nav, state, unit, type, fraction, source = unit) {
    let track = this.tracks.get(unit.id);
    if (!track) {
      const kind = type === 'soldier' ? unit.kind ?? 'archer' : type;
      track = {
        kind, type, position: new THREE.Vector3(), palette: figurePalette(kind, unit.id),
        scale: type === 'zombie' && unit.kind === 'brute' ? 1.5 : 1,
        yaw: Math.atan2(unit.nx ?? 0, unit.ny ?? 1), shots: 0, shotTime: -Infinity
      };
      this.tracks.set(unit.id, track);
    }
    track.unit = unit;
    track.source = source;
    track.keep = state.zombie.keep;
    track.frame = this.frame;
    sampleFeet(track, nav, unit, state.tick, fraction);
    if (unit.window) {
      // The figure stands just inside the firing point, in the window recess.
      track.x = unit.x - unit.nx * .12;
      track.y = unit.y - unit.ny * .12;
      track.h = unit.standHeight;
      track.dx = track.dy = track.dh = 0;
      track.position.set(track.x, track.h, track.y);
    }
    track.tool = type === 'civilian' ? toolFor(unit) : null;
    if (type === 'soldier' && (unit.shots ?? 0) !== track.shots) {
      track.freshShot = (unit.shots ?? 0) > track.shots;
      track.shotTime = unit.lastShot?.t ?? state.time;
      track.shots = unit.shots ?? 0;
    }
    track.shotAge = state.time - track.shotTime;
    track.firing = track.shotAge < .24;
    track.phase = state.time * (unit.climb ? 7 : 10) + unit.id * 2.4;
    return track;
  }

  update(state, fraction, selected, shadows) {
    this.frame++;
    const nav = graph(state), z = state.zombie;
    const positions = usablePositions(state);
    for (const unit of z.civilians) {
      if (unit.alive !== false && !unit.sheltered && Number.isFinite(unit.x) && Number.isFinite(unit.y)) {
        this.record(nav, state, unit, 'civilian', fraction);
      }
    }
    for (const unit of z.archers) {
      if (unit.hp > 0) this.record(nav, state, unit, 'soldier', fraction);
    }
    for (const a of z.reserve) {
      const p = positions[a.loophole];
      if (a.hp > 0 && p) {
        const unit = positionUnit(a, p);
        unit.nx = p.nx;
        unit.ny = p.ny;
        this.record(nav, state, unit, 'soldier', fraction, a);
      }
    }
    for (const unit of visibleZombies(state)) this.record(nav, state, unit, 'zombie', fraction);
    this.survivors = 0;
    if (z.campaign === 'survival') {
      for (const group of z.survivors) {
        if (!['spotted', 'contacted', 'following'].includes(group.state) ||
            !isVisiblePoint(state, group.x, group.y, group.layer ?? 0)) continue;
        this.survivors++;
        const base = group.state === 'following' ? 0 : propBase(state, group.node);
        // Keep the first figure on the group's node for hostile targeting.
        // Other members have render-only ids and a staggered formation.
        for (let i = 0; i < group.size; i++) {
          const id = i ? -group.id * 4 - i : group.id;
          const unit = { ...group, id };
          const track = this.record(nav, state, unit, 'civilian', fraction, group);
          track.position.y += base;
          const offset = i === 1 ? -.38 : i === 2 ? .38 : 0;
          track.position.x += Math.cos(track.yaw) * offset;
          track.position.z -= Math.sin(track.yaw) * offset;
          track.flash = group.hurt > 0 ? .5 : 0;
        }
      }
    }

    const counts = new Map(), props = new Map();
    for (const [id, track] of this.tracks) {
      if (track.frame !== this.frame) {
        this.tracks.delete(id);
        continue;
      }
      if (track.type === 'zombie' && !isVisiblePoint(state, track.position.x, track.position.z, track.source?.layer ?? 0)) {
        track.position.set(track.x, track.h, track.y);
      }
      counts.set(track.kind, (counts.get(track.kind) ?? 0) + 1);
      if (track.tool) props.set(track.tool, (props.get(track.tool) ?? 0) + 1);
    }
    for (const [tool, count] of props) {
      if (!this.tools.has(tool)) this.tools.set(tool, new Batch(this.scene, propGeometry(tool), figureMaterial()));
      this.tools.get(tool).reserve(count);
    }
    for (const [kind, count] of counts) {
      if (!this.kinds.has(kind)) {
        const parts = figureParts(kind);
        const bones = new Map();
        for (const part of parts) {
          part.batch = new Batch(this.scene, part.geometry, figureMaterial());
          part.matrix = new THREE.Matrix4();
          bones.set(part.name, part.matrix);
        }
        for (const part of parts) part.parentMatrix = bones.get(part.parent);
        this.kinds.set(kind, parts);
      }
      for (const part of this.kinds.get(kind)) part.batch.reserve(count);
    }
    for (const [id, track] of this.tracks) {
      const { unit, type } = track;
      const target = this.tracks.get(type === 'zombie' ? unit._prey : unit.lastTargetId);
      if (track.freshShot) {
        track.freshShot = false;
        // A lethal shot can remove the figure in this very tick. Retain a
        // visible impact point for the flight, independent of the live set.
        const victim = unit.lastShot ?? target?.unit ?? z.zombies.find(u => u.id === unit.lastTargetId);
        track.impact = victim && isVisiblePoint(state, victim.x, victim.y, victim.layer ?? 0)
          ? { x: victim.x, y: victim.y, layer: victim.layer, h: surfaceHeight(nav, victim) + .5 } : null;
      }
      const aim = type === 'soldier' ? track.impact : target?.unit;
      if (z.campaign === 'survival' && type === 'zombie') {
        track.flash = Math.max(0, 1 - (state.time - (unit.hitAt ?? -Infinity)) / .2);
      }
      const survivor = z.campaign === 'survival' && type === 'civilian' && track.source.buildingId != null;
      track.yaw = facing(track, survivor ? z.player : aim);
      track.elevation = track.firing && aim ? Math.atan2(aim.h - track.position.y - .7, Math.hypot(aim.x - track.x, aim.y - track.y)) : 0;
      this.drawFigure(track);
      if (selected.has(id)) {
        root.position.copy(track.position);
        root.position.y += .035;
        root.rotation.set(-Math.PI / 2, 0, 0);
        root.scale.setScalar(1);
        root.updateMatrix();
        this.ring.add(root.matrix);
      }
    }
    for (const parts of this.kinds.values()) for (const part of parts) part.batch.upload(shadows);
    for (const batch of this.tools.values()) batch.upload(shadows);
    this.ring.upload(false);
  }

  drawFigure(track) {
    const { kind, scale, phase, position, tool } = track;
    const cycle = Math.sin(phase);
    const stride = (track.dx || track.dy) ? cycle * .58 : 0;
    root.position.copy(position);
    root.rotation.set(0, track.yaw, 0);
    root.scale.setScalar(scale);
    root.updateMatrix();
    const parts = this.kinds.get(kind);
    for (const part of parts) {
      joint.position.copy(part.pivot);
      pose(track, part.name, stride, cycle);
      joint.updateMatrix();
      part.matrix.multiplyMatrices(part.parentMatrix ?? root.matrix, joint.matrix);
      const tint = part.tint ? color.setHex(track.palette[part.name]) : white;
      part.batch.add(part.matrix, track.flash ? color.copy(tint).lerp(flash, track.flash) : tint);
    }
    if (tool) {
      const batch = this.tools.get(tool);
      joint.position.copy(PROP_GRIP);
      joint.rotation.set(0, 0, 0);
      joint.updateMatrix();
      const arm = parts.find(p => p.name === 'armR');
      batch.add(joint.matrix.premultiply(arm.matrix), white);
    }
  }

  dispose() {
    for (const parts of this.kinds.values()) for (const part of parts) part.batch.dispose();
    for (const batch of this.tools.values()) batch.dispose();
    this.ring.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    disposeFigures();
  }
}
