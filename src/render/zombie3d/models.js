import * as THREE from '../../../vendor/three/three.module.js';

/*
 * Low-poly figures for Commander Mode (Claude-authored art; DESIGN_DECISIONS
 * 2026-12-27). Callers animate, these builders only describe shape.
 *
 * Contract
 * - Figure space: feet at y = 0, facing +z, x to the figure's left. Units are
 *   the simulation's height units (one tile = 1); a standing person is ~0.9.
 * - figureParts(kind) returns a fresh array of parts. Each part has
 *     name     'root' children: 'legL' 'legR' 'torso'; torso children: 'head'
 *              'armL' 'armR'; armR child: 'prop' (when the kind carries one)
 *     parent   the parent part's name, or null for parts on the root
 *     pivot    THREE.Vector3, the joint in the parent's space (for parent null:
 *              figure space). Rotating the part about its pivot is the pose:
 *              rotation.x swings forward (+) / back, rotation.z spreads
 *              sideways, rotation.y twists.
 *     geometry BufferGeometry in the part's own space (origin = its joint),
 *              vertex-coloured, non-indexed, shared: never dispose per figure,
 *              call disposeFigures() once.
 *     tint     true when an instance colour should vary this part (clothing);
 *              others should use white so their baked colours show.
 *   World matrix of a part = figureRoot * T(pivot) * R(pose) for each
 *   ancestor in order, then the part's own T(pivot) * R(pose).
 * - FIGURE_KINDS lists the kinds. propGeometry(name) gives a hand-held tool
 *   for civilians ('shovel', 'pick', 'sack', 'hoe', 'hammer'); attach it as
 *   the armR child at PROP_GRIP.
 * - figurePalette(kind, id) gives deterministic per-unit clothing colours
 *   keyed by part name, for the tinted parts.
 * - figureMaterial() is the one shared material (flat-shaded Lambert,
 *   vertex colours; works with InstancedMesh instance colours).
 * - REST_POSE[kind] gives default joint rotations (zombies hunch and reach).
 */

export const FIGURE_KINDS = ['civilian', 'archer', 'sniper', 'flamer', 'zombie'];
export const FIGURE_HEIGHT = 0.9;
export const PROP_GRIP = new THREE.Vector3(0, -0.27, 0.02);

const color = new THREE.Color();
const cache = new Map();
let material = null;

// A part is built from a handful of shapes, merged and baked with colour.
function shape(geometry, hex, { at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(...scale));
  g.applyMatrix4(m);
  color.setHex(hex);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = color.r; colors[i + 1] = color.g; colors[i + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}

function merge(shapes) {
  let count = 0;
  for (const g of shapes) count += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const data = new Float32Array(count * 3);
    let offset = 0;
    for (const g of shapes) { data.set(g.attributes[name].array, offset); offset += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(data, 3));
  }
  for (const g of shapes) g.dispose();
  out.computeBoundingSphere();
  return out;
}

// Tapered box: a low-poly limb or torso that narrows toward its top/bottom.
function block(w, h, d, hex, opts = {}, taper = 1) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (taper !== 1) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * taper); p.setZ(i, p.getZ(i) * taper); }
  }
  return shape(g, hex, opts);
}
const cyl = (rTop, rBottom, h, hex, opts = {}, sides = 6) => shape(new THREE.CylinderGeometry(rTop, rBottom, h, sides), hex, opts);
const ball = (r, hex, opts = {}) => shape(new THREE.IcosahedronGeometry(r, 0), hex, opts);

const SKIN = 0xc79878, SKIN_DARK = 0x9c6c50, HAIR = 0x3a2e24, BOOT = 0x3a3029;
const ROT = 0x97a27a, ROT_DARK = 0x67705a, GORE = 0x6a2a22;

// Shared skeleton dimensions (figure space, feet at 0).
const HIP = 0.44, LEG = 0.44, TORSO = 0.31, SHOULDER = 0.27, ARM = 0.29;

function leg(pants, boot, { ragged = false } = {}) {
  return merge([
    block(0.105, LEG * 0.62, 0.11, pants, { at: [0, -LEG * 0.31, 0] }, 1.08),
    block(0.09, LEG * 0.3, 0.1, ragged ? ROT_DARK : pants, { at: [0, -LEG * 0.76, 0] }),
    block(0.1, 0.07, 0.17, boot, { at: [0, -LEG + 0.035, 0.03] })
  ]);
}

