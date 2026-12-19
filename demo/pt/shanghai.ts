/**
 * Shanghai from the Bund at night, path traced. Lujiazui across the
 * Huangpu: the Oriental Pearl Tower, Jin Mao, the World Financial Center and
 * Shanghai Tower, placed at their real bearings from the Bund, plus a
 * district of lit towers, tour boats and the wet granite promenade.
 */
import * as THREE from "three";
import { PhysicalCamera } from "three-gpu-pathtracer";
import { createNoise, fbm2 } from "../../src/math/noise";
import { mulberry32, hashSeed } from "../../src/math/random";
import {
  PhotoRenderer, equirectTexture, Soup, UVSoup, facade, prism, rect, loft, sphere, tube, beam, poly, box, type Facade, broadleaf,
} from "../../src/photo/index";

const params = new URLSearchParams(location.search);
const W = Number(params.get("w") ?? 640), H = Number(params.get("h") ?? 360);
const t0 = performance.now();
const log = (...a: unknown[]) => console.log(((performance.now() - t0) / 1000).toFixed(1) + "s", ...a);
type RGB = [number, number, number];
type V3 = [number, number, number];
const hash = (a: number, b: number, c: number) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

const n = createNoise("shanghai");
const rnd = mulberry32(hashSeed("shanghai-scene"));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// x east, z south, river level 0. The Bund promenade is the river wall at x = 12.
const PROM_Y = 6.2, WALL_X = 12;
const camZ = Number(params.get("cz") ?? 14); // between two lamp posts
const GROUND_E = 3.5; // Lujiazui street level
const bankX = (z: number) => 450 + 0.1 * z + 12 * fbm2(n, z / 300, 1, 3);
const northShore = (x: number) => -280 - 0.04 * (x - 500) + 10 * fbm2(n, x / 300, 4, 3);
const pudong = (x: number, z: number) => x > bankX(z) && z > northShore(x);

const scene = new THREE.Scene();

// ---- sky: blue hour, sun 5 degrees below the horizon behind the Bund ----------
log("sky");
const sunAz = new THREE.Vector3(-0.92, 0, 0.38).normalize();
const cloudN = createNoise("sh-clouds");
const sky = equirectTexture((d, out) => {
  const e = Math.max(d.y, 0);
  const toSun = d.x * sunAz.x + d.z * sunAz.z; // -1 east .. 1 west
  // full night: near-black navy overhead
  let r = 0.0035, g = 0.003, b = 0.011;
  // light pollution: the city's sodium, LED and violet floodlights scatter in the haze, a glow that fades upward
  const glow = (Math.exp(-e / 0.06) * 0.6 + Math.exp(-e / 0.25) * 0.4) * (0.75 + 0.25 * Math.max(0, -toSun));
  r += 0.05 * glow; g += 0.014 * glow; b += 0.055 * glow;
  // a faint, even overcast texture, barely visible
  if (d.y > 0.02) {
    const t = 1 / Math.max(0.06, d.y);
    const c = smooth(0.2, 0.7, fbm2(cloudN, d.x * t * 0.4, d.z * t * 1.2, 5)) * smooth(0.02, 0.2, d.y) * (1 - smooth(0.4, 0.8, d.y));
    r += c * 0.006; g += c * 0.003; b += c * 0.007;
  }
  if (d.y < 0) { const f = 0.4; r *= f; g *= f; b *= f; }
  out[0] = r; out[1] = g; out[2] = b;
}, 1024, 512);
scene.background = sky;
scene.environment = sky;

// ---- water and ground ---------------------------------------------------------
function rippleNormals(size: number, rx: number, rz: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const rn = createNoise("huangpu");
  const hs = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const u = (i / size) * Math.PI * 2, v = (j / size) * Math.PI * 2;
    // wind ripples: crests run across the view (texture v), so slopes vary mostly toward the viewer;
    // that keeps each reflection in its own vertical column, broken into dashes
    hs[j * size + i] = rn.noise3(Math.cos(u) * 3, Math.sin(u) * 3, Math.cos(v) * 1.5) * 0.5
      + rn.noise3(Math.cos(u) * 8 + 3, Math.sin(u) * 8, Math.sin(v) * 3) * 0.32
      + rn.noise3(Math.cos(u) * 20, Math.sin(u) * 20 + 7, Math.cos(v) * 6) * 0.18;
  }
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const dx = hs[j * size + ((i + 1) % size)] - hs[j * size + ((i - 1 + size) % size)];
    const dy = hs[((j + 1) % size) * size + i] - hs[((j - 1 + size) % size) * size + i];
    const nx = -dx * 1.6, ny = -dy * 0.8, l = Math.hypot(nx, ny, 1);
    const k = (j * size + i) * 4;
    data[k] = (nx / l * 0.5 + 0.5) * 255; data[k + 1] = (ny / l * 0.5 + 0.5) * 255; data[k + 2] = (1 / l * 0.5 + 0.5) * 255; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, rz);
  t.needsUpdate = true;
  return t;
}
const river = new THREE.Mesh(
  new THREE.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2),
  new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.03, 0.027, 0.016), roughness: Number(params.get("wr") ?? 0.07), ior: 1.333,
    // ripples run across the view (along the river), which stretches reflections into vertical streaks
    normalMap: rippleNormals(512, 800, 300), normalScale: new THREE.Vector2(Number(params.get("ns") ?? 0.07), Number(params.get("ns") ?? 0.07)),
  }),
);
scene.add(river);

const ground = new Soup();
// Pudong: one big slab along the bank, with its river wall
{
  const pts: [number, number][] = [];
  for (let z = 3000; z >= -260; z -= 40) pts.push([bankX(z), z]);
  for (let x = bankX(-260) + 20; x <= 6000; x += 80) pts.push([x, northShore(x)]);
  pts.push([6000, 3000]);
  prism(ground, pts, -3, GROUND_E, [0.1, 0.1, 0.095], undefined, ground, [0.06, 0.06, 0.058]);
  // north bank across the bend, and the Puxi bank behind the Bund
  prism(ground, [[300, -760], [6000, -1100], [6000, -6000], [300, -6000]], -3, GROUND_E, [0.08, 0.08, 0.08], undefined, ground, [0.05, 0.05, 0.05]);
  prism(ground, [[WALL_X, -6000], [WALL_X, 6000], [-3000, 6000], [-3000, -6000]], -3, PROM_Y - 0.02, [0.3, 0.28, 0.26], undefined, null);
}
scene.add(ground.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), "ground"));

