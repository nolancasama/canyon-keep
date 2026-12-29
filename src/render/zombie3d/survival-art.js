import * as THREE from '../../../vendor/three/three.module.js';

/*
 * Survival Campaign art (Claude-authored; SPEC §17.10). Callers place and
 * animate; these builders describe shape and the first-person pose curves.
 *
 * Contract
 * - buildViewmodel() returns { group, parts }. Add `group` to the camera (or
 *   to an overlay scene whose camera copies the view's projection) and draw it
 *   in a pass after clearing depth so it never clips into walls. Camera space:
 *   -z forward, +x right, +y up; units are tiles (a person is 0.9 tall).
 *   The view camera's near plane (0.025) is fine for this pass.
 * - poseViewmodel(vm, p) sets every transform for one frame from plain values:
 *     time    seconds (render clock, for idle sway)
 *     swing   null, or 0..1 through the whole swing (0..WINDUP wind-up, then
 *             the strike and recovery); drive it from the sim's swing timer
 *     weak    true when the swing is a low-stamina swing (slower, lower arc)
 *     moving  0..1 walking amount, sprint true while sprinting
 *     hurt    0..1 flinch amount (decays in the caller after a hit)
 *     work    true while holding E on a personal task (bar lowered, hands busy)
 *     down    true when the player is down (arms drop out of view)
 * - VIEWMODEL_WINDUP is the share of the swing spent winding up, matching the
 *   sim's 0.15 s wind-up out of a 0.5 s visible swing.
 * - Clue props, feet/base at y = 0, facing +z, one tile = 1:
 *     sosSheet()        white bedsheet with a painted red SOS, lying on a roof
 *     flashlightRig()   { group, beam, lens } a lamp on a window sill; blink
 *                       it with beam.visible and lens.material.color (both
 *                       per lamp)
 *     smokePuff()       one shared low-poly puff geometry for a smoke column
 *                       (caller instances, rises, fades and scales puffs)
 *     survivorFlag()    a short pole with a rag, for a contacted group's door
 * - buildingSign(use) returns a Mesh sign board (canvas texture) 1.4 × 0.34
 *   for 'apartment' | 'supermarket' | 'hardware' | 'warehouse' | 'office' |
 *   'refuge'. Mount it on a facade above the door, facing out.
 * - USE_COLORS[use] is the use's accent colour for Tactical icons and markers.
 * - disposeSurvivalArt() frees the shared geometry, materials and textures.
 */

export const VIEWMODEL_WINDUP = 0.3;
const VIEWMODEL_SCALE = 0.62;
export const USE_COLORS = {
  apartment: 0xc9a46a, supermarket: 0x6fb36b, hardware: 0xd9822b,
  warehouse: 0x8a96a3, office: 0x6c9cc9, refuge: 0xe0d6b8
};
const SIGN_TEXT = {
  apartment: 'APARTMENTS', supermarket: 'SUPERMARKET', hardware: 'HARDWARE',
  warehouse: 'WAREHOUSE', office: 'OFFICES', refuge: 'CORNER SHOP'
};

const color = new THREE.Color();
const cache = new Map();
const owned = [];
const keep = item => (owned.push(item), item);

function shape(geometry, hex, { at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale)));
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
const box = (w, h, d, hex, opts) => shape(new THREE.BoxGeometry(w, h, d), hex, opts);
const cyl = (r0, r1, h, hex, opts, sides = 6) => shape(new THREE.CylinderGeometry(r0, r1, h, sides), hex, opts);
const once = (key, make) => { if (!cache.has(key)) cache.set(key, keep(make())); return cache.get(key); };
const flat = () => once('mat:flat', () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));

const SKIN = 0xc08f6c, SKIN_DARK = 0x94664b, SLEEVE = 0x4c5a4a, SLEEVE_DARK = 0x3a4539, CUFF = 0x2f362e;
const STEEL = 0x55606a, STEEL_DARK = 0x353c43, RED = 0x8e2a22, TAPE = 0x2a2a2a;

// --- First-person arms and crowbar -------------------------------------------

