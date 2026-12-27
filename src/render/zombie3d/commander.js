import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { commanderSpawn, clampCommander, toWorld } from './space.js';
import { World } from './world.js';
import { Atmosphere } from './atmosphere.js';

const settings = CONFIG.zombie.commander;
const pitchLimit = 85 * Math.PI / 180;

export class CommanderRenderer {
  constructor(canvas, { shadows = true } = {}) {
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

  draw(state, elapsed) {
    if (this.state !== state) {
      this.clear();
      this.state = state;
      this.reset();
      this.world = new World(this.scene, this.renderer.shadowMap.enabled, this.renderer);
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
    this.renderer.render(this.scene, this.camera);
  }

  stats() {
    const { memory, programs } = this.renderer.info;
    return { geometries: memory.geometries, textures: memory.textures, programs: programs.length };
  }
}
