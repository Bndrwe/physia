/**
 * Mountain lake at golden hour, path traced. Everything here is code:
 * terrain, sky, trees, grass, stones and water.
 */
import * as THREE from "three";
import { PhysicalCamera } from "three-gpu-pathtracer";
import { createNoise, fbm2 } from "../../src/math/noise";
import { mulberry32, hashSeed } from "../../src/math/random";
import {
  PhotoRenderer, skyTexture, sunTransmittance, terrainMesh, erodedFbm, ridged, Soup, conifer, broadleaf, blade, stone,
} from "../../src/photo/index";

const params = new URLSearchParams(location.search);
const W = Number(params.get("w") ?? 640), H = Number(params.get("h") ?? 360);
const t0 = performance.now();
const log = (...a: unknown[]) => console.log(((performance.now() - t0) / 1000).toFixed(1) + "s", ...a);

const n = createNoise("lake");
const n2 = createNoise("lake-detail");
const rnd = mulberry32(hashSeed("lake-plants"));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---- landscape --------------------------------------------------------------
const LAKE = { cx: 0, cz: -240, rx: 340, rz: 240 };
/** Signed distance to the shoreline in metres (negative = in the lake). */
function shore(x: number, z: number): number {
  const qx = (x - LAKE.cx) / LAKE.rx, qz = (z - LAKE.cz) / LAKE.rz;
  const q = Math.hypot(qx, qz) + 0.16 * fbm2(n, x / 260, z / 260, 4) + 0.03 * fbm2(n, x / 40, z / 40, 3);
  return (q - 1) * Math.min(LAKE.rx, LAKE.rz);
}
const CANOPY_FROM = 700, CANOPY_FULL = 850;
let camGX = 0, camGZ = 0;
/** 0..1 how forested this spot is: clumps, clearings, nothing on the beach or high up. */
function forest(x: number, z: number, d: number, y: number): number {
  return smooth(-0.2, 0.3, fbm2(n, x / 160, z / 160, 4)) * smooth(2.5, 18, d) * (1 - smooth(650, 800, y));
}
function height(x: number, z: number): number {
  const g = ground(x, z);
  const far = smooth(CANOPY_FROM, CANOPY_FULL, Math.hypot(x - camGX, z - camGZ));
  if (far <= 0) return g;
  const d = shore(x, z);
  const f = forest(x, z, d, g);
  return g + far * f * (16 + 6 * fbm2(n2, x / 14, z / 14, 3));
}
function ground(x: number, z: number): number {
  const d = shore(x, z);
  const fromLake = Math.hypot(x - LAKE.cx, z - LAKE.cz);
  if (d < 0) return Math.max(-22, d * 0.12) + 0.3 * fbm2(n2, x / 9, z / 9, 3);
  const bank = 1.4 * smooth(0, 14, d) + 0.25 * fbm2(n2, x / 6, z / 6, 3) * smooth(1, 6, d);
  const hills = smooth(20, 700, d) * (60 + 170 * (0.5 + erodedFbm(n, x / 900, z / 900, 7)));
  const mtn = smooth(1100, 3600, fromLake) * 1250 * (0.55 * Math.pow(ridged(n, x / 2600 + 7, z / 2600 - 3, 8), 1.25) + 0.45 * (0.5 + erodedFbm(n, x / 2200 - 5, z / 2200 + 2, 8)));
  const pebble = 0.05 * fbm2(n2, x / 1.3, z / 1.3, 3);
  return bank + hills + mtn + pebble;
}
function color(x: number, z: number, y: number, slope: number, c: THREE.Color): void {
  const d = shore(x, z);
  const far = smooth(CANOPY_FROM, CANOPY_FULL, Math.hypot(x - camGX, z - camGZ));
  const fc = far * forest(x, z, d, ground(x, z));
  if (fc > 0.25) {
    const v = 0.5 + 0.5 * fbm2(n2, x / 18, z / 18, 3);
    c.setRGB(0.026 + 0.014 * v, 0.04 + 0.016 * v, 0.026 + 0.006 * v);
    return;
  }
  const p = 0.5 + 0.5 * fbm2(n2, x / 25, z / 25, 4);
  const dry = 0.5 + 0.5 * fbm2(n2, x / 7 + 40, z / 7, 3);
  if (y < 0.05) { c.setRGB(0.09, 0.08, 0.06); return; } // lake bed, seen through water
  if (d < 3.5 + 1.5 * p) { const w = smooth(0.0, 0.5, y); c.setRGB(0.1 + 0.07 * w, 0.09 + 0.06 * w, 0.07 + 0.045 * w); return; }
  // meadow near the shore, forest floor farther up
  const lush = smooth(0.2, 0.8, p);
  c.setRGB(0.15 - 0.05 * lush + 0.05 * dry, 0.14 - 0.015 * lush + 0.02 * dry, 0.055 - 0.02 * lush);
  const floor = smooth(40, 120, d);
  c.lerp(new THREE.Color(0.05, 0.055, 0.035), floor * 0.85);
  const rock = smooth(0.25, 0.5, slope + 0.1 * (p - 0.5)) + smooth(900, 1300, y) * 0.8;
  if (rock > 0) c.lerp(new THREE.Color(0.17 + 0.05 * p, 0.165 + 0.04 * p, 0.155 + 0.03 * p), clamp(rock, 0, 1));
  const snow = smooth(1350, 1650, y + 250 * (p - 0.5)) * (1 - smooth(0.45, 0.7, slope));
  if (snow > 0) c.lerp(new THREE.Color(0.82, 0.84, 0.88), snow);
}