// ---- the promenade: wet granite paving, parapet, lamps ----------------------------
log("promenade");
const paving = new Soup();
for (let x = -30; x < WALL_X - 0.5; x += 1.2) for (let z = -260; z < 260; z += 1.2) {
  const d = Math.hypot(x, z);
  const sz = d < 60 ? 1.2 : 2.4;
  if (d >= 60 && ((Math.round(x / 1.2) | 0) % 2 !== 0 || (Math.round(z / 1.2) | 0) % 2 !== 0)) continue;
  const k = 0.75 + 0.35 * rnd();
  const c: RGB = [0.2 * k, 0.19 * k, 0.18 * k];
  const g = 0.012; // grout gap
  poly(paving, [[x + g, PROM_Y, z + g], [x + sz - g, PROM_Y, z + g], [x + sz - g, PROM_Y, z + sz - g], [x + g, PROM_Y, z + sz - g]], c, [0, 1, 0]);
}
// puddles: smoother, darker patches where the water stands
const puddles = new Soup();
for (let i = 0; i < 60; i++) {
  const cx = -14 + rnd() * 24, cz = -40 + rnd() * 120;
  const r = 0.5 + rnd() * 2.2;
  const pts: V3[] = [];
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2, rr = r * (0.7 + 0.5 * rnd());
    pts.push([cx + Math.cos(a) * rr * 1.6, PROM_Y + 0.004, cz + Math.sin(a) * rr]);
  }
  poly(puddles, pts, [0.03, 0.03, 0.03], [0, 1, 0]);
}
scene.add(paving.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22 }), "paving"));
scene.add(puddles.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.02 }), "puddles"));
const granite = new Soup();
const GRANITE: RGB = [0.28, 0.26, 0.24];
// the parapet: ashlar blocks near the camera, one long run beyond, a capstone course on top
{
  const near0 = camZ - 60, near1 = camZ + 60;
  const runs: [number, number][] = [[-600, near0], [near1, 600]];
  for (const [z0, z1] of runs) {
    prism(granite, [[WALL_X - 0.6, z0], [WALL_X, z0], [WALL_X, z1], [WALL_X - 0.6, z1]], -1, PROM_Y + 1.05, GRANITE);
    prism(granite, [[WALL_X - 0.75, z0], [WALL_X + 0.12, z0], [WALL_X + 0.12, z1], [WALL_X - 0.75, z1]], PROM_Y + 1.05, PROM_Y + 1.2, [0.33, 0.31, 0.29]);
  }
  const g = 0.006; // mortar joint
  for (let course = 0; course < 3; course++) {
    const y0 = PROM_Y - 0.2 + course * 0.42, y1 = Math.min(PROM_Y + 1.05, y0 + 0.42);
    const off = course % 2 ? 0.6 : 0;
    for (let z = near0 - off; z < near1; z += 1.2) {
      const k = 0.85 + 0.25 * rnd();
      const za = Math.max(near0, z) + g, zb = Math.min(near1, z + 1.2) - g;
      if (zb <= za) continue;
      prism(granite, [[WALL_X - 0.6, za], [WALL_X, za], [WALL_X, zb], [WALL_X - 0.6, zb]], y0 + g, y1 - g, [GRANITE[0] * k, GRANITE[1] * k, GRANITE[2] * k]);
    }
  }
  // the joints show as dark recesses behind the blocks
  prism(granite, [[WALL_X - 0.55, near0], [WALL_X - 0.05, near0], [WALL_X - 0.05, near1], [WALL_X - 0.55, near1]], PROM_Y - 0.2, PROM_Y + 1.05, [0.05, 0.05, 0.05]);
  for (let z = near0; z < near1; z += 1.8) {
    const k = 0.85 + 0.25 * rnd();
    const za = z + g, zb = Math.min(near1, z + 1.8) - g;
    // capstone with a small chamfer along the inner top edge
    prism(granite, [[WALL_X - 0.75, za], [WALL_X + 0.12, za], [WALL_X + 0.12, zb], [WALL_X - 0.75, zb]], PROM_Y + 1.05, PROM_Y + 1.17, [0.33 * k, 0.31 * k, 0.29 * k]);
    prism(granite, [[WALL_X - 0.72, za], [WALL_X + 0.12, za], [WALL_X + 0.12, zb], [WALL_X - 0.72, zb]], PROM_Y + 1.17, PROM_Y + 1.2, [0.33 * k, 0.31 * k, 0.29 * k]);
  }
}
// river face of the wall
prism(granite, [[WALL_X, -600], [WALL_X + 1.5, -600], [WALL_X + 1.5, 600], [WALL_X, 600]], -2, PROM_Y - 1.5, [0.16, 0.15, 0.14]);
const metal = new Soup();
const lamps: THREE.Vector3[] = [];
for (let z = -112; z <= 400; z += 28) {
  const x = WALL_X - 0.9;
  tube(metal, [[x, PROM_Y, z], [x, PROM_Y + 0.5, z], [x, PROM_Y + 4.6, z]], (i) => (i === 0 ? 0.16 : 0.07), [0.05, 0.05, 0.05], 8);
  beam(metal, [x, PROM_Y + 4.4, z - 0.6], [x, PROM_Y + 4.4, z + 0.6], 0.06, 0.06, [0.05, 0.05, 0.05]);
  for (const dz of [-0.6, 0.6]) lamps.push(new THREE.Vector3(x, PROM_Y + 4.15, z + dz));
}
scene.add(granite.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), "parapet"));
scene.add(metal.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.8 }), "lamp-posts"));
const globes = new Soup();
for (const p of lamps) sphere(globes, p.x, p.y, p.z, 0.22, [1, 1, 1], 12, 8);
scene.add(globes.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(1.0, 0.78, 0.5), emissiveIntensity: 14 }), "lamp-globes"));
// light from the nearest lamps
for (const p of lamps) {
  if (Math.abs(p.z - camZ) > 30) continue;
  const l = new THREE.PointLight(new THREE.Color(1.0, 0.74, 0.45), 160, 0, 2);
  l.position.copy(p).add(new THREE.Vector3(0, -0.3, 0));
  scene.add(l);
}

// ---- Lujiazui ---------------------------------------------------------------------
log("towers");
const facades: Facade[] = [
  facade("glass", { bands: true, seed: 11, glass: [0.12, 0.16, 0.19], lit: 0.1, flood: [0.85, 0.9, 1.0] }),
  facade("glass", { bands: true, seed: 13, glass: [0.28, 0.3, 0.31], lit: 0.22, wash: [0.55, 0.7, 1.0] }),
  facade("office", { bands: true, seed: 15, glass: [0.05, 0.06, 0.07], lit: 0.55 }),
  facade("residential", { seed: 17, glass: [0.05, 0.05, 0.06], lit: 0.4 }),
  facade("glass", { bands: true, seed: 19, glass: [0.08, 0.1, 0.12], lit: 0.06, flood: [0.75, 0.88, 1.0] }),
  facade("office", { bands: true, seed: 21, glass: [0.06, 0.05, 0.04], lit: 0.3, flood: [1.0, 0.55, 0.16] }),
  facade("glass", { bands: true, seed: 23, glass: [0.1, 0.13, 0.17], lit: 0.12, wash: [0.3, 0.5, 1.0] }),
  facade("glass", { bands: true, seed: 25, glass: [0.18, 0.2, 0.2], lit: 0.5, wash: [1.0, 0.95, 0.85] }),
  // floodlit towers, the look of the Lujiazui skyline at night: gold, warm white and cool white faces
  facade("office", { bands: true, seed: 27, glass: [0.06, 0.05, 0.04], lit: 0.15, flood: [1.0, 0.5, 0.14] }),
  facade("glass", { bands: true, seed: 29, glass: [0.1, 0.1, 0.1], lit: 0.15, flood: [1.0, 0.86, 0.66] }),
  facade("glass", { bands: true, seed: 31, glass: [0.1, 0.12, 0.14], lit: 0.12, flood: [0.7, 0.85, 1.0] }),
  facade("residential", { seed: 33, glass: [0.05, 0.05, 0.06], lit: 0.25, flood: [1.0, 0.6, 0.22] }),
  // a few towers washed in color, magenta and electric blue
  facade("glass", { bands: true, seed: 35, glass: [0.08, 0.06, 0.1], lit: 0.2, flood: [0.95, 0.2, 0.75] }),
  facade("glass", { bands: true, seed: 37, glass: [0.06, 0.08, 0.12], lit: 0.2, flood: [0.15, 0.45, 1.0] }),
  // 14: the World Financial Center's dark blue-grey glass, few lights on, a faint blue wash
  facade("glass", { bands: true, seed: 39, glass: [0.07, 0.09, 0.12], lit: 0.07, wash: [0.25, 0.45, 1.0] }),
  // 15 to 17: more floodlit variants so neighbouring towers don't share one window pattern
  facade("glass", { bands: true, seed: 41, glass: [0.09, 0.09, 0.1], lit: 0.25, flood: [1.0, 0.92, 0.78], bays: 20, floors: 44 }),
  facade("office", { bands: true, seed: 43, glass: [0.06, 0.05, 0.04], lit: 0.3, flood: [1.0, 0.72, 0.35], bays: 18, floors: 52 }),
  facade("glass", { bands: true, seed: 45, glass: [0.08, 0.1, 0.13], lit: 0.18, flood: [0.6, 0.9, 1.0], bays: 28, floors: 40 }),
];
const FLOOD = Number(params.get("flood") ?? 0.6);
facades.forEach((f, i) => { f.material.emissiveIntensity = Number(params.get("win") ?? 1.0) * (i === 0 || i === 5 || (i >= 8 && i !== 14) ? FLOOD : i === 4 ? 0.85 : 1); });
const towers = facades.map(() => new UVSoup());
const roofs = new Soup();
const tileOf = (fi: number, u = 0): { w: number; h: number; u: number } => ({ w: facades[fi].tileW, h: facades[fi].tileH, u });