function arm(sleeve, hand, { bare = false, long = 1 } = {}) {
  const len = ARM * long;
  return merge([
    block(0.08, len * 0.55, 0.085, sleeve, { at: [0, -len * 0.27, 0] }, 1.1),
    block(0.07, len * 0.42, 0.075, bare ? hand : sleeve, { at: [0, -len * 0.72, 0] }),
    block(0.065, 0.07, 0.06, hand, { at: [0, -len - 0.02, 0.005] })
  ]);
}

function head(skin, extras = []) {
  return merge([
    block(0.05, 0.05, 0.05, skin, { at: [0, 0.02, 0] }),
    block(0.12, 0.13, 0.125, skin, { at: [0, 0.1, 0.005] }, 0.92),
    block(0.03, 0.03, 0.02, skin, { at: [0, 0.09, 0.07] }),
    ...extras
  ]);
}

function build(kind) {
  const parts = [];
  const add = (name, parent, pivot, geometry, tint = false) => parts.push({ name, parent, pivot: new THREE.Vector3(...pivot), geometry, tint });
  const torso = (shirt, extras = [], hunch = 0) => merge([
    block(0.2, 0.1, 0.13, shirt, { at: [0, 0.03, 0] }),
    block(0.235, TORSO * 0.72, 0.145, shirt, { at: [0, 0.07 + TORSO * 0.36, hunch * 0.04] }, 1.12),
    block(0.25, 0.06, 0.15, shirt, { at: [0, TORSO - 0.02, hunch * 0.06] }),
    ...extras
  ]);
  const legs = (pants, boot, opts) => {
    add('legL', null, [0.058, HIP, 0], leg(pants, boot, opts), true);
    add('legR', null, [-0.058, HIP, 0], leg(pants, boot, opts), true);
  };
  const arms = (sleeve, hand, opts) => {
    add('armL', 'torso', [0.145, SHOULDER, 0], arm(sleeve, hand, opts), true);
    add('armR', 'torso', [-0.145, SHOULDER, 0], arm(sleeve, hand, opts), true);
  };

  if (kind === 'civilian') {
    add('torso', null, [0, HIP, 0], torso(0xb9ad90, [
      // Work apron and a rolled collar.
      block(0.2, 0.18, 0.02, 0x6d5a44, { at: [0, 0.14, 0.078] }),
      block(0.16, 0.03, 0.15, 0x8d816a, { at: [0, TORSO + 0.005, 0] })
    ]), true);
    add('head', 'torso', [0, TORSO + 0.02, 0], head(SKIN, [
      block(0.13, 0.05, 0.13, HAIR, { at: [0, 0.16, -0.005] }),
      block(0.13, 0.08, 0.03, HAIR, { at: [0, 0.12, -0.06] })
    ]));
    legs(0x6a6656, BOOT);
    arms(0xb9ad90, SKIN);
  } else if (kind === 'zombie') {
    add('torso', null, [0, HIP - 0.02, 0], torso(0x7c7560, [
      // Torn shirt hem, exposed ribs and a wound.
      block(0.07, 0.07, 0.02, ROT_DARK, { at: [0.06, 0.05, 0.075], rot: [0, 0, 0.5] }),
      block(0.06, 0.09, 0.02, ROT_DARK, { at: [-0.07, 0.06, -0.075], rot: [0, 0, -0.4] }),
      block(0.08, 0.03, 0.015, GORE, { at: [0.04, 0.19, 0.08] }),
      block(0.07, 0.02, 0.015, 0xb3a68b, { at: [-0.05, 0.15, 0.08] }),
      block(0.07, 0.02, 0.015, 0xb3a68b, { at: [-0.05, 0.12, 0.08] })
    ], 1), true);
    add('head', 'torso', [0, TORSO, 0.05], head(ROT, [
      block(0.125, 0.03, 0.12, ROT_DARK, { at: [0, 0.165, -0.01] }),
      block(0.04, 0.02, 0.01, 0x1c1a16, { at: [-0.028, 0.115, 0.07] }),
      block(0.04, 0.02, 0.01, 0x1c1a16, { at: [0.028, 0.115, 0.07] }),
      block(0.06, 0.025, 0.012, GORE, { at: [0, 0.055, 0.068] })
    ]));
    add('legL', null, [0.06, HIP - 0.02, 0], leg(0x5d5c4c, 0x463d33, { ragged: true }), true);
    add('legR', null, [-0.06, HIP - 0.02, 0], leg(0x5d5c4c, 0x463d33, { ragged: true }), true);
    add('armL', 'torso', [0.145, SHOULDER - 0.01, 0.03], arm(0x7c7560, ROT, { bare: true, long: 1.12 }), true);
    add('armR', 'torso', [-0.145, SHOULDER - 0.01, 0.03], arm(0x7c7560, ROT, { bare: true, long: 1.12 }), true);
  } else {
    // Soldiers share a padded gambeson and belt; the kit makes the type
    // readable at a distance: hood + bow, cap + long rifle, mask + tank.
    const coat = { archer: 0x6d7a4c, sniper: 0x5c635b, flamer: 0x82694e }[kind];
    const extras = [
      block(0.25, 0.035, 0.155, 0x3a2c20, { at: [0, 0.1, 0] }),
      block(0.03, 0.03, 0.02, 0x9c8b5a, { at: [0, 0.1, 0.08] }),
      block(0.27, 0.05, 0.16, 0x3f3a31, { at: [0, TORSO - 0.015, 0] })
    ];
    if (kind === 'archer') extras.push(
      block(0.06, 0.22, 0.06, 0x5b4630, { at: [0.06, 0.22, -0.1], rot: [0.2, 0, -0.35] }),
      block(0.012, 0.06, 0.012, 0xd9d2bd, { at: [0.1, 0.35, -0.12], rot: [0.2, 0, -0.35] }),
      block(0.012, 0.06, 0.012, 0xd9d2bd, { at: [0.08, 0.36, -0.11], rot: [0.2, 0, -0.35] }));
    if (kind === 'sniper') extras.push(
      block(0.2, 0.07, 0.03, 0x2f332f, { at: [0, 0.18, 0.08] }),
      block(0.05, 0.05, 0.03, 0x6b5a3c, { at: [0.07, 0.18, 0.095] }));
    if (kind === 'flamer') extras.push(
      cyl(0.05, 0.05, 0.26, 0x8a3c2a, { at: [0.055, 0.17, -0.12] }),
      cyl(0.05, 0.05, 0.26, 0x8a3c2a, { at: [-0.055, 0.17, -0.12] }),
      cyl(0.051, 0.051, 0.02, 0x2c2c2a, { at: [0.055, 0.3, -0.12] }),
      block(0.26, 0.2, 0.025, 0x4a3b2c, { at: [0, 0.12, 0.08] }));
    add('torso', null, [0, HIP, 0], torso(coat, extras), true);
    const helmet = {
      archer: [block(0.15, 0.14, 0.15, coat, { at: [0, 0.12, -0.01] }, 0.7), block(0.1, 0.12, 0.04, coat, { at: [0, 0.06, -0.075] })],
      sniper: [block(0.14, 0.04, 0.14, 0x2c302c, { at: [0, 0.17, 0] }), block(0.12, 0.012, 0.07, 0x2c302c, { at: [0, 0.15, 0.08] })],
      flamer: [cyl(0.07, 0.11, 0.05, 0x575b56, { at: [0, 0.165, 0] }, 8), block(0.11, 0.07, 0.03, 0x2a2c2b, { at: [0, 0.08, 0.07] }),
        cyl(0.022, 0.022, 0.02, 0xb7c0a0, { at: [-0.03, 0.115, 0.075], rot: [Math.PI / 2, 0, 0] }),
        cyl(0.022, 0.022, 0.02, 0xb7c0a0, { at: [0.03, 0.115, 0.075], rot: [Math.PI / 2, 0, 0] })]
    }[kind];
    add('head', 'torso', [0, TORSO + 0.02, 0], head(SKIN_DARK, helmet));
    legs(0x5a5649, BOOT);
    arms(coat, SKIN_DARK);
    add('prop', 'armR', PROP_GRIP.toArray(), weapon(kind));
  }
  return parts;
}

