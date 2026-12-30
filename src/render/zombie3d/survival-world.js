import * as THREE from '../../../vendor/three/three.module.js';
import { styles } from './city-exteriors.js';
import { visibility } from '../../sim/zombie/fog.js';
import { surfaceHeight } from '../../sim/zombie/graph.js';
import { CityInteriors } from './city-interiors.js';
import { propBase } from './scenery.js';
import { CONFIG } from '../../config.js';
import {
  flashlightRig, smokeMaterial, smokePuff, sosSheet, survivorFlag
} from './survival-art.js';

const storeyHeight = CONFIG.zombie.keepHeight / 3;

// A Tactical round trip disposes the world but keeps the same notice object.
const playedDemolitions = new WeakSet();

// International Morse SOS (... --- ...): unit 0.18 s, then a word gap.
const MORSE = [1,1,1,1,1,3, 3,1,3,1,3,3, 1,1,1,1,1,7].map(units => units * .18);
const MORSE_CYCLE = MORSE.reduce((a, b) => a + b, 0);
// Even entries are lamp-on spans, odd entries the gaps after them.
function morseOn(time) {
  let t = ((time % MORSE_CYCLE) + MORSE_CYCLE) % MORSE_CYCLE;
  for (let i = 0; i < MORSE.length; i++) {
    if (t < MORSE[i]) return i % 2 === 0;
    t -= MORSE[i];
  }
  return false;
}

export class SurvivalWorld {
  constructor(scene, state, streamed) {
    this.root = new THREE.Group();
    scene.add(this.root);
    this.puff = new THREE.Object3D();
    this.interiors = new CityInteriors(scene, streamed);
    this.dust = new Map();
    this.counts = {};
    const z = state.zombie;
    this.clues = z.survivors.map(group => this.buildClue(group, z.city.buildings[group.buildingId - 1]));
  }

  buildClue(survivor, site) {
    const prop = new THREE.Group();
    this.root.add(prop);
    // SPEC §21.4: a group upstairs signals from a window of its own storey.
    const level = survivor.layer ?? 0, storeyIndex = level > 1 ? level - 1 : 0;
    const windows = (site.storeys?.[storeyIndex] ?? site.layout)?.windows ?? [];
    const distance = w => Math.hypot(w.x + .5 - survivor.x, w.y + .5 - survivor.y);
    const window = windows.reduce((best, w) => !best || distance(w) < distance(best) ? w : best, null);
    const [dx, dz] = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[window?.side ?? site.facing];
    const yaw = Math.atan2(dx, dz);
    const flag = survivorFlag();
    flag.position.set(survivor.x + dz * .37, 0, survivor.y - dx * .37);
    flag.rotation.y = yaw;
    this.root.add(flag);
    const clue = { survivor, site, prop, flag };
    if (survivor.clue === 'SOS') {
      const sheet = sosSheet();
      sheet.scale.setScalar(2.5);
      sheet.rotation.y = yaw;
      prop.add(sheet);
    } else if (survivor.clue === 'flashlight' && window) {
      clue.lamp = flashlightRig();
      const sill = styles[site.archetype].sill;
      prop.position.set(window.x + .5 + dx * .53 + dz * .16, storeyIndex * storeyHeight + sill + .03,
        window.y + .5 + dz * .53 - dx * .16);
      prop.rotation.y = yaw;
      prop.add(clue.lamp.group);
    } else {
      clue.smoke = new THREE.InstancedMesh(smokePuff(), smokeMaterial(), 8);
      clue.smoke.frustumCulled = false;
      prop.add(clue.smoke);
    }
    return clue;
  }

  updateDust(state) {
    const notice = state.zombie.survivalNotice;
    if (notice?.kind === 'demolished' && !playedDemolitions.has(notice)) {
      playedDemolitions.add(notice);
      const mesh = new THREE.InstancedMesh(smokePuff(), smokeMaterial(), 24);
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.dust.set(notice, mesh);
    }
    for (const [event, mesh] of this.dust) {
      const age = (state.time - event.time) / 1.6;
      if (age < 0 || age >= 1) {
        mesh.removeFromParent();
        mesh.dispose();
        this.dust.delete(event);
        continue;
      }
      // Two staggered banks billow from the footprint and thin as they rise.
      for (let i = 0; i < mesh.count; i++) {
        const angle = i * 2.4;
        const radius = (i % 2 ? .44 : .24) + .17 * age;
        const puff = this.puff;
        puff.position.set(
          event.x + event.w * (.5 + radius * Math.cos(angle)),
          .3 + age * (1.1 + (i % 5) * .34),
          event.y + event.h * (.5 + radius * Math.sin(angle))
        );
        puff.scale.setScalar((3 + 6 * Math.sin(age * Math.PI)) * (1 - age));
        puff.updateMatrix();
        mesh.setMatrixAt(i, puff.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.counts.dustIds = [...this.dust.keys()].map(event => event.id);
  }

  update(state, time) {
    const z = state.zombie, counts = this.counts;
    this.updateDust(state);
    this.interiors.update(z);
    counts.interiorIds = [...this.interiors.streamed];
    counts.interiors = counts.interiorIds.length;
    counts.exteriors = z.city.buildings.filter(b => !b.demolished).length;
    counts.candidates = z.candidates.length;
    counts.caches = z.caches.filter(cache => cache.amount && (cache.seen || z.debug?.fogOff) &&
      visibility(state, cache.x, cache.y, cache.layer ?? 0) &&
      this.interiors.streamed.storeys.has(`${cache.buildingId}:${Math.max(0, (cache.layer ?? 0) - 1)}`)).length;
    counts.sos = counts.flashlights = counts.litFlashlights = counts.smoke = 0;
    for (const { survivor, site, prop, flag, smoke, lamp } of this.clues) {
      prop.visible = ['spotted', 'contacted'].includes(survivor.state);
      flag.visible = survivor.state === 'contacted' && visibility(state, survivor.x, survivor.y, survivor.layer ?? 0) > 0;
      if (flag.visible) flag.position.y = propBase(state, survivor.node) + surfaceHeight(state, survivor.node);
      if (!prop.visible) continue;
      if (lamp) {
        // Morse SOS, offset per group so two lamps never blink in step.
        const on = morseOn(time + survivor.id * 1.7);
        lamp.beam.visible = on;
        lamp.lens.material.color.setHex(on ? 0xfff6d8 : 0x6a6456);
        lamp.beam.material.opacity = .5;
        counts.flashlights++;
        if (on) counts.litFlashlights++;
        continue;
      }
      prop.position.set(survivor.x, site.height + .025, survivor.y);
      if (!smoke) {
        counts.sos++;
        continue;
      }
      counts.smoke++;
      for (let i = 0; i < smoke.count; i++) {
        const age = (time * .28 + i / smoke.count) % 1;
        const puff = this.puff;
        puff.position.set(age * .7, age * 2.3, .08 * Math.sin(age * 10));
        puff.scale.setScalar((.6 + age * 1.6) * (1 - age));
        puff.updateMatrix();
        smoke.setMatrixAt(i, puff.matrix);
      }
      smoke.instanceMatrix.needsUpdate = true;
    }
    counts.clues = counts.sos + counts.flashlights + counts.smoke;
  }

  dispose() {
    this.root.removeFromParent();
    this.interiors.dispose();
    for (const mesh of this.dust.values()) mesh.dispose();
    for (const { smoke, lamp } of this.clues) {
      smoke?.dispose();
      lamp?.dispose();
    }
  }
}