// LED outlines on tower tops, in a few colors
const ledColors: [number, number, number][] = [[0.7, 0.85, 1.0], [0.25, 0.55, 1.0], [0.75, 0.3, 1.0], [1.0, 0.8, 0.55], [1.0, 0.12, 0.3], [0.15, 0.9, 1.0]];
const leds = ledColors.map(() => new Soup());
function outline(pts: [number, number][], y: number, li: number, t = 0.35): void {
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
    beam(leds[li], [ax, y, az], [bx, y, bz], t, t, [1, 1, 1]);
  }
}

const KEEP_OUT: [number, number, number][] = [[874, 33, 90], [1425, 255, 70], [1596, 555, 75], [1425, 722, 85], [700, 12, 75]];
function free(x: number, z: number, r: number): boolean {
  for (const [kx, kz, kr] of KEEP_OUT) if (Math.hypot(x - kx, z - kz) < kr + r) return false;
  // keep the view of the Oriental Pearl Tower clear from the camera, as it is from the Bund: it stands at the river's point
  {
    const cx = WALL_X - 1.2, cz = camZ, dx = 874 - cx, dz = 33 - cz, L = Math.hypot(dx, dz);
    const along = ((x - cx) * dx + (z - cz) * dz) / L, across = Math.abs((x - cx) * dz - (z - cz) * dx) / L;
    if (along > 0 && along < L - 40 && across < r + 50) return false;
  }
  return true;
}
// building-size LED screens, a Lujiazui signature: each a soft two-color gradient behind an LED grid
function screenTexture(a: RGB, b: RGB, seed: number): THREE.DataTexture {
  const W2 = 48, H2 = 96, d = new Uint8Array(W2 * H2 * 4);
  const sn = createNoise("screen" + seed);
  for (let j = 0; j < H2; j++) for (let i = 0; i < W2; i++) {
    const t = Math.min(1, Math.max(0, j / H2 + 0.25 * sn.noise2(i / 20, j / 30)));
    const grid = i % 3 === 0 || j % 3 === 0 ? 0.55 : 1;
    const k = (j * W2 + i) * 4;
    for (let c = 0; c < 3; c++) d[k + c] = Math.min(255, (a[c] * (1 - t) + b[c] * t) * grid * 255);
    d[k + 3] = 255;
  }
  const tx = new THREE.DataTexture(d, W2, H2, THREE.RGBAFormat);
  tx.colorSpace = THREE.SRGBColorSpace; tx.magFilter = THREE.LinearFilter; tx.needsUpdate = true;
  return tx;
}
const SCREENS: [RGB, RGB][] = [[[0.9, 0.2, 0.6], [0.2, 0.3, 1.0]], [[0.1, 0.8, 1.0], [0.1, 0.25, 0.9]], [[1.0, 0.6, 0.2], [0.9, 0.15, 0.2]]];
const screenSoups = SCREENS.map(() => new UVSoup());
let screensLeft = 8;
const CAM_XZ: [number, number] = [WALL_X - 1.2, camZ];
const fins = new Soup();
const VIEW_B = (Number(params.get("bearing") ?? 103) * Math.PI) / 180;
const inView = (x: number, z: number, deg: number) => {
  const dx = x - CAM_XZ[0], dz = z - CAM_XZ[1], dl = Math.hypot(dx, dz);
  return (dx * Math.sin(VIEW_B) - dz * Math.cos(VIEW_B)) / dl > Math.cos((deg * Math.PI) / 180);
};
/** Put a screen on the face of a footprint that looks most toward the camera. */
function screenOn(pts: [number, number][], y0: number, y1: number, si: number): void {
  let best = -1, bi = 0;
  let cx = 0, cz = 0; for (const [px, pz] of pts) { cx += px; cz += pz; } cx /= pts.length; cz /= pts.length;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx2, bz2] = pts[(i + 1) % pts.length];
    const mx = (ax + bx2) / 2, mz = (az + bz2) / 2;
    const nx = mx - cx, nz = mz - cz, nl = Math.hypot(nx, nz);
    const vx = CAM_XZ[0] - mx, vz = CAM_XZ[1] - mz, vl = Math.hypot(vx, vz);
    const len = Math.hypot(bx2 - ax, bz2 - az);
    const sc = ((nx * vx + nz * vz) / (nl * vl)) * Math.min(1, len / 30);
    if (sc > best) { best = sc; bi = i; }
  }
  const [ax, az] = pts[bi], [bx2, bz2] = pts[(bi + 1) % pts.length];
  const mx = (ax + bx2) / 2, mz = (az + bz2) / 2;
  const ox = (mx - cx), oz = (mz - cz), ol = Math.hypot(ox, oz);
  const off = (q: number) => q * 0.4 / ol; // 0.4 m proud of the facade
  const p0: V3 = [ax + (bx2 - ax) * 0.06 + off(ox), y0, az + (bz2 - az) * 0.06 + off(oz)];
  const p1: V3 = [ax + (bx2 - ax) * 0.94 + off(ox), y0, az + (bz2 - az) * 0.94 + off(oz)];
  const s2 = screenSoups[si], white: RGB = [1, 1, 1];
  const a = s2.vt(p0[0], y0, p0[2], white, 0, 0), b = s2.vt(p1[0], y0, p1[2], white, 1, 0);
  const c = s2.vt(p1[0], y1, p1[2], white, 1, 1), d = s2.vt(p0[0], y1, p0[2], white, 0, 1);
  // wind it so the lit side faces outward
  const e1x = p1[0] - p0[0], e1z = p1[2] - p0[2];
  const nxw = -e1z, nzw = e1x; // normal of (a, b, c) for y up
  if (nxw * ox + nzw * oz > 0) s2.quad(a, b, c, d); else s2.quad(d, c, b, a);
}
const crowns = new Soup();
/** A convex footprint capped by a plane that rises `rise` metres along `dir`, its top edges lit. */
function slopedCap(pts: [number, number][], y0: number, rise: number, dir: [number, number], li: number): void {
  let cx = 0, cz = 0; for (const [px, pz] of pts) { cx += px; cz += pz; } cx /= pts.length; cz /= pts.length;
  const pr = pts.map(([px, pz]) => (px - cx) * dir[0] + (pz - cz) * dir[1]);
  const lo = Math.min(...pr), hi = Math.max(...pr);
  const yt = pr.map((q) => y0 + rise * (q - lo) / (hi - lo || 1));
  const glass: RGB = [0.1, 0.12, 0.14];
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    const [ax, az] = pts[i], [bx2, bz2] = pts[j];
    if (Math.max(yt[i], yt[j]) - y0 < 0.05) continue;
    const ox = (ax + bx2) / 2 - cx, oz = (az + bz2) / 2 - cz;
    const q: V3[] = [[ax, y0, az], [bx2, y0, bz2], [bx2, yt[j], bz2], [ax, yt[i], az]];
    poly(crowns, yt[i] - y0 < 0.05 ? [q[0], q[1], q[2]] : yt[j] - y0 < 0.05 ? [q[0], q[1], q[3]] : q, glass, [ox, 0, oz]);
    beam(leds[li], [ax, yt[i], az], [bx2, yt[j], bz2], 0.3, 0.3, [1, 1, 1]);
  }
  poly(crowns, pts.map(([px, pz], i) => [px, yt[i], pz] as V3), glass, [0, 1, 0]);
}
/** A floodlit pyramid roof: each face glows gold from lights at its base, with a mast on the apex. */
const goldCrowns = new Soup();
function pyramidCap(pts: [number, number][], y0: number, rise: number): void {
  let cx = 0, cz = 0; for (const [px, pz] of pts) { cx += px; cz += pz; } cx /= pts.length; cz /= pts.length;
  const apex: V3 = [cx, y0 + rise, cz];
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx2, bz2] = pts[(i + 1) % pts.length];
    poly(goldCrowns, [[ax, y0, az], [bx2, y0, bz2], apex], [1, 1, 1], [(ax + bx2) / 2 - cx, rise * 0.5, (az + bz2) / 2 - cz]);
  }
  tube(roofs, [[cx, y0 + rise - 1, cz], [cx, y0 + rise + 6 + rise * 0.5, cz]], (i) => (i === 0 ? 0.6 : 0.12), [0.6, 0.6, 0.6], 6, true);
}
/** Vertical aluminium fins proud of each flat face, so the fronts have depth and catch light. */
function finsOn(pts: [number, number][], y0: number, y1: number, spacing: number): void {
  let cx = 0, cz = 0; for (const [px, pz] of pts) { cx += px; cz += pz; } cx /= pts.length; cz /= pts.length;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx2, bz2] = pts[(i + 1) % pts.length];
    const len = Math.hypot(bx2 - ax, bz2 - az);
    if (len < 6) continue;
    const mx = (ax + bx2) / 2, mz = (az + bz2) / 2, ox = mx - cx, oz = mz - cz, ol = Math.hypot(ox, oz);
    const n2 = Math.floor(len / spacing);
    for (let k = 1; k < n2; k++) {
      const t = k / n2;
      const x = ax + (bx2 - ax) * t + ox / ol * 0.3, z = az + (bz2 - az) * t + oz / ol * 0.3;
      beam(fins, [x, y0, z], [x, y1, z], 0.25, 0.6, [0.16, 0.17, 0.18], [ox / ol, 0, oz / ol]);
    }
  }
}
// lit company signs near the tops of towers, facing the river: a dark panel with blocky characters
const signColors: RGB[] = [[1.0, 0.08, 0.1], [1.0, 0.95, 0.9], [1.0, 0.2, 0.7], [0.2, 0.85, 1.0]];
const signs = signColors.map(() => new Soup());
const signBacks = new Soup();
function signOn(pts: [number, number][], top: number, x: number, z: number): void {
  const pr = mulberry32(Math.floor(Math.abs(x * 131 + z * 17)) + 7);
  let mnx = Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [px, pz] of pts) { mnx = Math.min(mnx, px); z0 = Math.min(z0, pz); z1 = Math.max(z1, pz); }
  const zc = (z0 + z1) / 2, w = Math.min(0.7 * (z1 - z0), 32), hgt = w * (0.28 + 0.1 * pr());
  const yt = top - 3, yb = yt - hgt, xf = mnx - 1.2;
  const ci = Math.floor(pr() * signColors.length);
  poly(signBacks, [[xf, yb - 0.6, zc - w / 2 - 0.6], [xf, yb - 0.6, zc + w / 2 + 0.6], [xf, yt + 0.6, zc + w / 2 + 0.6], [xf, yt + 0.6, zc - w / 2 - 0.6]], [0.02, 0.02, 0.02], [-1, 0, 0]);
  const n = 2 + Math.floor(pr() * 3), cw = w / n;
  for (let c = 0; c < n; c++) {
    const za = zc - w / 2 + c * cw + cw * 0.12, zb = za + cw * 0.76;
    const strokes = 3 + Math.floor(pr() * 3);
    for (let k = 0; k < strokes; k++) {
      const horiz = pr() < 0.5, th = hgt * 0.16;
      let q0: number, q1: number, y0: number, y1: number;
      if (horiz) { q0 = za + pr() * (zb - za) * 0.4; q1 = zb - pr() * (zb - za) * 0.4; y0 = yb + pr() * (hgt - th); y1 = y0 + th; }
      else { const q = za + pr() * (zb - za - th); q0 = q; q1 = q + th; y0 = yb + pr() * hgt * 0.4; y1 = yt - pr() * hgt * 0.4; }
      poly(signs[ci], [[xf - 0.2, y0, q0], [xf - 0.2, y0, q1], [xf - 0.2, y1, q1], [xf - 0.2, y1, q0]], [1, 1, 1], [-1, 0, 0]);
    }
  }
}
const placed: [number, number, number][] = [];
for (let i = 0; i < 6000 && placed.length < 240; i++) {
  const x = 560 + rnd() * 2600, z = -240 + rnd() * 2200;
  if (!pudong(x - 60, z) || !pudong(x, z - 60)) continue;
  const r = 14 + rnd() * 16;
  if (!free(x, z, r)) continue;
  if (placed.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < pr + r + 7)) continue;
  placed.push([x, z, r]);
  // taller toward the core around the three supertalls
  const core = Math.exp(-((x - 1350) ** 2 + (z - 380) ** 2) / (1000 * 1000));
  const h = 35 + 75 * rnd() + 175 * core * Math.pow(rnd(), 0.7);
  const fi0 = h > 110 ? [0, 1, 2, 6, 7, 8, 9, 10, 9, 8, 12, 13][Math.floor(rnd() * 12)] : [2, 3, 8, 11, 9, 0, 10, 11][Math.floor(rnd() * 8)];
  const vh = Math.abs(Math.sin(x * 2.71 + z * 1.37));
  const fi = vh < 0.5 ? ({ 9: 15, 8: 16, 10: 17 } as Record<number, number>)[fi0] ?? fi0 : fi0;
  const k = 0.75 + rnd() * 0.5;
  const tint: RGB = fi === 2 || fi === 3 || fi === 8 || fi === 11 || fi === 16 ? [0.55 * k, 0.53 * k, 0.5 * k] : [k, k, k * 1.05];
  const shape = rnd();
  let pts: [number, number][];
  if (shape < 0.2) {
    pts = [];
    for (let k2 = 0; k2 < 24; k2++) { const a = (k2 / 24) * Math.PI * 2; pts.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
  } else if (shape < 0.45) {
    const c = r * 0.35;
    pts = [[x - r + c, z - r], [x + r - c, z - r], [x + r, z - r + c], [x + r, z + r - c], [x + r - c, z + r], [x - r + c, z + r], [x - r, z + r - c], [x - r, z - r + c]];
  } else pts = rect(x, z, r * 2, r * (1.3 + rnd() * 0.7), rnd() * 0.5);
  let sx = 0, sz = 0; for (const [px, pz] of pts) { sx += px; sz += pz; } sx /= pts.length; sz /= pts.length;
  const shrink = (q: [number, number][], f: number) => q.map(([px, pz]) => [sx + (px - sx) * f, sz + (pz - sz) * f] as [number, number]);
  const u0 = rnd() * 80;
  let topY = GROUND_E + h, shaftBase = GROUND_E + 4;
  if (h > 110 && rnd() < 0.65) {
    // stepped tiers: the shaft narrows two or three times on the way up
    const tiers = 2 + Math.floor(rnd() * 2);
    let yb = GROUND_E - 0.5;
    for (let t = 0; t < tiers; t++) {
      const yt = t === tiers - 1 ? GROUND_E + h : GROUND_E + h * (0.45 + 0.5 * (t + 1) / tiers) * (0.9 + 0.1 * rnd());
      prism(towers[fi], pts, yb, yt, tint, tileOf(fi, u0), roofs, [0.12, 0.12, 0.12]);
      yb = yt;
      if (t < tiers - 1) { pts = shrink(pts, 0.84 + 0.06 * rnd()); shaftBase = yb + 0.5; }
    }
  } else {
    // some round and chamfered towers taper toward the top instead of rising as straight boxes
    const tapered = shape < 0.45 && h > 90 && Math.abs(Math.sin(x * 1.93 + z * 5.11)) < 0.4;
    if (tapered) {
      const base = pts, top = 0.7 + 0.12 * Math.abs(Math.sin(x * 0.7 + z * 0.3));
      loft(towers[fi], (t) => base.map(([px, pz]) => { const f = 1 - (1 - top) * t * t; return [sx + (px - sx) * f, sz + (pz - sz) * f] as [number, number]; }), (t) => GROUND_E - 0.5 + (h + 0.5) * t, 12, tint, tileOf(fi, u0));
      pts = shrink(pts, top);
    } else prism(towers[fi], pts, GROUND_E - 0.5, GROUND_E + h, tint, tileOf(fi, u0), roofs, [0.12, 0.12, 0.12]);
    if (h > 70 && shape >= 0.2 && fi < 8 && rnd() < 0.55 && !tapered) finsOn(pts, GROUND_E + 6, GROUND_E + h - 1, fi === 2 || fi === 3 ? 3.4 : 1.8);
    if (screensLeft > 0 && h > 80 && h < 220 && shape >= 0.2 && inView(x, z, 24) && rnd() < 0.45) { if (!tapered) screenOn(pts, GROUND_E + h * 0.3, GROUND_E + h * 0.85, screensLeft % 3); screensLeft--; }
  }
  if (h > 90 && shape >= 0.2 && rnd() < 0.45) {
    // a sloped glass crown, lit along its top edge
    const a = rnd() * Math.PI * 2;
    const rise = 8 + h * (0.06 + 0.08 * rnd());
    slopedCap(pts, topY, rise, [Math.cos(a), Math.sin(a)], Math.floor(rnd() * ledColors.length));
    topY += rise;
  }
  const capped = topY > GROUND_E + h + 0.01;
  if (h > 80 && rnd() < 0.45) {
    // lit corners: LED lines running up each corner (on fewer than half of these, picked by position)
    const li = Math.floor(rnd() * ledColors.length);
    const step = Math.max(1, Math.floor(pts.length / 8));
    if (Math.abs(Math.sin(x * 12.9898 + z * 78.233)) < 0.45) for (let c = 0; c < pts.length; c += step) beam(leds[li], [pts[c][0], shaftBase, pts[c][1]], [pts[c][0], GROUND_E + h, pts[c][1]], 0.3, 0.3, [1, 1, 1], [1, 0, 0]);
  }
  if (!capped && h > 160 && rnd() < 0.4) tube(roofs, [[sx, GROUND_E + h, sz], [sx, GROUND_E + h + 25 + rnd() * 30, sz]], (i) => (i === 0 ? 1.2 : 0.2), [0.5, 0.5, 0.52], 6, true);
  if (h > 120 && rnd() < 0.6) { const oc = Math.floor(rnd() * ledColors.length); if (Math.abs(Math.sin(x * 4.1 + z * 9.7)) < 0.6) outline(pts, GROUND_E + h - 0.4, oc); }
  let crowned = false;
  if (!capped && h > 90 && rnd() < 0.35) {
    // crown: a smaller lit box on top
    const inner = shrink(pts, 0.6);
    prism(towers[fi], inner, GROUND_E + h, GROUND_E + h + 8 + rnd() * 14, tint, tileOf(fi), roofs, [0.12, 0.12, 0.12]);
    crowned = true;
  }
  const hs = Math.abs(Math.sin(x * 7.31 + z * 3.17));
  if (!capped && !crowned && h > 70 && hs < 0.6) {
    // stepped setbacks: two narrower floors-worth of tower so the top isn't a bare flat box
    const s1 = 4 + hs * 10, s2 = 3 + hs * 7;
    prism(towers[fi], shrink(pts, 0.84), GROUND_E + h, GROUND_E + h + s1, tint, tileOf(fi), roofs, [0.12, 0.12, 0.12]);
    prism(towers[fi], shrink(pts, 0.62), GROUND_E + h + s1, GROUND_E + h + s1 + s2, tint, tileOf(fi), roofs, [0.12, 0.12, 0.12]);
    // a third of these finish in a floodlit pyramid roof, like the gold crowns across Lujiazui
    if (hs < 0.3) pyramidCap(shrink(pts, 0.62), GROUND_E + h + s1 + s2, 6 + h * 0.07);
    else if (hs < 0.42) {
      // or a gold-lit dome sitting on the last setback
      const rr = 0.36 * r;
      sphere(goldCrowns, sx, GROUND_E + h + s1 + s2, sz, rr, [1, 1, 1], 20, 12);
      tube(roofs, [[sx, GROUND_E + h + s1 + s2 + rr - 1, sz], [sx, GROUND_E + h + s1 + s2 + rr + 8, sz]], (i) => (i === 0 ? 0.5 : 0.1), [0.6, 0.6, 0.6], 6, true);
    }
  }
  if (h > 45 && Math.abs(Math.sin(x * 3.3 + z * 8.9)) < 0.55 && inView(x, z, 24)) signOn(pts, GROUND_E + h, x, z);
}
// low riverside blocks between the river walk and the towers, mostly floodlit
for (let i = 0, n2 = 0; i < 3000 && n2 < 110; i++) {
  const z = -240 + rnd() * 2000, x = bankX(z) + 55 + rnd() * 110;
  const r = 9 + rnd() * 12;
  if (!pudong(x - 30, z) || !free(x, z, r)) continue;
  if (placed.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < pr + r + 4)) continue;
  placed.push([x, z, r]); n2++;
  const h = 10 + rnd() * 26;
  const fi = [3, 1, 6, 3, 8, 3, 1][Math.floor(rnd() * 7)];
  const k = 0.7 + rnd() * 0.4;
  prism(towers[fi], rect(x, z, r * 2, r * (1.2 + rnd() * 0.8), rnd() * 0.4), GROUND_E - 0.5, GROUND_E + h, [0.55 * k, 0.53 * k, 0.5 * k], tileOf(fi, rnd() * 80), roofs, [0.12, 0.12, 0.12]);
}
// low riverside buildings and lit trees along the far bank
// warm walkway lamps, with every few in a festival color, and small colored lights in the riverside trees
const bankColors: RGB[] = [[1, 0.82, 0.6], [1, 0.25, 0.8], [0.25, 0.8, 1], [1, 0.75, 0.15], [0.4, 1, 0.45]];
const bankSoups = bankColors.map(() => new Soup());
for (let z = -250; z < 1800; z += 9) {
  const x = bankX(z) + 6;
  if (!pudong(x, z)) continue;
  const hz = Math.abs(Math.sin(z * 0.917));
  const ci = hz < 0.62 ? 0 : 1 + Math.floor(((hz - 0.62) / 0.38) * 3.999);
  sphere(bankSoups[ci], x, GROUND_E + 3.2, z, 0.45, [1, 1, 1], 6, 4);
}
{
  const lr = mulberry32(4242);
  for (let i = 0; i < 900; i++) {
    const z = -240 + lr() * 2000, x = bankX(z) + 10 + lr() * 40, y = GROUND_E + 4 + lr() * 9;
    if (!pudong(x, z)) continue;
    const c = lr();
    sphere(bankSoups[c < 0.35 ? 3 : c < 0.6 ? 1 : c < 0.8 ? 4 : 2], x, y, z, 0.32, [1, 1, 1], 5, 3);
  }
}
// the lit handrail along the Pudong riverside walk: a warm line just above the river wall
const railGlow = new Soup();
{
  let prev: V3 | null = null;
  for (let z = -250; z < 1800; z += 20) {
    const x = bankX(z) + 1.5;
    const p: V3 = [x, GROUND_E + 1.1, z];
    if (prev && pudong(x + 5, z)) beam(railGlow, prev, p, 0.25, 0.12, [1, 1, 1]);
    prev = p;
  }
}
scene.add(railGlow.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(1, 0.78, 0.5), emissiveIntensity: 6 }), "rail-glow"));
const trees = new Soup();
for (let i = 0; i < 1500; i++) {
  const z = -240 + rnd() * 2000, x = bankX(z) + 10 + rnd() * 40;
  if (!pudong(x, z) || !free(x, z, 4)) continue;
  broadleaf(trees, x, GROUND_E, z, { height: 9 + rnd() * 7, color: [0.02, 0.03, 0.015], bark: [0.05, 0.045, 0.04], clusters: 9 }, rnd);
}
scene.add(trees.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), "bank-trees"));