// camera on the near shore, eye level, looking across the lake
// walk out from the lake center toward the near shore until the water is 6 m away
let camX = 0, camZ = 0;
{
  const ax = 0.12, az = 1;
  for (let t = 0; t < 2000; t += 0.5) {
    camX = LAKE.cx + ax * t; camZ = LAKE.cz + az * t;
    if (shore(camX, camZ) > 6) break;
  }
}
camGX = camX; camGZ = camZ;
let camY = height(camX, camZ);
const scene = new THREE.Scene();
const sunDir = new THREE.Vector3(0.8, 0.19, -0.56).normalize();
log("sky");
const cloudN = createNoise("clouds");
const sky = skyTexture({
  sun: sunDir, width: 1024, height: 512, intensity: 22, turbidity: 2.2,
  clouds: (d) => {
    const t = 1 / Math.max(0.04, d.y);
    const u = d.x * t * 0.9, v = d.z * t * 0.9;
    const f = fbm2(cloudN, u, v * 2.2, 6) + 0.25 * fbm2(cloudN, u * 4, v * 9, 3);
    return smooth(0.12, 0.45, f) * smooth(0.02, 0.12, d.y) * 0.9;
  },
});
scene.background = sky;
scene.environment = sky;
const sunColor = sunTransmittance(sunDir, 2.2);
const sun = new THREE.DirectionalLight(sunColor, 5);
sun.position.copy(sunDir).multiplyScalar(1000);
(sun as THREE.DirectionalLight & { radius: number }).radius = 0.6;
scene.add(sun);

log("terrain");
const terrain = terrainMesh(height, color, { focus: [camX, camZ], extent: 9000, behind: 120, resolution: 900, near: 0.25 });
scene.add(terrain);

// water: clear, refractive, tinted with depth, rippled by a code-made normal map
log("water");
function rippleNormals(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const rn = createNoise("ripples");
  const hgt = (i: number, j: number) => {
    const u = (i / size) * Math.PI * 2, v = (j / size) * Math.PI * 2;
    // tileable: sample noise on a torus
    // wind ripples: long across the view, short toward it, on a torus so it tiles
    return rn.noise3(Math.cos(u) * 2, Math.sin(u) * 2, Math.cos(v) * 9) * 0.6 +
      rn.noise3(Math.cos(u) * 5 + 3, Math.sin(u) * 5, Math.sin(v) * 21 + Math.cos(v) * 13) * 0.3 +
      rn.noise3(Math.cos(u) * 11, Math.sin(u) * 11 + 7, Math.cos(v) * 40) * 0.12;
  };
  const hs = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) hs[j * size + i] = hgt(i, j);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const dx = hs[j * size + ((i + 1) % size)] - hs[j * size + ((i - 1 + size) % size)];
      const dy = hs[((j + 1) % size) * size + i] - hs[((j - 1 + size) % size) * size + i];
      const s = 1.6;
      const nx = -dx * s, ny = -dy * s, nz = 1, l = Math.hypot(nx, ny, nz);
      const k = (j * size + i) * 4;
      data[k] = (nx / l * 0.5 + 0.5) * 255; data[k + 1] = (ny / l * 0.5 + 0.5) * 255; data[k + 2] = (nz / l * 0.5 + 0.5) * 255; data[k + 3] = 255;
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(420, 170);
  t.needsUpdate = true;
  return t;
}
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
  new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.012, 0.016, 0.014), roughness: 0.012, metalness: 0, ior: 1.333,
    normalMap: rippleNormals(256), normalScale: new THREE.Vector2(0.02, 0.02),
  }),
);
water.position.set(LAKE.cx, 0, LAKE.cz);
scene.add(water);