// Weapons lie along the arm (hand space -y): hanging, they point at the
// ground; with the arm raised forward (rotation.x ~ -1.45) they aim ahead.
// The bow's limbs run across the arm so an aimed bow stands upright.
function weapon(kind) {
  if (kind === 'archer') {
    const limbs = [];
    for (let i = 0; i < 5; i++) {
      const t = (i - 2) / 2, bend = (1 - t * t) * 0.06;
      limbs.push(block(0.024, 0.024, 0.1, 0x7a5532, { at: [0, -0.02 - bend, t * 0.2], rot: [t * 0.5, 0, 0] }));
    }
    limbs.push(block(0.006, 0.006, 0.43, 0xd8d0b8, { at: [0, 0.03, 0] }));
    return merge(limbs);
  }
  if (kind === 'sniper') return merge([
    block(0.035, 0.46, 0.045, 0x34312c, { at: [0, -0.16, 0] }),
    block(0.04, 0.16, 0.075, 0x6a4c2e, { at: [0, 0.07, -0.02] }),
    cyl(0.016, 0.016, 0.12, 0x232524, { at: [0, -0.1, 0.04] })
  ]);
  return merge([
    block(0.05, 0.2, 0.06, 0x44463f, { at: [0, -0.08, 0] }),
    cyl(0.018, 0.024, 0.18, 0x30312f, { at: [0, -0.27, 0] }),
    block(0.03, 0.02, 0.03, 0xd36a2c, { at: [0, -0.36, 0] })
  ]);
}