// ---- the four landmarks -----------------------------------------------------------
log("landmarks");
const white = new Soup();
// Oriental Pearl Tower
const PX = 874, PZ = 33, PY = GROUND_E;
{
  const cols = [0, 1, 2].map((k) => (k / 3) * Math.PI * 2 + Math.PI / 2);
  for (const a of cols) {
    const cx = PX + Math.cos(a) * 9, cz = PZ + Math.sin(a) * 9;
    tube(white, [[cx, PY - 1, cz], [cx, PY + 150, cz], [cx, PY + 292, cz]], 4.5, [0.15, 0.13, 0.17], 16);
    // inclined legs from the ground to the lower sphere
    const fx = PX + Math.cos(a + Math.PI / 3) * 62, fz = PZ + Math.sin(a + Math.PI / 3) * 62;
    tube(white, [[fx, PY - 1, fz], [PX + Math.cos(a + Math.PI / 3) * 14, PY + 80, PZ + Math.sin(a + Math.PI / 3) * 14]], 3.4, [0.15, 0.13, 0.17], 14);
  }
  tube(white, [[PX, PY + 290, PZ], [PX, PY + 350, PZ], [PX, PY + 410, PZ], [PX, PY + 468, PZ]], (i) => [4.2, 3.0, 1.6, 0.4][i], [0.7, 0.7, 0.7], 12, true);
  for (const y of [358, 380, 400, 420]) tube(white, [[PX, PY + y, PZ], [PX, PY + y + 1.2, PZ]], 3.4 - (y - 358) * 0.03, [0.75, 0.75, 0.75], 12);
}
// spheres: rose glass with a lattice of LEDs
function ledSphereTexture(): THREE.DataTexture {
  const S = 512, d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S * 48, v = y / S * 24;
    const fu = u - Math.floor(u), fv = v - Math.floor(v);
    const dot = Math.exp(-((fu - 0.5) ** 2 + (fv - 0.5) ** 2) / 0.02);
    const band = Math.floor(v) % 3 === 0 ? 0.6 : 0.25;
    const k = (y * S + x) * 4;
    // faint glow between the LEDs so the sphere still reads as dark glass with a lattice of lights
    const e = Math.min(1, 0.07 + 0.05 * Math.exp(-((fv - 0.5) ** 2) / 0.01) + dot * band * 1.8);
    d[k] = 255 * e; d[k + 1] = 255 * e; d[k + 2] = 255 * e; d[k + 3] = 255;
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}
const pearl = new UVSoup();
const sphereTile = { w: 160, h: 80 };
const arcade = new Soup(), globesC = new UVSoup();
sphere(pearl, PX, PY + 93, PZ, 25, [1, 1, 1], 48, 32, sphereTile);
sphere(pearl, PX, PY + 263, PZ, 22.5, [1, 1, 1], 48, 32, sphereTile);
sphere(pearl, PX, PY + 342, PZ, 7.5, [1, 1, 1], 24, 16, sphereTile);
for (const y of [130, 152, 174, 196, 218]) sphere(pearl, PX, PY + y, PZ, 6, [1, 1, 1], 20, 12, sphereTile);
for (const k of [0, 1, 2]) { const a = (k / 3) * Math.PI * 2 + Math.PI / 6; sphere(pearl, PX + Math.cos(a) * 30, PY + 12, PZ + Math.sin(a) * 30, 9, [1, 1, 1], 24, 16, sphereTile); }
scene.add(pearl.mesh(new THREE.MeshStandardMaterial({
  color: new THREE.Color(0.12, 0.05, 0.2), roughness: 0.12, metalness: 0.6,
  emissive: new THREE.Color(0.48, 0.02, 1.0), emissiveMap: ledSphereTexture(), emissiveIntensity: Number(params.get("pearl") ?? 1.3),
}), "pearl-spheres"));
// lit sections up the three columns between the spheres: the tower's brightest violet-white bands
const pearlRings = new Soup();
for (const a of [0, 1, 2].map((k) => (k / 3) * Math.PI * 2 + Math.PI / 2)) {
  const cx = PX + Math.cos(a) * 9, cz = PZ + Math.sin(a) * 9;
  for (let y = 124; y < 236; y += 19) tube(pearlRings, [[cx, PY + y, cz], [cx, PY + y + 8, cz]], 4.75, [1, 1, 1], 16);
  for (let y = 20; y < 60; y += 17) tube(pearlRings, [[cx, PY + y, cz], [cx, PY + y + 6, cz]], 4.75, [1, 1, 1], 16);
}
scene.add(pearlRings.mesh(new THREE.MeshStandardMaterial({ color: 0x110818, roughness: 0.5, emissive: new THREE.Color(0.55, 0.06, 1.0), emissiveIntensity: Number(params.get("pring") ?? 1.7) }), "pearl-rings"));
// violet floodlight on the columns and spire
scene.add(white.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, emissive: new THREE.Color(0.55, 0.06, 1.0), emissiveIntensity: Number(params.get("pcol") ?? 0.6) }), "pearl-columns"));