// ---- plants -----------------------------------------------------------------
log("forest");
const trees = new Soup();
const leaves = new Soup();
let placed = 0;
const camP = new THREE.Vector2(camX, camZ);
for (let tries = 0; tries < 400000 && placed < 9000; tries++) {
  // sample mostly across the lake and on the side shores
  const a = -Math.PI / 2 + (rnd() - 0.5) * 2.2, r = 40 + Math.sqrt(rnd()) * (CANOPY_FULL - 40);
  const x = camX + Math.cos(a) * r, z = camZ + Math.sin(a) * r;
  const d = shore(x, z);
  if (d < 2.5) continue;
  const dist = camP.distanceTo(new THREE.Vector2(x, z));
  if (dist < 40 || dist > CANOPY_FULL) continue;
  const y = ground(x, z);
  if (y > 750) continue;
  // slope check
  const s = Math.abs(ground(x + 2, z) - y) + Math.abs(ground(x, z + 2) - y);
  if (s > 2.6) continue;
  // clumps and clearings
  const dens = forest(x, z, d, y);
  if (rnd() > dens) continue;
  const tall = 9 + rnd() * 22 * (0.6 + 0.4 * smooth(10, 120, d));
  const detail = dist < 260 ? 1 : 0;
  const tint = rnd();
  if (d < 45 && rnd() < 0.12) {
    broadleaf(leaves, x, y, z, { height: tall * 0.75, color: [0.07 + 0.06 * tint, 0.11 + 0.04 * tint, 0.03], bark: [0.3, 0.29, 0.27], clusters: detail ? 30 : 16 }, rnd);
  } else {
    const dead = rnd() < 0.025;
    conifer(trees, x, y, z, {
      height: tall, width: 0.17 + rnd() * 0.08, detail, dead, gaps: 0.12 + rnd() * 0.2,
      color: [0.028 + 0.012 * tint, 0.045 + 0.016 * tint, 0.027 + 0.006 * (1 - tint)],
    }, rnd);
  }
  placed++;
}
log("trees", placed, "tris", trees.idx.length / 3 + leaves.idx.length / 3);
const foliageMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
scene.add(trees.mesh(foliageMat, "conifers"));
if (leaves.count) scene.add(leaves.mesh(foliageMat, "broadleaf"));