// Forearm in its own space: elbow at the origin, wrist toward -z.
function forearm() {
  return merge([
    box(0.07, 0.07, 0.2, SLEEVE, { at: [0, 0, -0.07] }),
    box(0.075, 0.075, 0.035, CUFF, { at: [0, 0, -0.17] }),
    box(0.06, 0.055, 0.07, SKIN, { at: [0, 0, -0.215] }),
    box(0.015, 0.015, 0.2, SLEEVE_DARK, { at: [0.028, 0.03, -0.07] })
  ]);
}
// Closed fist around a vertical grip at the origin (the bar's handle axis).
function fist(thumbLeft) {
  const s = thumbLeft ? 1 : -1;
  return merge([
    box(0.065, 0.075, 0.07, SKIN, { at: [0, 0, 0] }),
    box(0.07, 0.022, 0.03, SKIN_DARK, { at: [0, 0.03, -0.035] }),
    box(0.07, 0.022, 0.03, SKIN_DARK, { at: [0, 0.005, -0.038] }),
    box(0.07, 0.022, 0.03, SKIN_DARK, { at: [0, -0.02, -0.035] }),
    box(0.022, 0.04, 0.03, SKIN, { at: [s * 0.04, 0.03, -0.012], rot: [0, 0, s * 0.4] })
  ]);
}
// Crowbar along +y from its grip at the origin: taped handle, long shaft, a
// hooked claw at the top bending toward -z (away from the hand's palm side).
function crowbar() {
  const shaft = cyl(0.012, 0.012, 0.36, STEEL, { at: [0, 0.14, 0] });
  const parts = [
    cyl(0.017, 0.017, 0.11, TAPE, { at: [0, -0.01, 0] }),
    cyl(0.012, 0.014, 0.05, RED, { at: [0, -0.085, 0] }),
    shaft,
    cyl(0.012, 0.011, 0.07, STEEL, { at: [0, 0.335, -0.018], rot: [-0.55, 0, 0] }),
    cyl(0.011, 0.01, 0.07, STEEL, { at: [0, 0.37, -0.07], rot: [-1.35, 0, 0] }),
    cyl(0.01, 0.008, 0.05, STEEL_DARK, { at: [0, 0.35, -0.115], rot: [-2.3, 0, 0] }),
    box(0.03, 0.008, 0.02, STEEL_DARK, { at: [0, 0.33, -0.135], rot: [0.6, 0, 0] }),
    // flattened pry end at the bottom, below the hand
    box(0.03, 0.035, 0.008, STEEL_DARK, { at: [0, -0.125, 0.006], rot: [0.25, 0, 0] })
  ];
  return merge(parts);
}

/** First-person arms and crowbar. See the contract at the top of the file. */
export function buildViewmodel() {
  const mat = flat();
  const geo = once('geo:vm', () => ({ forearm: forearm(), fistR: fist(true), fistL: fist(false), bar: crowbar(),
    dispose() { this.forearm.dispose(); this.fistR.dispose(); this.fistL.dispose(); this.bar.dispose(); } }));
  const group = new THREE.Group();
  group.name = 'viewmodel';
  // Right: shoulder pivot off-screen right; forearm; hand; bar in hand.
  const right = new THREE.Group(), armR = new THREE.Mesh(geo.forearm, mat), handR = new THREE.Group();
  const fistR = new THREE.Mesh(geo.fistR, mat), bar = new THREE.Mesh(geo.bar, mat);
  armR.add(handR); handR.position.set(0, 0, -0.22); handR.add(fistR, bar);
  right.add(armR); group.add(right);
  // Left: a resting forearm at the lower left, mostly for walking and work.
  const left = new THREE.Group(), armL = new THREE.Mesh(geo.forearm, mat), handL = new THREE.Mesh(geo.fistL, mat);
  armL.add(handL); handL.position.set(0, 0, -0.22);
  left.add(armL); group.add(left);
  for (const m of [armR, fistR, bar, armL, handL]) { m.frustumCulled = false; m.renderOrder = 10; }
  // Shrink the limbs about their elbows, not the whole group: scaling about
  // the eye changes nothing on screen. 0.62 keeps the fist about a tenth of
  // the frame at 74° FOV.
  right.scale.setScalar(VIEWMODEL_SCALE);
  left.scale.setScalar(VIEWMODEL_SCALE);
  return { group, parts: { right, armR, handR, bar, left, armL, handL } };
}

const ease = t => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;
function lerpPose(a, b, t) {
  const out = {};
  for (const k of Object.keys(a)) out[k] = a[k].map((v, i) => mix(v, b[k][i], t));
  return out;
}
// Right-hand poses: arm position (camera space), arm rotation, hand rotation.
const REST = { at: [0.19, -0.19, -0.2], arm: [0.18, 0.32, 0.05], hand: [-0.15, 0, -0.35] };
const RAISED = { at: [0.24, -0.08, -0.22], arm: [0.62, 0.55, 0.32], hand: [0.45, 0.1, -0.15] };
const STRUCK = { at: [-0.02, -0.24, -0.34], arm: [-0.38, -0.25, -0.38], hand: [-1.05, -0.25, -1.05] };
const WEAK_RAISED = { at: [0.22, -0.13, -0.22], arm: [0.38, 0.45, 0.18], hand: [0.15, 0.05, -0.25] };
const WEAK_STRUCK = { at: [0.06, -0.24, -0.3], arm: [-0.18, -0.08, -0.25], hand: [-0.75, -0.15, -0.8] };
const WORK = { at: [0.15, -0.27, -0.27], arm: [-0.25, 0.15, 0], hand: [-0.9, 0, -0.4] };
const LEFT_REST = { at: [-0.2, -0.26, -0.2], arm: [0.12, -0.35, -0.1], hand: [0, 0, 0.3] };
const LEFT_WORK = { at: [-0.12, -0.26, -0.28], arm: [-0.25, -0.15, 0], hand: [-0.6, 0, 0.3] };

