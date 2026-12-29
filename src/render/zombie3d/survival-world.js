import * as THREE from '../../../vendor/three/three.module.js';
import { graph, W } from '../../sim/zombie/graph.js';
import { siteDiscovered, visibility } from '../../sim/zombie/fog.js';
import { propBase } from './scenery.js';
import {
  buildingSign, flashlightRig, smokeMaterial, smokePuff, sosSheet, survivorFlag, USE_COLORS
} from './survival-art.js';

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

// Props are retained across terrain rebuilds. Their visibility and the anchor
// height are sampled from the current graph, including after a change of HQ.
export class SurvivalWorld {
  constructor(scene, state) {
    this.root = new THREE.Group();
    scene.add(this.root);
    this.puff = new THREE.Object3D();
    this.box = new THREE.BoxGeometry();
    this.materials = new Map();
    this.counts = {};
    const z = state.zombie;
    const sites = [...z.sites, z.standbySite.site];
    this.sites = sites.map(site => this.buildSite(site, z.candidates.find(c => c.id === site.building)));
    this.clues = z.survivors.map(group => this.buildClue(group, sites.find(s => s.building === group.buildingId)));
    this.caches = z.caches.map(cache => this.buildCache(cache));
    this.entrances = [];
  }

  block(parent, color, x, y, z, width, height, depth) {
    if (!this.materials.has(color)) this.materials.set(color, new THREE.MeshLambertMaterial({ color }));
    const mesh = new THREE.Mesh(this.box, this.materials.get(color));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    parent.add(mesh);
  }

  buildSite(site, candidate) {
    const group = new THREE.Group();
    this.root.add(group);
    const sign = buildingSign(site.use);
    sign.position.set(0, 1.65, 1.59);
    group.add(sign);
    if (!candidate) return { site, group };
    const accent = USE_COLORS[site.use];
    // A painted roof access hatch and matching door frame.
    const hatch = new THREE.Group();
    group.add(hatch);
    this.block(hatch, 0x363c3e, 0, .025, 1, .81, .05, .78);
    this.block(hatch, 0x697176, 0, .054, 1, .72, .012, .68);
    for (const side of [-1, 1]) {
      this.block(hatch, accent, side * .34, .066, 1, .04, .016, .68);
      this.block(group, accent, side * .36, .56, 1.57, .055, 1.12, .06);
    }
    this.block(hatch, 0x292d2d, 0, .085, 1.22, .18, .045, .045);
    this.block(group, 0x2d3433, 0, .56, 1.55, .67, 1.12, .055);
    this.block(group, accent, 0, 1.14, 1.57, .77, .055, .06);
    return { site, group, candidate, hatch };
  }

  buildClue(survivor, site) {
    const prop = new THREE.Group();
    const dx = (survivor.x - site.x - 1.5) / 2, dz = (survivor.y - site.y - 1.5) / 2;
    const yaw = Math.atan2(dx, dz);
    this.root.add(prop);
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
    } else if (survivor.clue === 'flashlight') {
      clue.lamp = flashlightRig();
      prop.position.set(site.x + 1.5 + dx * 1.57, .85, site.y + 1.5 + dz * 1.57);
      prop.rotation.y = yaw;
      this.block(prop, 0x273539, 0, .2, -.01, .55, .4, .04);
      prop.add(clue.lamp.group);
    } else {
      clue.smoke = new THREE.InstancedMesh(smokePuff(), smokeMaterial(), 8);
      clue.smoke.frustumCulled = false;
      prop.add(clue.smoke);
    }
    return clue;
  }

  buildCache(cache) {
    const group = new THREE.Group();
    this.root.add(group);
    group.position.set(cache.x + .5, 0, cache.y + .5);
    this.block(group, 0x795b3b, 0, .18, 0, .52, .36, .44);
    this.block(group, cache.resource === 'food' ? 0x90b06e : 0xe6a04a, 0, .37, 0, .54, .045, .46);
    for (const x of [-.17, .17]) this.block(group, 0x333a39, x, .2, 0, .04, .4, .47);
    return { cache, group };
  }

  updateEntrances(z) {
    for (const entry of z.hq.entrances) {
      let frame = this.entrances[entry.index];
      if (!frame) {
        frame = new THREE.Group();
        this.root.add(frame);
        this.entrances.push(frame);
        this.block(frame, 0x313332, 0, .56, 0, .66, 1.12, .05);
        this.block(frame, 0xe0a546, 0, 1.17, .03, .45, .06, .06);
        this.block(frame, 0x8aab74, 0, 1.17, .03, .45, .06, .06);
      }
      const dx = entry.x - z.keep.x - 1, dz = entry.y - z.keep.y - 1;
      frame.visible = true;
      frame.position.set(entry.x + .5 - dx * .2, 0, entry.y + .5 - dz * .2);
      frame.rotation.y = Math.atan2(dx, dz);
      frame.children[1].visible = !entry.secured;
      frame.children[2].visible = entry.secured;
    }
    for (let i = z.hq.entrances.length; i < this.entrances.length; i++) this.entrances[i].visible = false;
  }

  update(state, time) {
    const nav = graph(state), counts = this.counts;
    this.updateEntrances(state.zombie);
    counts.candidates = counts.caches = counts.sos = counts.flashlights = counts.litFlashlights = counts.smoke = 0;
    for (const { site, group, candidate, hatch } of this.sites) {
      const height = nav.deckHeight[(site.y + 1) * W + site.x + 1];
      group.visible = height > 0 && siteDiscovered(state, site);
      if (!group.visible) continue;
      group.position.set(site.x + 1.5, 0, site.y + 1.5);
      if (candidate) {
        hatch.position.y = height;
        counts.candidates++;
      }
    }
    for (const { cache, group } of this.caches) {
      group.visible = cache.amount > 0 && (cache.seen || state.zombie.debug?.fogOff) &&
        visibility(state, cache.x, cache.y) > 0;
      if (group.visible) {
        group.position.y = propBase(state, cache.y * W + cache.x);
        counts.caches++;
      }
    }
    for (const { survivor, site, prop, flag, smoke, lamp } of this.clues) {
      const h = nav.deckHeight[(site.y + 1) * W + site.x + 1];
      prop.visible = h > 0 && siteDiscovered(state, site) &&
        ['hidden', 'spotted', 'contacted'].includes(survivor.state);
      flag.visible = prop.visible && survivor.state === 'contacted';
      if (flag.visible) flag.position.y = propBase(state, survivor.node);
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
      prop.position.set(site.x + 1.5, h + .025, site.y + 1.5);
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
    this.box.dispose();
    for (const mat of this.materials.values()) mat.dispose();
    for (const { smoke, lamp } of this.clues) {
      smoke?.dispose();
      lamp?.dispose();
    }
  }
}