const TOOLS = {
  shovel: () => merge([
    cyl(0.012, 0.012, 0.42, 0x7a5a38, { at: [0, 0.02, 0] }),
    block(0.09, 0.11, 0.012, 0x6d7270, { at: [0, -0.24, 0.01] }, 0.8)
  ]),
  pick: () => merge([
    cyl(0.012, 0.012, 0.36, 0x7a5a38, { at: [0, 0.04, 0] }),
    block(0.24, 0.025, 0.025, 0x5d6160, { at: [0, 0.22, 0] }, 1)
  ]),
  hoe: () => merge([
    cyl(0.011, 0.011, 0.44, 0x7a5a38, { at: [0, 0.03, 0] }),
    block(0.012, 0.03, 0.09, 0x5d6160, { at: [0, -0.2, 0.04] })
  ]),
  hammer: () => merge([
    cyl(0.011, 0.011, 0.2, 0x7a5a38, { at: [0, 0.05, 0] }),
    block(0.08, 0.04, 0.04, 0x4c4f4e, { at: [0, 0.15, 0] })
  ]),
  sack: () => merge([
    ball(0.1, 0xa08a62, { at: [0, -0.06, 0.06], scale: [1, 1.15, 0.85] }),
    block(0.03, 0.04, 0.03, 0x7c6a4a, { at: [0, 0.05, 0.05] })
  ])
};

export function figureParts(kind) {
  if (!FIGURE_KINDS.includes(kind)) throw new Error(`Unknown figure kind ${kind}`);
  if (!cache.has(kind)) cache.set(kind, build(kind));
  return cache.get(kind).map(p => ({ ...p, pivot: p.pivot.clone() }));
}

export function propGeometry(name) {
  const key = `tool:${name}`;
  if (!TOOLS[name]) throw new Error(`Unknown tool ${name}`);
  if (!cache.has(key)) cache.set(key, TOOLS[name]());
  return cache.get(key);
}

export const REST_POSE = {
  civilian: {},
  archer: {},
  sniper: {},
  flamer: { armR: { x: -0.5 } },
  zombie: { torso: { x: 0.38 }, head: { x: -0.25 }, armL: { x: -1.15, z: -0.08 }, armR: { x: -0.95, z: 0.1 } }
};

const PALETTES = {
  civilian: { torso: [0xd7cdb3, 0xb7c3c8, 0xc9a98a, 0xa9b48f, 0xc6b28a, 0x9fa8b5], legs: [0xd7d7d7, 0xbdb3a2, 0x9fa4ab] },
  zombie: { torso: [0xcfc7b0, 0xa7b0b8, 0xb89f8a, 0x8e9a86, 0xd4d0c4, 0x9c8f8a], legs: [0xc9c9c9, 0xa7a196, 0x8e949c] },
  archer: { torso: [0xffffff, 0xe8efe0], legs: [0xffffff] },
  sniper: { torso: [0xffffff, 0xe6e6ea], legs: [0xffffff] },
  flamer: { torso: [0xffffff, 0xf0e4d8], legs: [0xffffff] }
};

function pick(list, id, salt) {
  const n = Math.sin((id + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return list[Math.floor((n - Math.floor(n)) * list.length)];
}

/** Per-unit instance colours for tinted parts (white elsewhere). */
export function figurePalette(kind, id) {
  const p = PALETTES[kind];
  const shirt = pick(p.torso, id, 1), legs = pick(p.legs, id, 2);
  return { torso: shirt, armL: shirt, armR: shirt, legL: legs, legR: legs, head: 0xffffff, prop: 0xffffff };
}

export function figureMaterial() {
  material ??= new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  return material;
}

export function disposeFigures() {
  for (const value of cache.values()) {
    if (Array.isArray(value)) for (const p of value) p.geometry.dispose();
    else value.dispose();
  }
  cache.clear();
  material?.dispose();
  material = null;
}
