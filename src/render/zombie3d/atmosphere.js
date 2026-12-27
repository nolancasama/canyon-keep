import * as THREE from '../../../vendor/three/three.module.js';

/*
 * Light and air for Commander Mode (Claude-authored art direction).
 * A late-afternoon overcast: a low, warm sun breaking under a heavy grey-ochre
 * sky, haze that swallows the ruined skyline, cool fill from the clouds. The
 * fog colour equals the horizon colour so distant blocks dissolve into the
 * sky instead of ending at a hard edge.
 */
const HORIZON = new THREE.Color(0xb3a58e);
const ZENITH = new THREE.Color(0x4d5a63);
const GROUND = new THREE.Color(0x3a352d);
// Low from the north-west: the keep door faces south, so the opening view
// looks out with the light raking across the settlement, not into it.
const SUN_DIR = new THREE.Vector3(-0.58, 0.42, -0.7).normalize();

const skyVertex = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w * 0.9999; // just inside the far plane
}`;

const skyFragment = `
uniform vec3 horizon; uniform vec3 zenith; uniform vec3 ground; uniform vec3 sunDir;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 d = normalize(vDir);
  float up = d.y;
  vec3 col = up > 0.0 ? mix(horizon, zenith, pow(clamp(up, 0.0, 1.0), 0.55)) : mix(horizon, ground, clamp(-up * 6.0, 0.0, 1.0));
  // Low cloud banks: streaked noise, thicker near the horizon.
  vec2 uv = d.xz / max(0.08, up + 0.18) * 1.6;
  float c = noise(uv * 1.3) * 0.6 + noise(uv * 3.1 + 7.0) * 0.3 + noise(uv * 7.0) * 0.1;
  c = smoothstep(0.42, 0.85, c) * smoothstep(-0.02, 0.25, up);
  col = mix(col, col * 0.78 + vec3(0.06, 0.05, 0.04), c * 0.65);
  // The sun is a smeared glow behind the haze, never a disc.
  float s = max(dot(d, sunDir), 0.0);
  col += vec3(1.0, 0.72, 0.42) * (pow(s, 6.0) * 0.28 + pow(s, 48.0) * 0.5) * (1.0 - c * 0.6);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Atmosphere {
  constructor(scene, renderer, { shadows = false } = {}) {
    this.scene = scene;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    scene.background = null;
    scene.fog = new THREE.FogExp2(HORIZON.clone(), 0.034);

    this.skyGeometry = new THREE.SphereGeometry(60, 24, 12);
    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: { horizon: { value: HORIZON }, zenith: { value: ZENITH }, ground: { value: GROUND }, sunDir: { value: SUN_DIR } },
      vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false, fog: false
    });
    this.sky = new THREE.Mesh(this.skyGeometry, this.skyMaterial);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;

    this.fill = new THREE.HemisphereLight(0xbfc6c8, 0x5a4e3e, 1.75);
    this.sun = new THREE.DirectionalLight(0xffd7a3, 2.1);
    this.sun.castShadow = shadows;
    if (shadows) {
      const cam = this.sun.shadow.camera;
      this.sun.shadow.mapSize.set(2048, 2048);
      cam.left = cam.bottom = -22; cam.right = cam.top = 22; cam.near = 1; cam.far = 90;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.03;
    }
    // A faint warm bounce from the low sun's side so shadowed walls keep form.
    this.bounce = new THREE.DirectionalLight(0x8a6b4e, 0.35);
    scene.add(this.sky, this.fill, this.sun, this.sun.target, this.bounce, this.bounce.target);
  }

  /** Keep the sky and the sun's shadow box centred on the viewer. */
  follow(position) {
    this.sky.position.copy(position);
    this.sun.target.position.set(position.x, 0, position.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN_DIR, 40);
    this.bounce.target.position.copy(this.sun.target.position);
    this.bounce.position.copy(this.sun.target.position).addScaledVector(new THREE.Vector3(-SUN_DIR.x, 0.3, -SUN_DIR.z), 30);
  }

  dispose() {
    this.scene.remove(this.sky, this.fill, this.sun, this.sun.target, this.bounce, this.bounce.target);
    this.skyGeometry.dispose();
    this.skyMaterial.dispose();
    this.sun.shadow.dispose?.();
    this.sun.shadow.map?.dispose();
  }
}

export const atmosphereColors = { horizon: HORIZON, zenith: ZENITH, ground: GROUND, sunDir: SUN_DIR };
