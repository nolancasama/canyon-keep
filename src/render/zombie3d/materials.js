import * as THREE from '../../../vendor/three/three.module.js';

/*
 * Surface materials for Commander Mode (Claude-authored art).
 *
 * Every static piece is an instanced unit box or cylinder scaled into shape,
 * so ordinary UVs would stretch. Instead each surface kind samples a small
 * procedural detail texture in world space (triplanar): stone courses stay
 * 0.2 units high on a 3.5-unit keep and on a 0.55-unit half wall alike. The
 * texture is a multiplier around 0.5 (x2 in the shader), so the instance
 * colour chosen by the builders stays the surface's average colour.
 *
 * Builders mark a colour with a kind: surface('masonry', 0x898b80). A plain
 * number is the 'plain' kind (a light grime that keeps flat faces from
 * reading as untextured plastic).
 */

export const KINDS = ['plain', 'masonry', 'concrete', 'asphalt', 'timber', 'metal', 'soil', 'rubble', 'roof', 'facade'];
export const surface = (kind, hex) => ({ kind, hex });

const SIZE = 256;
let textures = null;

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvas() {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  return [c, c.getContext('2d')];
}

// Soft value noise baked into the canvas so every kind has some grain.
function grain(ctx, random, amount, blobs = 900, size = [2, 10]) {
  for (let i = 0; i < blobs; i++) {
    const v = Math.floor(128 + (random() - 0.5) * 2 * amount);
    ctx.fillStyle = `rgba(${v},${v},${v},${0.04 + random() * 0.08})`;
    const r = size[0] + random() * (size[1] - size[0]);
    const x = random() * SIZE, y = random() * SIZE;
    for (const [dx, dy] of [[0, 0], [SIZE, 0], [-SIZE, 0], [0, SIZE], [0, -SIZE]]) {
      ctx.beginPath(); ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function stains(ctx, random, count, dark = 70) {
  for (let i = 0; i < count; i++) {
    const x = random() * SIZE, w = 3 + random() * 14, h = 30 + random() * 120, y = random() * SIZE;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, `rgba(${dark},${dark - 6},${dark - 12},0.28)`);
    g.addColorStop(1, `rgba(${dark},${dark},${dark},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    if (y + h > SIZE) ctx.fillRect(x, y - SIZE, w, h);
  }
}

const painters = {
  plain(ctx, random) {
    ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, SIZE, SIZE);
    grain(ctx, random, 22, 700, [3, 16]);
    stains(ctx, random, 6, 96);
  },
  // Rough-dressed stone: 3 blocks per unit, 5 courses per unit, staggered.
  masonry(ctx, random) {
    ctx.fillStyle = '#4c4a46'; ctx.fillRect(0, 0, SIZE, SIZE);
    const rows = 5, cols = 3, rh = SIZE / rows, cw = SIZE / cols;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * cw / 2;
      for (let c = -1; c <= cols; c++) {
        const x = c * cw + offset, v = 112 + Math.floor((random() - 0.5) * 46);
        const warm = Math.floor((random() - 0.5) * 12);
        ctx.fillStyle = `rgb(${v + warm},${v},${v - warm})`;
        ctx.fillRect(x + 2, r * rh + 2, cw - 4, rh - 4);
        // Chipped arrises: a lighter top edge, darker bottom edge.
        ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x + 2, r * rh + 2, cw - 4, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.14)'; ctx.fillRect(x + 2, r * rh + rh - 6, cw - 4, 4);
      }
    }
    grain(ctx, random, 26, 1300, [1, 5]);
    stains(ctx, random, 10, 60);
  },
  concrete(ctx, random) {
    ctx.fillStyle = '#868482'; ctx.fillRect(0, 0, SIZE, SIZE);
    grain(ctx, random, 18, 1200, [1, 6]);
    ctx.strokeStyle = 'rgba(40,40,40,0.45)'; ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, SIZE - 2, SIZE - 2);
    for (let i = 0; i < 5; i++) { // hairline cracks
      ctx.beginPath(); let x = random() * SIZE, y = random() * SIZE; ctx.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += (random() - 0.5) * 50; y += (random() - 0.5) * 50; ctx.lineTo(x, y); }
      ctx.lineWidth = 1; ctx.stroke();
    }
    stains(ctx, random, 12, 70);
  },
  asphalt(ctx, random) {
    ctx.fillStyle = '#7c7c7c'; ctx.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 5000; i++) {
      const v = 100 + Math.floor(random() * 60);
      ctx.fillStyle = `rgb(${v},${v},${v})`; ctx.fillRect(random() * SIZE, random() * SIZE, 1.5, 1.5);
    }
    grain(ctx, random, 30, 260, [8, 30]);
    ctx.strokeStyle = 'rgba(20,20,20,0.5)';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); let x = random() * SIZE, y = random() * SIZE; ctx.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (random() - 0.5) * 40; y += (random() - 0.5) * 40; ctx.lineTo(x, y); }
      ctx.lineWidth = 1.5; ctx.stroke();
    }
  },
  // Weathered planks, 5 per unit, with grain lines and nail heads.
  timber(ctx, random) {
    const n = 5, w = SIZE / n;
    for (let i = 0; i < n; i++) {
      const v = 112 + Math.floor((random() - 0.5) * 44);
      ctx.fillStyle = `rgb(${v + 6},${v},${v - 8})`; ctx.fillRect(0, i * w, SIZE, w);
      ctx.strokeStyle = 'rgba(40,30,20,0.25)'; ctx.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const y = i * w + 4 + random() * (w - 8);
        ctx.beginPath(); ctx.moveTo(0, y);
        ctx.bezierCurveTo(SIZE * 0.3, y + (random() - 0.5) * 6, SIZE * 0.7, y + (random() - 0.5) * 6, SIZE, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(20,15,10,0.6)'; ctx.fillRect(0, i * w, SIZE, 2);
      ctx.fillStyle = 'rgba(30,30,30,0.7)';
      for (const x of [16, SIZE / 2 + 16]) { ctx.fillRect(x, i * w + 8, 3, 3); ctx.fillRect(x, i * w + w - 11, 3, 3); }
    }
    grain(ctx, random, 16, 400, [2, 8]);
  },
  metal(ctx, random) {
    ctx.fillStyle = '#7a7a7a'; ctx.fillRect(0, 0, SIZE, SIZE);
    grain(ctx, random, 30, 600, [3, 14]);
    for (let i = 0; i < 40; i++) { // rust blooms
      const x = random() * SIZE, y = random() * SIZE, r = 4 + random() * 18;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(150,80,40,0.5)'); g.addColorStop(1, 'rgba(150,80,40,0)');
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    stains(ctx, random, 16, 90);
  },
  soil(ctx, random) {
    ctx.fillStyle = '#7e7a74'; ctx.fillRect(0, 0, SIZE, SIZE);
    grain(ctx, random, 36, 1600, [1, 7]);
    for (let i = 0; i < 260; i++) { // pebbles
      const v = 130 + Math.floor(random() * 50);
      ctx.fillStyle = `rgba(${v},${v},${v - 6},0.7)`;
      ctx.beginPath(); ctx.ellipse(random() * SIZE, random() * SIZE, 1 + random() * 3, 1 + random() * 2, random() * 3, 0, Math.PI * 2); ctx.fill();
    }
  },
  rubble(ctx, random) {
    ctx.fillStyle = '#6e6c68'; ctx.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 380; i++) { // broken fragments
      const v = 90 + Math.floor(random() * 90), warm = random() < 0.2 ? 24 : 0;
      ctx.fillStyle = `rgb(${v + warm},${v},${v - warm})`;
      ctx.beginPath();
      const x = random() * SIZE, y = random() * SIZE, r = 3 + random() * 11;
      for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2 + random(); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,20,20,0.35)'; ctx.stroke();
    }
  },
  // Ruined office facade: 2 units square, 4 bays, 3 floors. Gutted windows
  // are black, a few keep grey glass, a few are boarded.
  facade(ctx, random) {
    ctx.fillStyle = '#8a8884'; ctx.fillRect(0, 0, SIZE, SIZE);
    grain(ctx, random, 20, 900, [1, 6]);
    const bays = 4, floors = 3, bw = SIZE / bays, fh = SIZE / floors;
    for (let f = 0; f < floors; f++) {
      ctx.fillStyle = 'rgba(60,60,60,0.35)'; ctx.fillRect(0, f * fh + fh - 8, SIZE, 5);
      for (let b = 0; b < bays; b++) {
        const r = random(), x = b * bw + bw * 0.18, y = f * fh + fh * 0.2, w = bw * 0.64, h = fh * 0.52;
        ctx.fillStyle = r < 0.62 ? '#141414' : r < 0.8 ? '#4e5558' : '#7a6248';
        ctx.fillRect(x, y, w, h);
        if (r >= 0.8) { ctx.fillStyle = 'rgba(30,20,10,0.5)'; for (let k = 1; k < 4; k++) ctx.fillRect(x, y + k * h / 4, w, 2); }
        ctx.fillStyle = 'rgba(200,200,200,0.18)'; ctx.fillRect(x - 2, y + h, w + 4, 3);
      }
    }
    stains(ctx, random, 18, 50);
  },
  // Roof flagstones: large square slabs, 2 per unit.
  roof(ctx, random) {
    ctx.fillStyle = '#4d4b47'; ctx.fillRect(0, 0, SIZE, SIZE);
    const n = 2, s = SIZE / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const v = 116 + Math.floor((random() - 0.5) * 34);
      ctx.fillStyle = `rgb(${v},${v},${v - 4})`; ctx.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
    }
    grain(ctx, random, 24, 1100, [1, 6]);
    stains(ctx, random, 8, 70);
  }
};

function makeTextures(renderer) {
  const anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() ?? 1);
  const out = {};
  const painted = typeof document !== 'undefined';
  KINDS.forEach((kind, i) => {
    let t;
    if (painted) {
      const [c, ctx] = canvas();
      painters[kind](ctx, rng(1013 + i * 7919));
      t = new THREE.CanvasTexture(c);
    } else {
      // Headless (Node tests): a neutral multiplier keeps geometry testable.
      t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
      t.needsUpdate = true;
    }
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.NoColorSpace; // a linear multiplier, not a colour
    t.anisotropy = anisotropy;
    out[kind] = t;
  });
  return out;
}

// World-space units per texture repeat for each kind.
const SCALE = { plain: 0.5, masonry: 1, concrete: 0.5, asphalt: 0.5, timber: 1, metal: 0.7, soil: 0.6, rubble: 0.8, roof: 1, facade: 2 };
// How strongly the detail shows; plain grime is subtle.
const STRENGTH = { plain: 0.55, masonry: 1, concrete: 0.75, asphalt: 0.9, timber: 0.9, metal: 0.8, soil: 0.9, rubble: 1, roof: 0.9, facade: 1 };

export function surfaceMaterial(kind, opacity, renderer) {
  textures ??= makeTextures(renderer);
  const material = new THREE.MeshLambertMaterial({ opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
  const map = textures[kind] ?? textures.plain;
  material.onBeforeCompile = shader => {
    shader.uniforms.tpMap = { value: map };
    shader.uniforms.tpScale = { value: 1 / (SCALE[kind] ?? 1) };
    shader.uniforms.tpStrength = { value: STRENGTH[kind] ?? 1 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpNormal;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 tpWorld = vec4(transformed, 1.0);
        vec3 tpN = objectNormal;
        #ifdef USE_INSTANCING
          tpWorld = instanceMatrix * tpWorld;
          tpN = mat3(instanceMatrix) * tpN;
        #endif
        vTpPos = (modelMatrix * tpWorld).xyz;
        vTpNormal = normalize(mat3(modelMatrix) * tpN);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tpMap;\nuniform float tpScale;\nuniform float tpStrength;\nvarying vec3 vTpPos;\nvarying vec3 vTpNormal;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 w = pow(abs(normalize(vTpNormal)), vec3(4.0));
          w /= (w.x + w.y + w.z);
          vec3 p = vTpPos * tpScale;
          vec3 detail = texture2D(tpMap, vec2(p.z, -p.y)).rgb * w.x
                      #ifdef TP_SIDES_ONLY
                      + vec3(0.42) * w.y
                      #else
                      + texture2D(tpMap, p.xz).rgb * w.y
                      #endif
                      + texture2D(tpMap, vec2(p.x, -p.y)).rgb * w.z;
          diffuseColor.rgb *= mix(vec3(1.0), detail * 2.0, tpStrength);
        }`);
  };
  if (kind === 'facade') material.defines = { TP_SIDES_ONLY: '' };
  // Distinct programs per kind are compiled once and shared by every chunk.
  material.customProgramCacheKey = () => `surface-${kind}`;
  return material;
}

export function disposeSurfaceTextures() {
  if (!textures) return;
  for (const t of Object.values(textures)) t.dispose();
  textures = null;
}
