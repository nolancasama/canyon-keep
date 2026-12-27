import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { commanderSpawn, clampCommander, toWorld } from './space.js';
import { CommanderWorld } from './commander-world.js';
import { Atmosphere } from './atmosphere.js';
import { Entities } from './entities.js';
import { Effects } from './effects.js';
import { pick, tileHit, unitHit } from './picking.js';

const settings = CONFIG.zombie.commander;
const pitchLimit = 85 * Math.PI / 180;

export class CommanderRenderer {
  constructor(canvas, { shadows = false } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(settings.fov, 1, .025, 90);
    this.scene = new THREE.Scene();
    this.atmosphere = new Atmosphere(this.scene, this.renderer, { shadows });
  }

  clear() {
    this.world?.dispose();
    this.entities?.dispose();
    this.effects?.dispose();
    this.entities = this.effects = null;
    this.target = null;
    this.world = null;
    this.pose = null;
    this.state = null;
  }

  reset() {
    if (this.state) this.pose = commanderSpawn(this.state);
  }

  look(dx, dy, sensitivity) {
    if (!this.pose) return;
    const rate = settings.lookSensitivity * sensitivity;
    this.pose.yaw += dx * rate;
    this.pose.pitch = THREE.MathUtils.clamp(this.pose.pitch - dy * rate, -pitchLimit, pitchLimit);
  }

  walk(keys, elapsed) {
    if (!this.pose || !keys.size) return;
    const forward = Number(keys.has('w')) - Number(keys.has('s'));
    const right = Number(keys.has('d')) - Number(keys.has('a'));
    const length = Math.hypot(forward, right);
    if (!length) return;
    const distance = settings.walkSpeed * elapsed / length;
    const { x, y, yaw } = this.pose;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    this.pose = clampCommander(this.state, this.pose, {
      x: x + distance * (forward * sin + right * cos),
      y: y + distance * (right * sin - forward * cos)
    });
  }

  setHighEffects(high) {
    if (this.renderer.shadowMap.enabled === high) return;
    this.renderer.shadowMap.enabled = this.atmosphere.sun.castShadow = high;
    if (!this.world) return;
    this.world.shadows = high;
    for (const groups of [this.world.fixed, this.world.moving]) {
      for (const group of groups.values()) {
        group.shadows = high;
        if (group.mesh) group.mesh.castShadow = group.mesh.receiveShadow = high;
      }
    }
  }

  draw(state, elapsed, fraction, selected, pointer) {
    if (this.state !== state) {
      this.clear();
      this.state = state;
      this.reset();
      this.world = new CommanderWorld(this.scene, this.renderer.shadowMap.enabled, this.renderer);
      this.entities = new Entities(this.scene);
      this.effects = new Effects(this.scene);
    }
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
    const { x, y, h, yaw, pitch } = this.pose;
    this.camera.position.copy(toWorld(x, y, h + settings.eyeHeight));
    this.camera.rotation.set(pitch, -yaw, 0, 'YXZ');
    this.atmosphere.follow(this.camera.position);
    this.world.update(state, elapsed);
    const high = this.renderer.shadowMap.enabled;
    this.entities.update(state, fraction, selected, high);
    this.effects.update(state, this.entities.tracks, high);
    this.camera.updateMatrixWorld();
    this.target = pointer ? pick(state, this.camera, this.entities.tracks, pointer) : null;
    this.renderer.render(this.scene, this.camera);
    this.frameMs = elapsed * 1000;
  }

  unitHit(id) {
    const track = this.entities?.tracks.get(id);
    return track ? unitHit(track) : null;
  }

  tileHit(x, y, layer) {
    return this.state ? tileHit(this.state, x, y, layer) : null;
  }

  stats() {
    const { memory, programs } = this.renderer.info;
    return { geometries: memory.geometries, textures: memory.textures, programs: programs.length,
      drawCalls: this.renderer.info.render.calls, frameMs: this.frameMs ?? 0 };
  }
}