// Jin Mao: stepped tiers like a pagoda, crown lit gold
{
  const [jx, jz] = [1425, 255];
  const rot = 0.12;
  const chamfer = (s: number): [number, number][] => {
    const h = s / 2, c = s * 0.18;
    const p: [number, number][] = [[-h + c, -h], [h - c, -h], [h, -h + c], [h, h - c], [h - c, h], [-h + c, h], [-h, h - c], [-h, -h + c]];
    return p.map(([a, b]) => [jx + a * Math.cos(rot) - b * Math.sin(rot), jz + a * Math.sin(rot) + b * Math.cos(rot)]);
  };
  prism(towers[2], chamfer(78), GROUND_E - 0.5, GROUND_E + 26, [0.5, 0.5, 0.52], tileOf(2), roofs, [0.15, 0.15, 0.15]);
  const tiers: [number, number, number][] = [[26, 200, 53], [200, 248, 48], [248, 286, 44], [286, 316, 40], [316, 340, 36], [340, 358, 32], [358, 371, 28], [371, 381, 24], [381, 389, 20]];
  for (const [y0, y1, s] of tiers) {
    prism(towers[5], chamfer(s), GROUND_E + y0, GROUND_E + y1, [0.5, 0.48, 0.45], tileOf(5, 13), roofs, [0.2, 0.2, 0.2]);
    prism(roofs, chamfer(s + 3), GROUND_E + y1 - 0.8, GROUND_E + y1 + 0.4, [0.35, 0.35, 0.37]);
    outline(chamfer(s + 3.2), GROUND_E + y1 + 0.2, 3, y0 >= 248 ? 0.45 : 0.3);
    // the upper tiers glow solid gold under their floodlights, the pagoda crown you see from across the river
    if (y0 >= 286) prism(goldCrowns, chamfer(s + 0.4), GROUND_E + y0 + 0.5, GROUND_E + y1 - 0.9, [1, 1, 1]);
  }
  loft(roofs, (t) => chamfer(18 * (1 - t) + 2), (t) => GROUND_E + 389 + t * 10, 3, [0.4, 0.4, 0.42]);
  tube(roofs, [[jx, GROUND_E + 399, jz], [jx, GROUND_E + 421, jz]], (i) => (i === 0 ? 1.6 : 0.25), [0.6, 0.6, 0.62], 8, true);
}