function apply(group, arm, hand, p) {
  group.position.set(...p.at);
  arm.rotation.set(p.arm[0], p.arm[1], p.arm[2], 'YXZ');
  hand.rotation.set(p.hand[0], p.hand[1], p.hand[2], 'YXZ');
}

/** Pose the viewmodel for one frame. See the contract at the top of the file. */
export function poseViewmodel(vm, { time = 0, swing = null, weak = false, moving = 0, sprint = false, hurt = 0, work = false, down = false } = {}) {
  const { right, armR, handR, left, armL, handL } = vm.parts;
  let pose = work ? WORK : REST;
  if (swing !== null && swing >= 0 && swing <= 1) {
    const up = weak ? WEAK_RAISED : RAISED, hit = weak ? WEAK_STRUCK : STRUCK;
    if (swing < VIEWMODEL_WINDUP) pose = lerpPose(REST, up, ease(swing / VIEWMODEL_WINDUP));
    else if (swing < VIEWMODEL_WINDUP + 0.18) pose = lerpPose(up, hit, Math.pow((swing - VIEWMODEL_WINDUP) / 0.18, 0.6));
    else pose = lerpPose(hit, REST, ease((swing - VIEWMODEL_WINDUP - 0.18) / (1 - VIEWMODEL_WINDUP - 0.18)));
  }
  apply(right, armR, handR, pose);
  apply(left, armL, handL, work ? LEFT_WORK : LEFT_REST);
  // Idle breathing, walk bob (faster and wider when sprinting), hurt flinch.
  const pace = sprint ? 11 : 7.5, amp = moving * (sprint ? 0.022 : 0.012);
  const bobX = Math.sin(time * pace * 0.5) * amp + Math.sin(time * 1.3) * 0.003;
  const bobY = -Math.abs(Math.sin(time * pace * 0.5)) * amp + Math.sin(time * 2.1) * 0.004;
  const lower = sprint && swing === null ? 0.05 : 0;
  vm.group.position.set(bobX - hurt * 0.03, bobY - lower - hurt * 0.04 - (down ? 0.5 : 0), hurt * 0.02);
  vm.group.rotation.set(hurt * 0.12 + (sprint && swing === null ? -0.18 : 0), 0, hurt * -0.08);
  vm.group.visible = !down;
}

// --- Clue props --------------------------------------------------------------

// Painted letters on the sheet as thin red strips (S, O, S), in sheet space.
function letters() {
  const R = 0xa1261c, out = [], h = 0.004;
  const strip = (x, z, w, d) => out.push(box(w, h, d, R, { at: [x, 0.012, z] }));
  const S = x => { strip(x, -0.16, 0.16, 0.04); strip(x - 0.06, -0.08, 0.04, 0.16); strip(x, 0, 0.16, 0.04);
    strip(x + 0.06, 0.08, 0.04, 0.16); strip(x, 0.16, 0.16, 0.04); };
  const O = x => { strip(x, -0.16, 0.16, 0.04); strip(x, 0.16, 0.16, 0.04); strip(x - 0.06, 0, 0.04, 0.32); strip(x + 0.06, 0, 0.04, 0.32); };
  S(-0.26); O(0); S(0.26);
  return out;
}
/** A bedsheet with SOS lying on a roof (about 0.8 × 0.5 tiles). */
export function sosSheet() {
  const geo = once('geo:sos', () => merge([
    box(0.82, 0.01, 0.5, 0xe8e4d8, { at: [0, 0.005, 0] }),
    box(0.82, 0.012, 0.04, 0xd6d1c2, { at: [0, 0.006, 0.23], rot: [0.05, 0, 0] }),
    // weights on the corners: bricks and a tyre
    box(0.08, 0.05, 0.05, 0x8d4b36, { at: [-0.38, 0.025, -0.22] }),
    box(0.08, 0.05, 0.05, 0x8d4b36, { at: [0.38, 0.025, 0.22] }),
    cyl(0.06, 0.06, 0.04, 0x222222, { at: [0.38, 0.02, -0.22] }, 8),
    box(0.08, 0.05, 0.05, 0x7a6a5a, { at: [-0.38, 0.025, 0.22] }),
    ...letters()
  ]));
  const mesh = new THREE.Mesh(geo, flat());
  mesh.name = 'sos';
  return mesh;
}

