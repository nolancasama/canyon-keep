import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { graph } from '../../sim/zombie/graph.js';
import { commanderSpawn, walkCommander, useCommanderAccess, toWorld } from './space.js';
import { CommanderWorld } from './commander-world.js';
import { Atmosphere } from './atmosphere.js';
import { Entities } from './entities.js';
import { Effects } from './effects.js';
import { pick, tileHit, unitHit } from './picking.js';
import { buildViewmodel, poseViewmodel, disposeSurvivalArt } from './survival-art.js';
import { interpolatePlayer } from '../../ui/zombie-survival-view.js';

const settings = CONFIG.zombie.commander;
const pitchLimit = 85 * Math.PI / 180;
const melee = CONFIG.zombie.survival.player.melee;
const visibleSwing = .5;
const CLASSIC_HAZE = .034, SURVIVAL_HAZE = .016;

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
    if (this.viewmodel) disposeSurvivalArt();
    this.viewmodel = this.overlay = this.overlayCamera = null;
    this.previousPlayer = this.playerSample = null;
    this.swingPhase = null;
    this.entities = this.effects = null;
    this.target = null;
    this.world = null;
    this.pose = null;
    this.nav = null;
    this.state = null;
  }

  access(returnHome) {
    if (this.pose) this.pose = useCommanderAccess(this.state, this.pose, returnHome);
  }

  look(dx, dy, sensitivity) {
    if (!this.pose || this.pose.transition) return;
    const rate = settings.lookSensitivity * sensitivity;
    this.pose.yaw += dx * rate;
    this.pose.pitch = THREE.MathUtils.clamp(this.pose.pitch - dy * rate, -pitchLimit, pitchLimit);
  }

  samplePlayer(state, fraction) {
    const p = state.zombie.player;
    const last = this.playerSample;
    if (last?.tick !== state.tick || last.x !== p.x || last.y !== p.y || last.h !== p.h) {
      this.previousPlayer = last?.tick === state.tick - 1 ? last : null;
      this.playerSample = { tick: state.tick, x: p.x, y: p.y, h: p.h, layer: p.layer };
    }
    this.pose = interpolatePlayer(this.previousPlayer, p, fraction);
  }

  drawViewmodel(state) {
    if (!this.viewmodel) {
      this.viewmodel = buildViewmodel();
      this.overlay = new THREE.Scene();
      this.overlayCamera = new THREE.PerspectiveCamera();
      const light = new THREE.DirectionalLight(0xfff4dd, 1.8);
      light.position.set(-1, 2, 1);
      this.overlay.add(this.viewmodel.group, new THREE.HemisphereLight(0xfff9eb, 0x95816d, 1.6), light);
    }
    const p = state.zombie.player;
    this.swingPhase = p.swing && p.swing.elapsed <= visibleSwing ? p.swing.elapsed / visibleSwing : null;
    const prev = this.previousPlayer;
    poseViewmodel(this.viewmodel, {
      time: state.time, swing: this.swingPhase, weak: p.swing?.damage < melee.damage,
      moving: prev && !p.transition && (prev.x !== p.x || prev.y !== p.y) ? 1 : 0,
      sprint: p.sprinting, work: !!p.work, down: !p.alive,
      hurt: Math.max(0, 1 - (state.time - (p.hurt?.time ?? -Infinity)) / .5)
    });
    this.overlayCamera.projectionMatrix.copy(this.camera.projectionMatrix);
    this.overlayCamera.projectionMatrixInverse.copy(this.camera.projectionMatrixInverse);
    this.renderer.autoClear = false;
    try {
      this.renderer.clearDepth();
      this.renderer.render(this.overlay, this.overlayCamera);
    } finally {
      this.renderer.autoClear = true;
    }
  }

  walk(keys, elapsed) {
    if (!this.pose) return;
    this.pose = walkCommander(this.state, this.pose, keys, elapsed, this.nav);
    this.nav = graph(this.state);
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
      if (!state.zombie.player) this.pose = commanderSpawn(state);
      this.nav = graph(state);
      // SPEC §19.1: Survival's city stays recognisable to its far side from a
      // roof; Classic keeps its denser haze and shorter far plane.
      const city = !!state.zombie.city;
      this.scene.fog.density = city ? SURVIVAL_HAZE : CLASSIC_HAZE;
      this.camera.far = city ? 130 : 90;
      this.camera.updateProjectionMatrix();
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
    if (state.zombie.player) this.samplePlayer(state, fraction);
    const { x, y, h, yaw, pitch } = this.pose;
    this.camera.position.copy(toWorld(x, y, h + settings.eyeHeight));
    this.camera.rotation.set(pitch, -yaw, 0, 'YXZ');
    this.atmosphere.follow(this.camera.position);
    this.world.update(state, elapsed);
    const high = this.renderer.shadowMap.enabled;
    this.entities.update(state, fraction, selected, high);
    if (this.world.counts) this.world.counts.survivors = this.entities.survivors;
    this.effects.update(state, this.entities.tracks, high);
    this.camera.updateMatrixWorld();
    // Survival uses the simulated interaction target, including edge doors.
    this.target = pointer && !this.pose.transition && !state.zombie.player
      ? pick(state, this.camera, this.entities.tracks, pointer) : null;
    this.renderer.render(this.scene, this.camera);
    if (state.zombie.player) this.drawViewmodel(state);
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