// Shanghai World Financial Center: a square prism cut by two sweeping arcs, with the trapezoid opening at the top
{
  const [sx, sz] = [1596, 555];
  const D = 41; // half diagonal
  const f = (t: number) => Math.pow(t, 1.35);
  const ring = (t: number): [number, number][] => {
    const w = D * (1 - 0.88 * f(t));
    return [[sx, sz - D], [sx + w, sz], [sx, sz + D], [sx - w, sz]];
  };
  const top = 492, cut = 438;
  loft(towers[14], ring, (t) => GROUND_E - 0.5 + t * cut, 40, [0.82, 0.86, 0.9], tileOf(14, 31));
  const w = D * (1 - 0.88 * f(1)) + 0.01;
  // prongs either side of the opening and the bridge over it
  for (const s of [-1, 1]) {
    const za = sz + s * D, zb = sz + s * 24;
    prism(towers[14], [[sx - w, za], [sx + w, za], [sx + w, zb], [sx - w, zb]], GROUND_E + cut, GROUND_E + top - 10, [0.82, 0.86, 0.9], tileOf(14, 5), roofs, [0.3, 0.3, 0.32]);
  }
  prism(towers[14], [[sx - w, sz - D], [sx + w, sz - D], [sx + w, sz + D], [sx - w, sz + D]], GROUND_E + top - 10, GROUND_E + top, [0.82, 0.86, 0.9], tileOf(14, 9), roofs, [0.3, 0.3, 0.32]);
  // blue LED lines up the two sharp edges, which sweep in toward the top
  for (const s2 of [-1, 1]) {
    const edge: V3[] = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20; edge.push([sx, GROUND_E + t * cut, sz + s2 * (D + 0.3)]); }
    edge.push([sx, GROUND_E + top, sz + s2 * (D + 0.3)]);
    tube(leds[1], edge, 0.45, [1, 1, 1], 6);
  }
  // blue LED edges around the opening
  for (const x of [sx - w - 0.2, sx + w + 0.2]) {
    const pts: V3[] = [[x, GROUND_E + cut, sz - 24], [x, GROUND_E + top - 10, sz - 24], [x, GROUND_E + top - 10, sz + 24], [x, GROUND_E + cut, sz + 24], [x, GROUND_E + cut, sz - 24]];
    for (let i = 0; i < 4; i++) beam(leds[1], pts[i], pts[i + 1], 0.5, 0.5, [1, 1, 1]);
  }
}