log("shore");
const shoreSoup = new Soup();
// grass: dense near the camera, thinning with distance, none on the wet shore
const golden: [number, number, number] = [0.2, 0.17, 0.07];
for (let i = 0; i < 70000; i++) {
  const r = 0.4 + Math.pow(rnd(), 1.7) * 30;
  const a = -Math.PI / 2 + (rnd() - 0.5) * 2.4;
  const x = camX + Math.cos(a) * r, z = camZ + Math.sin(a) * r;
  const d = shore(x, z);
  if (d < 3 + 2 * rnd()) continue;
  const y = height(x, z);
  const p = 0.5 + 0.5 * fbm2(n2, x / 3, z / 3, 3);
  const h = (0.18 + 0.5 * p * p + rnd() * 0.15) * smooth(2.5, 8, d);
  if (h < 0.06) continue;
  const g = rnd();
  const base: [number, number, number] = [0.05, 0.07 + 0.02 * g, 0.02];
  const tip: [number, number, number] = [golden[0] * (0.7 + 0.6 * g), golden[1] * (0.8 + 0.4 * g), golden[2] * (0.6 + 0.6 * g)];
  blade(shoreSoup, x, y - 0.03, z, h, 0.006 + 0.006 * rnd(), rnd() * Math.PI * 2, 0.15 + rnd() * 0.5, base, tip);
}
// reeds in the shallows to the left
for (let c = 0; c < 140; c++) {
  const x = camX - 40 - rnd() * 160, z = camZ - 20 - rnd() * 120;
  const d = shore(x, z);
  if (d > 1.5 || d < -9) continue;
  const n = 15 + Math.floor(rnd() * 25);
  for (let k = 0; k < n; k++) {
    const rx = x + (rnd() - 0.5) * 1.6, rz = z + (rnd() - 0.5) * 1.6;
    const ry = Math.min(height(rx, rz), 0) - 0.05;
    blade(shoreSoup, rx, ry, rz, 1.1 + rnd() * 0.9, 0.008, rnd() * 6.28, 0.12 + rnd() * 0.15, [0.08, 0.09, 0.03], [0.26, 0.21, 0.09]);
  }
}
// pebbles and stones along the near shore, boulders in the shallows
const stones: number[][] = [];
for (let i = 0; i < 12000; i++) {
  const x = camX + (rnd() - 0.5) * 60, z = camZ + 1 - rnd() * 22;
  const d = shore(x, z);
  if (d > 6.5 || d < -3) continue;
  const y = height(x, z);
  const s = 0.03 + Math.pow(rnd(), 3) * 0.22;
  // granite greys, a few brown and rust stones, darker where wet
  const kind = rnd();
  const base: [number, number, number] = kind < 0.6 ? [0.1, 0.1, 0.095] : kind < 0.85 ? [0.11, 0.09, 0.07] : [0.12, 0.075, 0.05];
  const wet = 1 - 0.45 * (1 - smooth(-0.5, 2.5, d));
  const g = (0.65 + rnd() * 0.6) * wet;
  stones.push([x, y + s * 0.05, z, s, base[0] * g, base[1] * g, base[2] * g]);
}
for (let i = 0; i < 26; i++) {
  const x = camX + (rnd() - 0.5) * 50, z = camZ - 5 - rnd() * 30;
  if (shore(x, z) > 2 || shore(x, z) < -10) continue;
  if (shore(x, z) < -1) continue;
  const s = 0.4 + rnd() * 0.9;
  const g = 0.75 + rnd() * 0.4;
  stones.push([x, height(x, z) + s * 0.1, z, s, 0.1 * g, 0.095 * g, 0.088 * g, 3]);
}
const stoneSoup = new Soup();
for (const [x, y, z, sz, r, g, b, det] of stones) stone(stoneSoup, x, y, z, sz, [r, g, b], rnd, det ?? 2);
scene.add(stoneSoup.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }), "stones"));
log("ground tris", shoreSoup.idx.length / 3, "stone tris", stoneSoup.idx.length / 3);
scene.add(shoreSoup.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), "shore"));

// ---- camera and render ------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1;
document.body.appendChild(renderer.domElement);

const cam = new PhysicalCamera(Number(params.get("fov") ?? 42), W / H, 0.05, 20000);
camY += 1.6;
cam.position.set(camX, camY, camZ);
cam.lookAt(camX - 60, camY - 4, camZ - 600);
cam.fStop = 8;
cam.focusDistance = 40;
cam.apertureBlades = 6;
cam.updateMatrixWorld();

const photo = new PhotoRenderer(renderer, {
  bounces: Number(params.get("bounces") ?? 4),
  haze: 26000, denoise: Number(params.get("dn") ?? 0.6), hazeColor: 1, exposure: Number(params.get("exp") ?? 2.0), grain: 0.01, vignette: 0.25,
});
log("bvh");
photo.setScene(scene, cam);
log("ready");
const w = window as unknown as Record<string, unknown>;
w.sample = (k: number) => {
  const s = performance.now();
  photo.sample(k);
  photo.present();
  const gl = renderer.getContext(); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return [photo.samples, ((performance.now() - s) / k).toFixed(0)];
};
// a slow move for video frames: t runs 0..1, a gentle crane up from the grass while panning across the lake
const ease = (t: number) => t * t * (3 - 2 * t);
w.setView = (t: number) => {
  const e = ease(t);
  const y = camY + 0.9 * e;
  cam.position.set(camX, y, camZ);
  cam.lookAt(camX - 72 + 24 * e, camY - 4, camZ - 600);
  photo.updateCamera();
  return [camX, y, camZ];
};
w.physiaReady = true;