/** A battery lamp on a sill pointing out of a window, with a blinkable beam. */
export function flashlightRig() {
  const geo = once('geo:lamp', () => merge([
    cyl(0.025, 0.02, 0.12, 0x2f2f30, { at: [0, 0.03, 0], rot: [Math.PI / 2, 0, 0] }, 8),
    cyl(0.035, 0.03, 0.03, 0x3a3a3b, { at: [0, 0.03, 0.07], rot: [Math.PI / 2, 0, 0] }, 8),
    box(0.06, 0.01, 0.1, 0x6b5a48, { at: [0, -0.003, 0] })
  ]));
  const beamGeo = once('geo:beam', () => {
    const g = new THREE.ConeGeometry(0.22, 1.6, 10, 1, true);
    g.translate(0, -0.8, 0); g.rotateX(-Math.PI / 2);
    return g;
  });
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff1c4, transparent: true, opacity: 0.35,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
  const lens = new THREE.Mesh(once('geo:lens', () => new THREE.CircleGeometry(0.03, 10)), lensMat);
  lens.position.set(0, 0.03, 0.086);
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(0, 0.03, 0.09);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geo, flat()), lens, beam);
  group.name = 'flashlight';
  return { group, beam, lens, dispose: () => { beamMat.dispose(); lensMat.dispose(); } };
}

/** One smoke puff (instance it; grey, rough, about 0.3 across). */
export function smokePuff() {
  return once('geo:puff', () => {
    const g = new THREE.IcosahedronGeometry(0.15, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const n = Math.sin(i * 12.9898) * 43758.5453;
      const k = 0.85 + (n - Math.floor(n)) * 0.3;
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.85, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  });
}
export function smokeMaterial() {
  return once('mat:smoke', () => new THREE.MeshLambertMaterial({ color: 0x77736c, transparent: true, opacity: 0.55, depthWrite: false, flatShading: true }));
}

/** A short pole with a rag: marks a group the player has contacted. */
export function survivorFlag() {
  const geo = once('geo:flag', () => merge([
    cyl(0.012, 0.014, 0.75, 0x6e5a44, { at: [0, 0.375, 0] }),
    box(0.26, 0.15, 0.008, 0xd9cf9c, { at: [0.13, 0.64, 0], rot: [0, 0, -0.06] }),
    box(0.12, 0.05, 0.009, 0xb8ad7c, { at: [0.2, 0.585, 0.001], rot: [0, 0, -0.2] }),
    box(0.06, 0.03, 0.06, 0x5d5d5d, { at: [0, 0.015, 0] })
  ]));
  const m = new THREE.Mesh(geo, flat());
  m.name = 'survivor-flag';
  return m;
}

// --- Building signs ----------------------------------------------------------

function signTexture(use) {
  return once(`tex:${use}`, () => {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 124;
    const g = c.getContext('2d');
    const accent = `#${USE_COLORS[use].toString(16).padStart(6, '0')}`;
    g.fillStyle = '#2b2a27'; g.fillRect(0, 0, 512, 124);
    g.fillStyle = accent; g.fillRect(0, 0, 512, 10); g.fillRect(0, 114, 512, 10);
    g.fillStyle = '#ebe3cf';
    g.font = 'bold 64px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(SIGN_TEXT[use], 256, 66, 480);
    // weathering: streaks and a missing chunk
    g.globalAlpha = 0.25; g.fillStyle = '#000';
    for (let i = 0; i < 9; i++) g.fillRect(30 + i * 53 + (i % 3) * 7, 10, 3 + (i % 2) * 2, 40 + (i * 37) % 60);
    g.globalAlpha = 1; g.fillStyle = '#1c1b19';
    g.beginPath(); g.moveTo(450, 124); g.lineTo(512, 70); g.lineTo(512, 124); g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  });
}
/** A sign board for a typed building (1.4 × 0.34), facing +z. */
export function buildingSign(use) {
  if (!SIGN_TEXT[use]) throw new Error(`Unknown building use ${use}`);
  const mat = once(`mat:sign:${use}`, () => new THREE.MeshLambertMaterial({ map: signTexture(use) }));
  const board = once('geo:sign', () => new THREE.BoxGeometry(1.4, 0.34, 0.04));
  // Only the front face carries the texture: material array, dark elsewhere.
  const edge = once('mat:signEdge', () => new THREE.MeshLambertMaterial({ color: 0x24231f }));
  const mesh = new THREE.Mesh(board, [edge, edge, edge, edge, mat, edge]);
  mesh.name = `sign:${use}`;
  return mesh;
}

export function disposeSurvivalArt() {
  for (const item of owned) item.dispose?.();
  owned.length = 0;
  cache.clear();
}
