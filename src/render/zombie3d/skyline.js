import * as THREE from '../../../vendor/three/three.module.js';
import { W } from '../../sim/zombie/graph.js';
import { surfaceMaterial } from './materials.js';

/*
 * The dead city beyond the map edge (Claude-authored art). Pure scenery: it
 * is outside every simulation tile, carries no gameplay information and is
 * never fog-dimmed, but the haze swallows it with distance. Blocks continue
 * an 8-tile street grid so the map's own streets appear to run on into it.
 * Seeded by the campaign's terrain seed so a campaign's skyline is stable.
 */

const BLOCK = 8, STREET = 2, RING = 28;

function rng(seed) {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export class Skyline {
  constructor(scene, state, renderer) {
    this.scene = scene;
    this.geometry = new THREE.BoxGeometry();
    this.ground = new THREE.PlaneGeometry(1, 1);
    this.materials = [surfaceMaterial('facade', 1, renderer), surfaceMaterial('concrete', 1, renderer), surfaceMaterial('rubble', 1, renderer)];
    const random = rng(state.zombie.terrainSeed ?? state.zombie.settlementSeed ?? 7);
    const facades = [], slabs = [], heaps = [];
    const lo = -RING, hi = W + RING;
    for (let bx = lo; bx < hi; bx += BLOCK) for (let bz = lo; bz < hi; bz += BLOCK) {
      // Only blocks wholly outside the playable map.
      if (bx + BLOCK > -1 && bx < W + 1 && bz + BLOCK > -1 && bz < W + 1) continue;
      const edge = Math.max(-bx - BLOCK, bx - W, -bz - BLOCK, bz - W, 0);
      const lots = random() < 0.5 ? 1 : 2;
      for (let i = 0; i < lots; i++) for (let j = 0; j < lots; j++) {
        const size = (BLOCK - STREET) / lots;
        const x = bx + STREET / 2 + (i + 0.5) * size, z = bz + STREET / 2 + (j + 0.5) * size;
        const w = size * (0.72 + random() * 0.25), d = size * (0.72 + random() * 0.25);
        // Taller toward the outer ring; a few towers dominate the horizon.
        let h = 2 + random() * (3 + edge * 0.35);
        if (random() < 0.08) h += 8 + random() * 10;
        if (random() < 0.12) { heaps.push([x, z, w * 1.1, 0.6 + random() * 1.4, d * 1.1, random()]); continue; }
        const lean = random() < 0.1 ? (random() - 0.5) * 0.12 : 0;
        const tone = 0.75 + random() * 0.35;
        facades.push([x, h / 2, z, w, h, d, lean, tone]);
        // Broken crowns: a shorter, narrower stump off one corner.
        if (random() < 0.55) {
          const sw = w * (0.3 + random() * 0.4), sd = d * (0.3 + random() * 0.4), sh = 0.6 + random() * 2.5;
          facades.push([x + (random() - 0.5) * (w - sw), h + sh / 2, z + (random() - 0.5) * (d - sd), sw, sh, sd, lean, tone * 0.95]);
        }
        // Collapsed floors spilling into the street.
        if (random() < 0.4) slabs.push([x + (random() - 0.5) * w, 0.15, z + (random() - 0.5) * d, w * 0.5, 0.3, d * 0.4, random() * 3, tone]);
      }
    }
    const t = new THREE.Object3D(), c = new THREE.Color();
    const mesh = (list, material, build) => {
      const m = new THREE.InstancedMesh(this.geometry, material, Math.max(1, list.length));
      list.forEach((item, i) => { build(item); t.updateMatrix(); m.setMatrixAt(i, t.matrix); m.setColorAt(i, c); });
      m.count = list.length;
      m.computeBoundingSphere();
      m.castShadow = false; m.receiveShadow = true;
      return m;
    };
    this.meshes = [
      mesh(facades, this.materials[0], ([x, y, z, w, h, d, lean, tone]) => {
        t.position.set(x, y, z); t.rotation.set(lean, 0, lean * 0.5); t.scale.set(w, h, d);
        c.setHex(0x8d8a83).multiplyScalar(tone);
      }),
      mesh(slabs, this.materials[1], ([x, y, z, w, h, d, yaw, tone]) => {
        t.position.set(x, y, z); t.rotation.set(0.25, yaw, 0.1); t.scale.set(w, h, d);
        c.setHex(0x7c7a73).multiplyScalar(tone);
      }),
      mesh(heaps, this.materials[2], ([x, z, w, h, d, yaw]) => {
        t.position.set(x, h / 2 - 0.2, z); t.rotation.set(0, yaw, 0); t.scale.set(w, h, d);
        c.setHex(0x6e6a60);
      })
    ];
    // Ground beyond the map: dusty rubble flats under the haze.
    const flatMaterial = surfaceMaterial('soil', 1, renderer);
    flatMaterial.color.setHex(0x5d594f);
    this.materials.push(flatMaterial);
    this.flat = new THREE.Mesh(this.ground, flatMaterial);
    this.flat.rotation.x = -Math.PI / 2;
    this.flat.scale.set(W + RING * 2 + 60, W + RING * 2 + 60, 1);
    this.flat.position.set(W / 2, -0.115, W / 2);
    this.flat.receiveShadow = true;
    for (const object of [this.flat, ...this.meshes]) object.userData.skyline = true;
    scene.add(this.flat, ...this.meshes);
  }

  dispose() {
    this.scene.remove(this.flat, ...this.meshes);
    for (const m of this.meshes) m.dispose();
    this.geometry.dispose();
    this.ground.dispose();
    for (const m of this.materials) m.dispose();
  }
}