const stCrown = new Soup();
// Shanghai Tower: a rounded triangle that twists 120 degrees and tapers as it rises, with a notch up one corner
{
  const [tx, tz] = [1425, 722];
  const R0 = 41, HT = 632, M = 72;
  const twist = (t: number) => (t * 120 * Math.PI) / 180 + 0.4;
  const radius = (t: number) => R0 * (1 - 0.46 * t - 0.12 * t * t);
  const ring = (t: number): [number, number][] => {
    const pts: [number, number][] = [];
    const rot = twist(t), R = radius(Math.min(t, 0.93));
    for (let k = 0; k < M; k++) {
      const a = (k / M) * Math.PI * 2;
      let r = R * (1 + 0.1 * Math.cos(3 * (a - rot)));
      const dn = Math.atan2(Math.sin(a - rot), Math.cos(a - rot));
      r *= 1 - 0.09 * Math.exp(-((dn / 0.07) ** 2));
      pts.push([tx + Math.cos(a) * r, tz + Math.sin(a) * r]);
    }
    return pts;
  };
  loft(towers[4], ring, (t) => GROUND_E - 0.5 + t * (HT - 50), 90, [0.85, 0.92, 0.98], tileOf(4, 7), false);
  // crown: the outer skin rises past the roof and narrows
  loft(stCrown, (t) => ring(1).map(([x, z]) => [tx + (x - tx) * (1 - 0.25 * t), tz + (z - tz) * (1 - 0.25 * t)] as [number, number]), (t) => GROUND_E + HT - 50 + t * 50, 6, [1, 1, 1]);
  // lit seam spiralling up the notch
  const seam: V3[] = [];
  for (let i = 0; i <= 80; i++) {
    const t = (i / 80) * 0.97;
    const rot = twist(t), R = radius(Math.min(t, 0.93)) * (1 + 0.1) * (1 - 0.09) + 0.4;
    seam.push([tx + Math.cos(rot) * R, GROUND_E + t * (HT - 50), tz + Math.sin(rot) * R]);
  }
  tube(leds[0], seam, 0.6, [1, 1, 1], 6);
  // zone bands every 15 floors
  for (let z = 1; z < 9; z++) {
    const t = z / 9;
    const pts = ring(t).map(([x, zz]) => [tx + (x - tx) * 1.012, tz + (zz - tz) * 1.012] as [number, number]);
    for (let i = 0; i < pts.length; i += 3) {
      const a = pts[i], b = pts[(i + 3) % pts.length];
      beam(leds[0], [a[0], GROUND_E + t * (HT - 50), a[1]], [b[0], GROUND_E + t * (HT - 50), b[1]], 0.25, 0.25, [1, 1, 1]);
    }
  }
}

scene.add(stCrown.mesh(new THREE.MeshStandardMaterial({ color: 0x0a0a10, roughness: 0.3, emissive: new THREE.Color(0.42, 0.1, 1.0), emissiveIntensity: 1.3, side: THREE.DoubleSide }), "shanghai-tower-crown"));
// the convention center at the river's point: a long floodlit hall with an arcade, and two glass globes
{
  const hx = 700, hz = 12, hw = 46, hd = 120, hh = 28;
  prism(towers[16], rect(hx, hz, hw, hd), GROUND_E - 0.5, GROUND_E + hh, [0.75, 0.73, 0.7], tileOf(16), roofs, [0.15, 0.15, 0.15]);
  // arcade: bright arches along the river face
  for (let z = hz - hd / 2 + 4; z < hz + hd / 2 - 4; z += 8) beam(arcade, [hx - hw / 2 - 0.3, GROUND_E + 1, z], [hx - hw / 2 - 0.3, GROUND_E + 9, z], 0.2, 3.4, [1, 1, 1], [-1, 0, 0]);
  for (const [gx, gz, gr] of [[hx + 4, hz - 44, 13], [hx + 4, hz + 44, 10]] as [number, number, number][]) {
    sphere(globesC, gx, GROUND_E + hh + gr * 0.9, gz, gr, [1, 1, 1], 40, 28, sphereTile);
  }
}

for (let i = 0; i < facades.length; i++) scene.add(towers[i].mesh(facades[i].material, "towers-" + i));
scene.add(arcade.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(1, 0.85, 0.6), emissiveIntensity: 5 }), "convention-arcade"));
scene.add(globesC.mesh(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.04, 0.06, 0.07), roughness: 0.06, metalness: 0.85, emissive: new THREE.Color(1.0, 0.72, 0.32), emissiveMap: ledSphereTexture(), emissiveIntensity: Number(params.get("cglobe") ?? 2.2) }), "convention-globes"));
signs.forEach((sg, i) => scene.add(sg.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(...signColors[i]), emissiveIntensity: Number(params.get("sign") ?? 3), side: THREE.DoubleSide }), "signs-" + i)));
scene.add(signBacks.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), "sign-backs"));
scene.add(goldCrowns.mesh(new THREE.MeshStandardMaterial({ color: 0x1a1206, roughness: 0.4, metalness: 0.6, emissive: new THREE.Color(1.0, 0.55, 0.14), emissiveIntensity: Number(params.get("gold") ?? 1.1), side: THREE.DoubleSide }), "gold-crowns"));
scene.add(crowns.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.7, side: THREE.DoubleSide }), "crowns"));
scene.add(fins.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.6 }), "fins"));
screenSoups.forEach((ss, i) => { if (ss.count) scene.add(ss.mesh(new THREE.MeshStandardMaterial({ color: 0x020202, roughness: 0.3, emissive: 0xffffff, emissiveMap: screenTexture(SCREENS[i][0], SCREENS[i][1], i), emissiveIntensity: 0.9 }), "screen-" + i)); });
log("screens placed", 8 - screensLeft, "fin tris", fins.idx.length / 3);
scene.add(roofs.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), "roofs"));
leds.forEach((s, i) => { if (s.count) scene.add(s.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(...ledColors[i]), emissiveIntensity: 3.5 }), "led-" + i)); });
bankSoups.forEach((b, i) => scene.add(b.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(...bankColors[i]), emissiveIntensity: i === 0 ? 6 : 9 }), "bank-lights-" + i)));

// Puxi across the bend and far Pudong: low lit blocks on the horizon
{
  for (let i = 0; i < 260; i++) {
    const x = 400 + rnd() * 5000, z = -900 - rnd() * 3000;
    const h = 15 + rnd() * 60 + (rnd() < 0.15 ? 80 : 0);
    const fi = 2 + Math.floor(rnd() * 2);
    const k = 0.4 + rnd() * 0.3;
    prism(towers[fi], rect(x, z, 20 + rnd() * 25, 20 + rnd() * 30, rnd()), GROUND_E - 0.5, GROUND_E + h, [k, k, k], tileOf(fi, rnd() * 80), roofs, [0.1, 0.1, 0.1]);
  }
}

// ---- boats on the river ---------------------------------------------------------
// Huangpu tour boats: a dark hull with a white sheer line, two or three decks
// wrapped in lit windows, colored LED trim on every roof edge, a wheelhouse and mast.
{
  const hull = new Soup(), white = new Soup(), boatLights = new Soup();
  // three kinds of cabin light so a deck reads as rooms, not a strip
  const PANE: [RGB, number][] = [[[1.0, 0.72, 0.42], 0.6], [[0.85, 0.9, 1.0], 0.45], [[1.0, 0.6, 0.3], 0.25]];
  const paneSoups = PANE.map(() => new Soup());
  const TRIM: RGB[] = [[1, 0.25, 0.6], [0.3, 0.6, 1], [1, 0.75, 0.4]];
  const deckLeds = TRIM.map(() => new Soup());
  const BOATS: [number, number, number, number][] = [[330, -60, 46, 2], [395, 140, 52, 3], [300, 230, 34, 2]];
  for (const [bx, bz, L, decks] of BOATS) {
    const B = L * 0.19;
    const outlineAt = (inset: number, bow: number, stern = 0): [number, number][] => {
      const hb = B / 2 - inset, z0 = bz - L / 2 + inset + stern, z1 = bz + L / 2 - inset - bow;
      const pts: [number, number][] = [[bx - hb, z0 + hb * 0.4], [bx - hb * 0.7, z0], [bx + hb * 0.7, z0], [bx + hb, z0 + hb * 0.4]];
      for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push([bx + hb * Math.cos(t * Math.PI / 2), z1 + (bow + hb * 1.2) * Math.sin(t * Math.PI / 2) * 0.999]); }
      for (let i = 6; i >= 0; i--) { const t = i / 6; pts.push([bx - hb * Math.cos(t * Math.PI / 2), z1 + (bow + hb * 1.2) * Math.sin(t * Math.PI / 2) * 0.999]); }
      // drop the duplicated tip
      return pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.01);
    };
    const hullPts = outlineAt(0, B * 0.4);
    prism(hull, hullPts, -0.9, 1.5, [0.03, 0.035, 0.045], undefined, null);
    prism(white, hullPts, 1.5, 1.9, [0.3, 0.3, 0.29], undefined, white, [0.08, 0.075, 0.07]);
    let y = 1.9;
    for (let d = 0; d < decks; d++) {
      const inset = 0.5 + d * 0.9, bow = B * 0.4 + L * (0.12 + d * 0.06);
      const stern = L * (0.03 + d * 0.07);
      const ring = outlineAt(inset, bow, stern);
      const hDeck = 2.5;
      // wall behind the glass, dimly lit from inside
      prism(white, ring, y, y + 0.55, [0.22, 0.22, 0.21]);
      prism(hull, ring.map(([x, z]) => [bx + (x - bx) * 0.995, bz + (z - bz) * 0.995] as [number, number]), y + 0.55, y + hDeck - 0.15, [0.04, 0.04, 0.04]);
      // window panes around the deck, 1.3 m wide with mullions
      for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i], [cx, cz] = ring[(i + 1) % ring.length];
        const len = Math.hypot(cx - ax, cz - az);
        const nx = (cz - az) / len, nz = -(cx - ax) / len; // outward for this winding
        const sgn = nx * ((ax + cx) / 2 - bx) + nz * ((az + cz) / 2 - bz) > 0 ? 1 : -1;
        const n = Math.max(1, Math.round(len / 1.3));
        for (let k = 0; k < n; k++) {
          const t0 = (k + 0.06) / n, t1 = (k + 0.94) / n;
          const p0x = ax + (cx - ax) * t0 + nx * sgn * 0.03, p0z = az + (cz - az) * t0 + nz * sgn * 0.03;
          const p1x = ax + (cx - ax) * t1 + nx * sgn * 0.03, p1z = az + (cz - az) * t1 + nz * sgn * 0.03;
          const r = hash(i * 37 + k, d * 11 + Math.floor(bx), Math.floor(bz) + 5);
          if (r < 0.12) continue; // a dark cabin
          const kind = r < 0.7 ? 0 : r < 0.88 ? 1 : 2;
          poly(paneSoups[kind], [[p0x, y + 0.85, p0z], [p1x, y + 0.85, p1z], [p1x, y + hDeck - 0.4, p1z], [p0x, y + hDeck - 0.4, p0z]], [1, 1, 1], [nx * sgn, 0, nz * sgn]);
        }
      }
      // roof slab with an overhang and LED trim along its edge
      const roof = outlineAt(inset - 0.25, bow - 0.2, stern - 0.2);
      prism(white, roof, y + hDeck - 0.15, y + hDeck + 0.1, [0.3, 0.3, 0.29], undefined, white, [0.1, 0.1, 0.1]);
      const li = (d + Math.floor(bx)) % 3;
      for (let i = 0; i < roof.length; i++) {
        const [ax, az] = roof[i], [cx, cz] = roof[(i + 1) % roof.length];
        beam(deckLeds[li], [ax, y + hDeck - 0.05, az], [cx, y + hDeck - 0.05, cz], 0.22, 0.22, [1, 1, 1]);
      }
      y += hDeck + 0.1;
    }
    // open top deck: railing posts and a rail around the last roof, and a raked funnel aft
    {
      const d = decks - 1, inset = 0.5 + d * 0.9 - 0.15, bow = B * 0.4 + L * (0.12 + d * 0.06), stern = L * (0.03 + d * 0.07);
      const rail = outlineAt(inset, bow, stern);
      for (let i = 0; i < rail.length; i++) {
        const [ax, az] = rail[i], [cx, cz] = rail[(i + 1) % rail.length];
        beam(white, [ax, y + 1.0, az], [cx, y + 1.0, cz], 0.06, 0.06, [0.55, 0.55, 0.53]);
        const len = Math.hypot(cx - ax, cz - az), np = Math.max(1, Math.round(len / 1.5));
        for (let k = 0; k < np; k++) { const t = k / np; const px = ax + (cx - ax) * t, pz = az + (cz - az) * t; beam(white, [px, y, pz], [px, y + 1.0, pz], 0.04, 0.04, [0.5, 0.5, 0.48]); }
      }
      const fz = bz - L / 2 + stern + L * 0.12;
      tube(white, [[bx, y, fz], [bx, y + 3.2, fz - 0.8]], 0.9, [0.25, 0.08, 0.06], 10, true);
    }
    // wheelhouse and mast
    box(white, bx - B * 0.25, y, bz + L * 0.05, bx + B * 0.25, y + 2, bz + L * 0.15, [0.8, 0.8, 0.78]);
    tube(white, [[bx, y + 2, bz + L * 0.1], [bx, y + 7, bz + L * 0.1]], 0.08, [0.6, 0.6, 0.6], 6);
    sphere(boatLights, bx, y + 7.1, bz + L * 0.1, 0.18, [1, 1, 1], 6, 4);
  }
  scene.add(hull.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.2 }), "hulls"));
  scene.add(white.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }), "boat-superstructure"));
  paneSoups.forEach((ps, i) => { if (ps.count) scene.add(ps.mesh(new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.05, emissive: new THREE.Color(...PANE[i][0]), emissiveIntensity: PANE[i][1] }), "boat-windows-" + i)); });
  deckLeds.forEach((d, i) => { if (d.count) scene.add(d.mesh(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(...TRIM[i]), emissiveIntensity: 2.2 }), "boat-leds-" + i)); });
  scene.add(boatLights.mesh(new THREE.MeshStandardMaterial({ color: 0, emissive: new THREE.Color(1, 0.9, 0.8), emissiveIntensity: 8 }), "boat-lights"));
}

// ---- camera and render ------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.AgXToneMapping;
document.body.appendChild(renderer.domElement);

const cam = new PhysicalCamera(Number(params.get("fov") ?? 38), W / H, 0.1, 20000);
const camPos = new THREE.Vector3(WALL_X - Number(params.get("back") ?? 1.2), PROM_Y + 1.65, camZ);
cam.position.copy(camPos);
const bearing = (Number(params.get("bearing") ?? 103) * Math.PI) / 180;
const pitch = (Number(params.get("pitch") ?? 12) * Math.PI) / 180;
cam.lookAt(camPos.x + Math.sin(bearing) * 1000, camPos.y + Math.tan(pitch) * 1000, camPos.z - Math.cos(bearing) * 1000);
cam.fStop = 5.6;
cam.focusDistance = 900;
cam.apertureBlades = 6;
cam.updateMatrixWorld();

const photo = new PhotoRenderer(renderer, {
  bounces: Number(params.get("bounces") ?? 4),
  haze: Number(params.get("haze") ?? 15000), hazeColor: 1, denoise: Number(params.get("dn") ?? 0.15), exposure: Number(params.get("exp") ?? 2.2),
  grain: 0.01, vignette: 0.25, saturation: Number(params.get("sat") ?? 1.2), contrast: Number(params.get("con") ?? 0.5), punch: Number(params.get("punch") ?? 1.45), bloom: Number(params.get("bloom") ?? 0.22), water: { level: 0, streak: Number(params.get("streak") ?? 0.5) },
});
log("bvh", scene.children.length, "objects");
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
// a slow move for video frames: t runs 0..1, a sideways dolly along the river wall with a slight turn
const ease = (t: number) => t * t * (3 - 2 * t);
w.setView = (t: number) => {
  const e = ease(t);
  const p = new THREE.Vector3(camPos.x, camPos.y + 0.5 * e, camZ + 6 - 12 * e);
  const b = bearing + ((-2 + 4 * e) * Math.PI) / 180;
  cam.position.copy(p);
  cam.lookAt(p.x + Math.sin(b) * 1000, p.y + Math.tan(pitch) * 1000, p.z - Math.cos(b) * 1000);
  photo.updateCamera();
  return [p.x, p.y, p.z];
};
w.physiaReady = true;
