/**
 * The Golden Gate at sunset from the Marin headlands, path traced. The
 * bridge, coastlines, hills, city blocks, towers, boats, grass and fog are all
 * built in code; positions follow the real layout (bridge on a north-south
 * line, north tower 640 m north of the centre, the city to the southeast).
 */
import * as THREE from "three";
import { PhysicalCamera } from "three-gpu-pathtracer";
import { createNoise, fbm2 } from "../../src/math/noise";
import { mulberry32, hashSeed } from "../../src/math/random";
import {
  PhotoRenderer, skyTexture, sunTransmittance, terrainMesh, erodedFbm, Soup, blade,
  UVSoup, facade, prism, rect, loft, tube, beam, box, poly, type Facade,
} from "../../src/photo/index";

const params = new URLSearchParams(location.search);
const W = Number(params.get("w") ?? 640), H = Number(params.get("h") ?? 360);
const t0 = performance.now();
const log = (...a: unknown[]) => console.log(((performance.now() - t0) / 1000).toFixed(1) + "s", ...a);
type RGB = [number, number, number];
type V3 = [number, number, number];

const n = createNoise("sf");
const n2 = createNoise("sf-detail");
const rnd = mulberry32(hashSeed("sf-scene"));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const pl = (pts: [number, number][], x: number) => {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const t = (x - x0) / (x1 - x0);
    return y0 + (y1 - y0) * (t * t * (3 - 2 * t));
  }
  return pts[pts.length - 1][1];
};
const gauss = (x: number, z: number, cx: number, cz: number, r: number) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r));

// x east, z south, y up, sea level 0. The bridge runs along x = 0.
const TOWER_Z = 640, ANCHOR_Z = 1005, CX = 14.5;

// ---- land -------------------------------------------------------------------
const NORTH: [number, number][] = [[-9000, -700], [-3000, -880], [-1200, -950], [-700, -900], [-420, -840], [-200, -770], [-40, -745], [120, -770], [300, -880], [600, -1090], [1200, -1400], [2000, -1900], [3000, -2700], [4500, -3800], [12000, -5200]];
const SOUTH: [number, number][] = [[-9000, 5200], [-5000, 3600], [-3500, 2600], [-2000, 2050], [-800, 1450], [-150, 1030], [300, 1070], [1500, 1390], [2600, 1310], [3500, 1220], [4000, 1060], [4600, 1150], [5400, 1120], [6000, 1010], [6700, 1300], [7300, 1700], [7450, 2300], [7550, 3400], [7900, 4500], [8500, 6000], [9500, 9000]];
const coastN = (x: number) => pl(NORTH, x) + 35 * fbm2(n, x / 420, 3.7, 4);
const coastS = (x: number) => pl(SOUTH, x) + 30 * fbm2(n, x / 380, 9.1, 4);
const eastShore = (z: number) => 13000 + 900 * Math.sin(z / 4200) + 400 * fbm2(n, z / 1500, 1.3, 3);

function deckY(z: number): number {
  const a = Math.abs(z);
  if (a <= TOWER_Z) return 67 + 6 * (1 - (z / TOWER_Z) ** 2);
  if (a <= ANCHOR_Z) return 67 - 2 * ((a - TOWER_Z) / (ANCHOR_Z - TOWER_Z));
  return 65;
}

function presidio(x: number, z: number): number {
  return smooth(-0.35, 0.1, fbm2(n2, x / 260, z / 260, 4)) * smooth(-900, -600, x) * (1 - smooth(1900, 2300, x)) * (1 - smooth(3300, 3700, z)) * smooth(60, 160, z - coastS(x));
}

function ground(x: number, z: number): number {
  const dN = coastN(x) - z, dS = z - coastS(x), dE = x - eastShore(z);
  let h: number;
  if (dN > 0) {
    // Battery Spencer: the knoll above the north tower, falling steeply to the water
    h = 100 * (1 - Math.exp(-dN / 65)) + Number(params.get("knoll") ?? 58) * gauss(x, z, -300, -945, 75) * smooth(0, 60, dN) + 270 * smooth(150, 2200, dN) * (0.55 + 0.45 * (0.5 + erodedFbm(n, x / 1500, z / 1500, 7)))
      + 22 * fbm2(n2, x / 260, z / 260, 5) * smooth(0, 120, dN);
  } else if (dS > 0) {
    h = 32 * smooth(0, 130, dS) + 12 * fbm2(n2, x / 350, z / 350, 4) * smooth(0, 200, dS)
      + 55 * gauss(x, z, 300, 1700, 650) + 45 * gauss(x, z, -1300, 2300, 700)
      + 80 * gauss(x, z, 500, 2100, 900) + 95 * gauss(x, z, 3800, 2450, 1100) + 70 * gauss(x, z, 5400, 1950, 420)
      + 62 * gauss(x, z, 6280, 1900, 280) + 82 * gauss(x, z, 6050, 2780, 450) + 60 * gauss(x, z, 2700, 4300, 550)
      + 250 * gauss(x, z, 3700, 7500, 1000) + 215 * gauss(x, z, 2200, 7200, 800) + 90 * gauss(x, z, 900, 5000, 1600)
      - 25 * gauss(x, z, 7100, 3150, 700);
    h = Math.max(h, 3 * smooth(0, 40, dS));
  } else if (dE > 0) {
    h = 25 * smooth(0, 300, dE) + 430 * smooth(1800, 5200, dE) * (0.6 + 0.4 * (0.5 + erodedFbm(n, x / 2500, z / 2500, 6)));
  } else {
    h = -14 - 30 * smooth(0, 1500, -Math.max(dN, dS, dE));
  }
  // the road through the headlands and the Presidio: cuts under the viaducts, road beds beyond
  const w = 1 - smooth(16, 70, Math.abs(x));
  if (w > 0) {
    if (z < -1240 && z > -2600) h = h + (64.7 - h) * w;
    else if (z <= -700 && z >= -1240) h = Math.min(h, h + (38 - h) * w);
    else if (z >= 990 && z < 1650) h = Math.min(h, h + (42 - h) * w);
    else if (z >= 1650 && z < 2600) h = h + (64.7 - h) * w;
  }
  return h;
}
// canopy over the Presidio forest (seen from kilometres away)
function height(x: number, z: number): number {
  const g = ground(x, z);
  const f = presidio(x, z);
  return f > 0.3 ? g + f * (16 + 6 * fbm2(n2, x / 20, z / 20, 3)) : g;
}

function color(x: number, z: number, y: number, slope: number, c: THREE.Color): void {
  const dN = coastN(x) - z, dS = z - coastS(x), dE = x - eastShore(z);
  const p = 0.5 + 0.5 * fbm2(n2, x / 90, z / 90, 4);
  const q = 0.5 + 0.5 * fbm2(n2, x / 13 + 30, z / 13, 3);
  if (dN <= 0 && dS <= 0 && dE <= 0) { c.setRGB(0.12, 0.11, 0.08); return; }
  if (dN > 0) {
    // dry headland grass with dark coastal scrub in the gullies, chert on the cliffs
    // spring: green grass and brush on the headland
    c.setRGB(0.09 + 0.05 * q, 0.15 + 0.06 * q, 0.04 + 0.02 * q);
    const scrub = smooth(0.45, 0.7, p + 0.25 * fbm2(n, x / 40, z / 40, 3));
    c.lerp(new THREE.Color(0.05, 0.065, 0.03), scrub * 0.9);
    const rock = smooth(0.35, 0.6, slope) + (1 - smooth(4, 25, dN)) * 0.6;
    if (rock > 0) c.lerp(new THREE.Color(0.24 + 0.05 * q, 0.15 + 0.03 * q, 0.1), clamp(rock, 0, 1));
    if (dN < 6) c.setRGB(0.1, 0.09, 0.07);
    return;
  }
  if (dS > 0) {
    if (presidio(x, z) > 0.3) { c.setRGB(0.03 + 0.012 * q, 0.048 + 0.015 * q, 0.026); return; }
    if (dS < 35) { c.setRGB(0.26 + 0.06 * q, 0.23 + 0.05 * q, 0.18 + 0.03 * q); return; } // beach and bluff
    // city floor: streets and yards between the buildings
    c.setRGB(0.09 + 0.04 * q, 0.1 + 0.035 * q, 0.08 + 0.03 * q);
    if (y > 190 || (x < 4200 && z > 5800 && z < 6300)) c.setRGB(0.13 + 0.05 * q, 0.13 + 0.04 * q, 0.07);
    return;
  }
  // East Bay: city near the shore, golden hills above
  c.setRGB(0.22 + 0.06 * q, 0.2 + 0.05 * q, 0.16);
  c.lerp(new THREE.Color(0.26, 0.2, 0.11), smooth(1500, 3000, dE));
}

// ---- camera spot: Battery Spencer, above the north end of the bridge ---------
const camX = Number(params.get("cx") ?? -300), camZ = Number(params.get("cz") ?? -940);
const camGround = height(camX, camZ);
const camY = camGround + 1.65 + Number(params.get("lift") ?? 1.0); // standing at the edge of the battery
log("camera ground", camGround.toFixed(1), "at", camX, camZ.toFixed(0));

const scene = new THREE.Scene();
const sunDir = new THREE.Vector3(-0.8596, Number(params.get("sy") ?? 0.085), 0.4963).normalize();
log("sky");
const cloudN = createNoise("sf-clouds");
const sky = skyTexture({
  sun: sunDir, width: 1024, height: 512, intensity: 22, turbidity: 2.1,
  clouds: (d) => {
    const t = 1 / Math.max(0.05, d.y);
    const u = d.x * t * 0.6, v = d.z * t * 0.6;
    const f = fbm2(cloudN, u * 1.2, v * 5, 6);
    return smooth(0.3, 0.6, f) * smooth(0.03, 0.15, d.y) * 0.7;
  },
});
// dusk, a few minutes after sunset: no direct sun, a clear sky from deep blue overhead
// to a pink band along the horizon, a little brighter toward where the sun went down
const TW = params.get("tw") !== "0";
function twilightSky(width: number, height: number): THREE.DataTexture {
  const data = new Float32Array(width * height * 4);
  const K = Number(params.get("skyk") ?? 1);
  const zen = [0.02, 0.14, 0.58], mid = [0.13, 0.36, 0.78], hor = [0.85, 0.6, 0.55];
  const sunAz = Math.atan2(sunDir.z, sunDir.x);
  for (let y = 0; y < height; y++) {
    const theta = (1 - (y + 0.5) / height) * Math.PI;
    const dy = Math.cos(theta);
    for (let x = 0; x < width; x++) {
      const ang = ((x + 0.5) / width) * Math.PI * 2 - Math.PI;
      const i = (y * width + x) * 4;
      if (dy < 0) { const g = Math.max(0, 1 + dy * 8); for (let k = 0; k < 3; k++) data[i + k] = K * (0.04 + 0.2 * g) * hor[k]; data[i + 3] = 1; continue; }
      const t = Math.pow(dy, 0.45);
      const near = Math.cos(ang - sunAz) * 0.5 + 0.5;
      const glow = 1 + 0.9 * Math.pow(near, 3) * Math.exp(-dy * 6);
      const pink = Math.exp(-dy * 16) * (0.55 + 0.45 * (1 - near));
      for (let k = 0; k < 3; k++) {
        const up = smooth(0.35, 0.9, t);
        const base = mid[k] + (zen[k] - mid[k]) * up;
        data[i + k] = K * (base + (hor[k] - base) * Math.min(1, pink)) * glow;
      }
      data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
const skyUsed = TW ? twilightSky(1024, 512) : sky;
scene.background = skyUsed;
scene.environment = skyUsed;
const sunColor = sunTransmittance(sunDir, 2.1);
const sun = new THREE.DirectionalLight(sunColor, TW ? 0 : 6);
sun.position.copy(sunDir).multiplyScalar(1000);
(sun as THREE.DirectionalLight & { radius: number }).radius = 0.6;
scene.add(sun);

// view: toward the north tower with the city to its left
const yaw = (Number(params.get("yaw") ?? 27) * Math.PI) / 180;
const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
log("terrain");
const terrain = terrainMesh(height, color, {
  focus: [camX, camZ], extent: 24000, behind: 150, resolution: Number(params.get("res") ?? 1100), near: 0.3,
  yaw: Math.atan2(-fwd.x, -fwd.z),
});
scene.add(terrain);

// ---- water --------------------------------------------------------------------
function rippleNormals(size: number, rx: number, rz: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const rn = createNoise("bay-chop");
  const hs = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const u = (i / size) * Math.PI * 2, v = (j / size) * Math.PI * 2;
    hs[j * size + i] = rn.noise3(Math.cos(u) * 2, Math.sin(u) * 2, Math.cos(v) * 3 + Math.sin(v) * 2) * 0.55
      + rn.noise3(Math.cos(u) * 5 + 3, Math.sin(u) * 5, Math.sin(v) * 7) * 0.3
      + rn.noise3(Math.cos(u) * 12, Math.sin(u) * 12 + 7, Math.cos(v) * 15) * 0.15;
  }
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const dx = hs[j * size + ((i + 1) % size)] - hs[j * size + ((i - 1 + size) % size)];
    const dy = hs[((j + 1) % size) * size + i] - hs[((j - 1 + size) % size) * size + i];
    const nx = -dx * 1.6, ny = -dy * 1.6, l = Math.hypot(nx, ny, 1);
    const k = (j * size + i) * 4;
    data[k] = (nx / l * 0.5 + 0.5) * 255; data[k + 1] = (ny / l * 0.5 + 0.5) * 255; data[k + 2] = (1 / l * 0.5 + 0.5) * 255; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, rz);
  t.needsUpdate = true;
  return t;
}
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(60000, 60000).rotateX(-Math.PI / 2),
  new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.003, 0.02, 0.03), roughness: Number(params.get("wr") ?? 0.05), metalness: 0, ior: 1.333,
    normalMap: rippleNormals(256, 1500, 1300), normalScale: new THREE.Vector2(Number(params.get("wn") ?? 0.8), Number(params.get("wn") ?? 0.8)),
  }),
);
scene.add(water);

// ---- the bridge -----------------------------------------------------------------
log("bridge");
const ORANGE: RGB = [0.4, 0.048, 0.027];
const ORANGE_DARK: RGB = [0.3, 0.036, 0.022];
const CONCRETE: RGB = [0.13, 0.125, 0.12];
const ASPHALT: RGB = [0.055, 0.052, 0.05];
const steel = new Soup();
const concrete = new Soup();
const road = new Soup();

function cableY(z: number): number {
  const a = Math.abs(z);
  if (a <= TOWER_Z) return 76.5 + 152.5 * (z / TOWER_Z) ** 2;
  const s = clamp((a - TOWER_Z) / (ANCHOR_Z - TOWER_Z), 0, 1);
  return 229 + (66 - 229) * s - 12 * 4 * s * (1 - s);
}

// towers: two fluted legs that step in as they rise, portal struts above the deck, X bracing below
const TIERS: [number, number, number, number][] = [
  // y0, y1, width across (x), depth along (z)
  [13, 67, 9.6, 16.2], [67, 100, 8.9, 14.6], [100, 139, 8.1, 13.1], [139, 175, 7.3, 11.7], [175, 210, 6.6, 10.3], [210, 227.4, 6.1, 9.3],
];
function tower(tz: number): void {
  // pier
  const pierPts: [number, number][] = [];
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    pierPts.push([Math.cos(a) * 38 * (1 + 0.25 * Math.cos(a) ** 8), tz + Math.sin(a) * 22]);
  }
  prism(concrete, pierPts, -2, 13, CONCRETE);
  for (const side of [-1, 1]) {
    const cx = side * CX;
    for (const [y0, y1, wx, wz] of TIERS) {
      // two shafts with a recessed groove between them, read as vertical flutes
      prism(steel, rect(cx, tz - wz / 4 - 0.3, wx, wz / 2 - 0.6), y0, y1, ORANGE);
      prism(steel, rect(cx, tz + wz / 4 + 0.3, wx, wz / 2 - 0.6), y0, y1, ORANGE);
      prism(steel, rect(cx, tz, wx - 2.2, 1.4), y0, y1, ORANGE_DARK);
      // setback ledge
      prism(steel, rect(cx, tz, wx + 0.5, wz + 0.5), y1 - 0.8, y1, ORANGE);
    }
    // saddle housing on top
    prism(steel, rect(cx, tz, 5.2, 8), 227.4, 231, ORANGE);
  }
  // portal struts with recessed panels
  const inner = CX - 3.2;
  for (const [y0, y1] of [[91, 100], [130, 139], [166, 175], [199, 210], [222, 227.4]]) {
    prism(steel, rect(0, tz, inner * 2, 7.2), y0, y1, ORANGE);
    prism(steel, rect(0, tz, inner * 2 - 4, 8.0), y0 + 1.5, y1 - 1.5, ORANGE_DARK);
  }
  // below the deck: struts and X bracing
  for (const [y0, y1] of [[13, 17], [36, 39], [58, 62]]) prism(steel, rect(0, tz, CX * 2 - 6, 6), y0, y1, ORANGE);
  for (const [ya, yb] of [[17, 36], [39, 58]]) for (const dz of [-2.5, 2.5]) {
    beam(steel, [-CX + 4, ya, tz + dz], [CX - 4, yb, tz + dz], 1.2, 1.6, ORANGE_DARK, [0, 0, 1]);
    beam(steel, [CX - 4, ya, tz + dz], [-CX + 4, yb, tz + dz], 1.2, 1.6, ORANGE_DARK, [0, 0, 1]);
  }
}
tower(-TOWER_Z);
tower(TOWER_Z);

// anchorages
for (const s of [-1, 1]) {
  const z0 = s * ANCHOR_Z;
  const gy = Math.min(ground(0, z0 + s * 30), 20);
  prism(concrete, rect(0, z0 + s * 25, 62, 55), gy - 5, 66, CONCRETE);
  prism(concrete, rect(0, z0 + s * 25, 54, 48), 66, 69, [0.3, 0.29, 0.27]);
}

// deck: stiffening truss under the roadway, sidewalks, railings, lamps
const Z0 = -1245, Z1 = 1650, PANEL = 7.62;
for (let z = Z0; z < Z1; z += PANEL) {
  const za = z, zb = Math.min(z + PANEL, Z1);
  const ya = deckY(za), yb = deckY(zb);
  for (const side of [-1, 1]) {
    const x = side * 14;
    beam(steel, [x, ya - 0.7, za], [x, yb - 0.7, zb], 0.9, 1.2, ORANGE); // top chord
    beam(steel, [x, ya - 7.4, za], [x, yb - 7.4, zb], 0.9, 1.2, ORANGE); // bottom chord
    beam(steel, [x, ya - 7.4, za], [x, ya - 0.7, za], 0.55, 0.55, ORANGE, [0, 0, 1]); // post
    beam(steel, [x, ya - 7.2, za], [x, yb - 0.9, zb], 0.4, 0.45, ORANGE_DARK, [1, 0, 0]); // diagonal
  }
  // floor beams and lateral bracing
  beam(steel, [-14, ya - 7.4, za], [14, ya - 7.4, za], 0.6, 0.9, ORANGE_DARK, [0, 0, 1]);
  beam(steel, [-14, ya - 7.4, za], [14, yb - 7.4, zb], 0.35, 0.35, ORANGE_DARK, [0, 1, 0]);
  // roadway slab, sidewalks and curbs
  poly(road, [[-9.6, ya, za], [9.6, ya, za], [9.6, yb, zb], [-9.6, yb, zb]], ASPHALT, [0, 1, 0]);
  for (const side of [-1, 1]) {
    const a = side * 9.6, b = side * 13.6;
    poly(road, [[a, ya + 0.22, za], [b, ya + 0.22, za], [b, yb + 0.22, zb], [a, yb + 0.22, zb]], [0.32, 0.31, 0.29], [0, 1, 0]);
    poly(road, [[a, ya, za], [a, ya + 0.22, za], [a, yb + 0.22, zb], [a, yb, zb]], [0.3, 0.29, 0.27], [-side, 0, 0]);
  }
  poly(road, [[-14.2, ya - 0.6, za], [14.2, ya - 0.6, za], [14.2, yb - 0.6, zb], [-14.2, yb - 0.6, zb]], [0.08, 0.075, 0.07], [0, -1, 0]);
  // median barrier and lane lines
  beam(road, [0, ya + 0.45, za], [0, yb + 0.45, zb], 0.6, 0.9, [0.5, 0.48, 0.44]);
  for (const lx of [-6.4, -3.2, 3.2, 6.4]) if ((Math.round(z / PANEL) & 1) === 0)
    poly(road, [[lx - 0.08, ya + 0.02, za], [lx + 0.08, ya + 0.02, za], [lx + 0.08, ya + 0.02, za + 3], [lx - 0.08, ya + 0.02, za + 3]], [0.55, 0.53, 0.48], [0, 1, 0]);
}
// railings and lamp posts along both edges
for (const side of [-1, 1]) {
  const x = side * 13.75;
  for (let z = Z0; z < Z1; z += 2.5) {
    const y = deckY(z);
    beam(steel, [x, y + 0.22, z], [x, y + 1.35, z], 0.1, 0.12, ORANGE, [0, 0, 1]);
  }
  for (let z = Z0; z < Z1 - 12; z += 12) beam(steel, [x, deckY(z) + 1.35, z], [x, deckY(z + 12) + 1.35, z + 12], 0.16, 0.12, ORANGE);
  for (let z = Z0 + 20; z < Z1; z += 50.8) {
    const y = deckY(z);
    beam(steel, [x - side * 0.3, y + 0.2, z], [x - side * 0.3, y + 9, z], 0.22, 0.22, ORANGE, [0, 0, 1]);
    beam(steel, [x - side * 0.3, y + 9, z], [x - side * 2.4, y + 9.3, z], 0.18, 0.25, ORANGE, [0, 0, 1]);
  }
}
// main cables and suspenders
for (const side of [-1, 1]) {
  const x = side * CX;
  const path: V3[] = [];
  for (let z = -ANCHOR_Z - 10; z <= ANCHOR_Z + 10; z += 4) path.push([x, cableY(z) + 0.5, z]);
  tube(steel, path, 0.46, ORANGE, 10);
  for (let z = -ANCHOR_Z + 15; z < ANCHOR_Z - 15; z += 15.24) {
    if (Math.abs(Math.abs(z) - TOWER_Z) < 10) continue;
    const top = cableY(z), bot = deckY(z) - 0.7;
    if (top - bot < 2) continue;
    for (const dz of [-0.25, 0.25]) beam(steel, [x, bot, z + dz], [x, top, z + dz], 0.09, 0.09, ORANGE_DARK, [0, 0, 1]);
    // cable band
    beam(steel, [x, top - 0.1, z - 0.6], [x, top - 0.1, z + 0.6], 1.15, 1.15, ORANGE);
  }
}
// viaduct piers under the approaches
for (const [za, zb] of [[-1240, -1005], [1005, 1640]]) for (let z = za + 30; z < zb - 10; z += 45) {
  const g = ground(0, z);
  for (const side of [-1, 1]) prism(steel, rect(side * 14, z, 2.8, 2.8), g - 2, deckY(z) - 7.4, ORANGE);
  beam(steel, [-14, g + (deckY(z) - 7.4 - g) * 0.5, z], [14, g + (deckY(z) - 7.4 - g) * 0.5, z], 1.4, 1.4, ORANGE_DARK, [0, 0, 1]);
}
// traffic: cars and a few trucks in six lanes
const cars = new Soup();
const carCols: RGB[] = [[0.6, 0.6, 0.6], [0.02, 0.02, 0.02], [0.75, 0.75, 0.74], [0.08, 0.1, 0.16], [0.3, 0.02, 0.02], [0.35, 0.35, 0.36], [0.5, 0.48, 0.42]];
for (let i = 0; i < 170; i++) {
  const lane = Math.floor(rnd() * 6);
  const lx = [-8, -4.8, -1.6, 1.6, 4.8, 8][lane];
  const z = Z0 + 40 + rnd() * (Z1 - Z0 - 80);
  const y = deckY(z);
  const truck = rnd() < 0.08;
  const len = truck ? 11 : 4.4 + rnd() * 0.6, ht = truck ? 3.6 : 1.45 + rnd() * 0.2, wd = truck ? 2.5 : 1.85;
  const c = truck ? [0.7, 0.7, 0.68] as RGB : carCols[Math.floor(rnd() * carCols.length)];
  box(cars, lx - wd / 2, y + 0.3, z - len / 2, lx + wd / 2, y + ht * 0.6, z + len / 2, c);
  box(cars, lx - wd / 2 + 0.12, y + ht * 0.6, z - len / 2 + (truck ? 0 : 1.1), lx + wd / 2 - 0.12, y + ht, z + len / 2 - (truck ? 8 : 1.1), truck ? c : [0.03, 0.035, 0.04]);
}
const orangeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide });
scene.add(steel.mesh(orangeMat, "bridge-steel"));
scene.add(concrete.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), "bridge-concrete"));
scene.add(road.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), "bridge-road"));
scene.add(cars.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.4 }), "cars"));
log("bridge tris", (steel.idx.length + road.idx.length) / 3);

// ---- the city -------------------------------------------------------------------
log("city");
const houses = new Soup();
const roofs = new Soup();
const HOUSE: RGB[] = [[0.72, 0.7, 0.64], [0.66, 0.62, 0.52], [0.6, 0.6, 0.58], [0.55, 0.6, 0.62], [0.68, 0.64, 0.5], [0.62, 0.55, 0.5], [0.5, 0.52, 0.5], [0.7, 0.68, 0.66]];
const DT = [7050, 3050];
let nHouses = 0;
for (let bx = -3600; bx < 8200; bx += 145) {
  for (let bz = 1000; bz < 9800; bz += 104) {
    const x0 = bx + 10, x1 = bx + 135, z0 = bz + 10, z1 = bz + 94;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (cz - coastS(cx) < 50) continue;
    if (cx > eastShore(cz) - 50) continue;
    if (cx > -700 && cx < 2300 && cz < 3600) continue; // Presidio
    if (cx < -700 && cz - coastS(cx) < 220) continue; // Lands End and the coastal bluffs stay wild
    if (cx > 3750 && cx < 4350 && cz < 1350) continue; // Fort Mason
    if (cx < 4300 && cz > 5800 && cz < 6350) continue; // the park
    if (Math.hypot(cx - DT[0], cz - DT[1]) < 650) continue; // downtown towers go here
    const gy = ground(cx, cz);
    if (gy > 185) continue;
    if (Math.hypot(cx - camX, cz - camZ) > 12500) continue;
    const tall = Math.hypot(cx - DT[0], cz - DT[1]) < 1500 ? 0.45 : cz < 2600 && cx < 5000 ? 0.18 : 0.07;
    for (const row of [0, 1]) {
      let x = x0;
      while (x < x1 - 6) {
        const lw = 8 + rnd() * 9;
        const xe = Math.min(x1, x + lw);
        const depth = 22 + rnd() * 10;
        const za = row === 0 ? z0 : z1 - depth, zb = row === 0 ? z0 + depth : z1;
        const big = rnd() < tall;
        const ht = big ? 16 + rnd() * 30 : 7 + rnd() * 6;
        const by = Math.min(ground(x, za), ground(xe, za), ground(x, zb), ground(xe, zb)) - 0.5;
        const k = 0.85 + rnd() * 0.3;
        const base = HOUSE[Math.floor(rnd() * HOUSE.length)];
        const r = rnd();
        const roofC: RGB = r < 0.55 ? [0.32, 0.31, 0.3] : r < 0.85 ? [0.12, 0.11, 0.1] : [0.3, 0.13, 0.08];
        prism(houses, [[x, za], [xe, za], [xe, zb], [x, zb]], by, by + 0.5 + ht, [base[0] * k, base[1] * k, base[2] * k], undefined, roofs, roofC);
        x = xe + (rnd() < 0.2 ? 2 + rnd() * 3 : 0);
        nHouses++;
      }
    }
  }
}
log("houses", nHouses);
scene.add(houses.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), "houses"));
scene.add(roofs.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), "roofs"));

// downtown towers with facade textures
const facades: Facade[] = [
  facade("glass", { seed: 3, glass: [0.13, 0.17, 0.2] }),
  facade("glass", { seed: 5, glass: [0.32, 0.33, 0.33] }),
  facade("office", { seed: 7, glass: [0.06, 0.07, 0.08] }),
  facade("office", { seed: 9, glass: [0.05, 0.06, 0.06] }),
];
const towers = facades.map(() => new UVSoup());
const towerRoofs = new Soup();
function placeTower(fi: number, pts: [number, number][], h: number, tint: RGB, gy?: number): void {
  const [cx, cz] = pts[0];
  const y0 = (gy ?? ground(cx, cz)) - 1;
  const f = facades[fi];
  // setbacks for tall ones
  if (h > 120 && rnd() < 0.5) {
    prism(towers[fi], pts, y0, y0 + h * 0.7, tint, { w: f.tileW, h: f.tileH, u: rnd() * 50 }, towerRoofs, [0.3, 0.3, 0.3]);
    let sx = 0, sz = 0; for (const [x, z] of pts) { sx += x; sz += z; } sx /= pts.length; sz /= pts.length;
    const inset = pts.map(([x, z]) => [sx + (x - sx) * 0.78, sz + (z - sz) * 0.78] as [number, number]);
    prism(towers[fi], inset, y0 + h * 0.7, y0 + h, tint, { w: f.tileW, h: f.tileH, u: rnd() * 50 }, towerRoofs, [0.3, 0.3, 0.3]);
  } else prism(towers[fi], pts, y0, y0 + h, tint, { w: f.tileW, h: f.tileH, u: rnd() * 50 }, towerRoofs, [0.3, 0.3, 0.3]);
}
for (let i = 0; i < 260; i++) {
  const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 950;
  const cx = DT[0] + Math.cos(a) * r * 1.1, cz = DT[1] + Math.sin(a) * r;
  if (cz - coastS(cx) < 30 || cx > 7480) continue;
  const centre = 1 - r / 950;
  const h = 30 + 50 * rnd() + 150 * Math.pow(rnd(), 2.2) * centre;
  const w = 24 + rnd() * 22, d = 24 + rnd() * 28;
  const rot = cz > DT[1] + 150 ? Math.PI / 4 : 0.02;
  const fi = h > 90 ? Math.floor(rnd() * 4) : 2 + Math.floor(rnd() * 2);
  const k = 0.8 + rnd() * 0.4;
  const tint: RGB = fi >= 2 ? [0.62 * k, 0.6 * k, 0.55 * k] : [k, k, k];
  placeTower(fi, rect(cx, cz, w, d, rot), h, tint);
}
// landmarks: Salesforce Tower, Transamerica Pyramid, 555 California, 181 Fremont, Coit Tower
{
  const [sx, sz] = [7120, 3330];
  const gy = ground(sx, sz) - 1;
  const ring = (t: number) => {
    const half = 27 - 5 * t;
    const pts: [number, number][] = [];
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      const r = half / Math.pow(Math.pow(Math.abs(c), 4) + Math.pow(Math.abs(s), 4), 0.25);
      pts.push([sx + c * r, sz + s * r]);
    }
    return pts;
  };
  loft(towers[1], ring, (t) => gy + t * 300, 30, [1.25, 1.25, 1.22], { w: facades[1].tileW, h: facades[1].tileH });
  const crown = (t: number) => ring(1).map(([x, z]) => [sx + (x - sx) * (1 - 0.65 * t), sz + (z - sz) * (1 - 0.65 * t)] as [number, number]);
  loft(towerRoofs, crown, (t) => gy + 300 + t * 26, 6, [0.62, 0.62, 0.6]);
}
{
  const [px, pz] = [6540, 2710];
  const gy = ground(px, pz) - 1;
  const f = facades[2];
  loft(towers[2], (t) => rect(px, pz, 53 * (1 - t) + 1, 53 * (1 - t) + 1), (t) => gy + t * 212, 12, [1.0, 0.98, 0.92], { w: f.tileW, h: f.tileH });
  for (const s of [-1, 1]) prism(towers[2], rect(px + s * 17, pz, 9, 14), gy + 140, gy + 222, [1.0, 0.98, 0.92], { w: f.tileW, h: f.tileH }, towerRoofs, [0.8, 0.78, 0.74]);
  tube(towerRoofs, [[px, gy + 208, pz], [px, gy + 260, pz]], (i) => (i === 0 ? 1.6 : 0.2), [0.75, 0.74, 0.7], 6);
}
placeTower(3, rect(6700, 2860, 45, 30, 0.1), 237, [0.18, 0.13, 0.12]);
placeTower(0, rect(7240, 3240, 32, 32, Math.PI / 4), 245, [0.9, 0.95, 1.0]);
placeTower(0, rect(7090, 3190, 36, 36, Math.PI / 4), 197, [1.05, 1.05, 1.05]);
placeTower(1, rect(6820, 2930, 38, 38), 211, [0.95, 0.95, 0.95]);
for (let i = 0; i < 4; i++) placeTower(2, rect(7140 + i * 70, 2720 + i * 25, 26, 70, 0.3), 120 + i * 15, [0.75, 0.73, 0.68]);
{
  const gy = ground(6280, 1900);
  const ring = (t: number) => { const pts: [number, number][] = []; for (let k = 0; k < 20; k++) { const a = (k / 20) * Math.PI * 2; const r = 5.5 + (k & 1) * 0.6 - 0.4 * t; pts.push([6280 + Math.cos(a) * r, 1900 + Math.sin(a) * r]); } return pts; };
  loft(houses, ring, (t) => gy - 1 + t * 66, 4, [0.68, 0.65, 0.58]);
}
for (let i = 0; i < facades.length; i++) scene.add(towers[i].mesh(facades[i].material, "towers-" + i));
scene.add(towerRoofs.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }), "tower-roofs"));

// Sutro Tower on its hill: three legs, cross arms, red and white bands
{
  const s = new Soup();
  const [tx, tz] = [2140, 7370];
  const gy = ground(tx, tz);
  const legs = [0, 1, 2].map((k) => (k / 3) * Math.PI * 2 + 0.3);
  const legAt = (a: number, y: number): V3 => {
    const t = y / 298;
    const r = t < 0.6 ? 22 * (1 - t / 0.6) + 5 * (t / 0.6) : 5 + 12 * ((t - 0.6) / 0.4) ** 1.4;
    return [tx + Math.cos(a) * r, gy + y, tz + Math.sin(a) * r];
  };
  for (const a of legs) for (let y = 0; y < 298; y += 18.6) {
    const band = Math.floor(y / 18.6) & 1;
    beam(s, legAt(a, y), legAt(a, y + 18.6), 2.2, 2.2, band ? [0.55, 0.06, 0.04] : [0.7, 0.7, 0.68]);
  }
  for (const y of [60, 120, 180, 230]) for (let k = 0; k < 3; k++) beam(s, legAt(legs[k], y), legAt(legs[(k + 1) % 3], y), 1.2, 1.2, [0.6, 0.6, 0.58]);
  scene.add(s.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), "sutro"));
}

// sailboats in the bay
{
  const s = new Soup();
  for (const [bx, bz, a] of [[1700, -250, 0.4], [2900, 350, 1.9], [1100, -600, 2.8], [3600, -900, 0.9]]) {
    const dx = Math.cos(a), dz = Math.sin(a);
    const L = 11, B = 3.4;
    const hull: [number, number][] = [[bx + dx * L / 2, bz + dz * L / 2], [bx - dz * B / 2, bz + dx * B / 2], [bx - dx * L / 2 - dz * B / 2.5, bz - dz * L / 2 + dx * B / 2.5], [bx - dx * L / 2 + dz * B / 2.5, bz - dz * L / 2 - dx * B / 2.5], [bx + dz * B / 2, bz - dx * B / 2]];
    prism(s, hull, -0.3, 1.2, [0.8, 0.8, 0.78]);
    tube(s, [[bx, 1.2, bz], [bx, 16, bz]], 0.12, [0.6, 0.6, 0.6], 6);
    poly(s, [[bx, 2, bz], [bx, 15.5, bz], [bx - dx * 5, 2.2, bz - dz * 5]], [0.85, 0.84, 0.8], [-dz, 0, dx]);
    poly(s, [[bx, 2, bz], [bx - dx * 5, 2.2, bz - dz * 5], [bx, 15.5, bz]], [0.85, 0.84, 0.8], [dz, 0, -dx]);
    poly(s, [[bx + 0.1, 2.5, bz], [bx + dx * 5.2, 1.4, bz + dz * 5.2], [bx + 0.1, 14.8, bz]], [0.82, 0.82, 0.78], [-dz, 0, dx]);
  }
  scene.add(s.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide }), "boats"));
}

// ---- foreground: headland grass and coastal scrub --------------------------------
log("foreground");
const fg = new Soup();
for (let i = 0; i < 170000; i++) {
  const r = 0.5 + Math.pow(rnd(), 2.2) * 110;
  const a = yaw + (rnd() - 0.5) * 2.6;
  const x = camX + Math.sin(a) * r, z = camZ + Math.cos(a) * r;
  if (coastN(x) - z < 20) continue;
  const y = ground(x, z);
  const p = 0.5 + 0.5 * fbm2(n2, x / 4, z / 4, 3);
  const far = smooth(20, 110, r);
  const h = (0.2 + 0.45 * p * p + rnd() * 0.15) * (1 + far);
  const g = rnd();
  blade(fg, x, y - 0.03, z, h, (0.005 + 0.005 * rnd()) * (1 + 5 * far), rnd() * Math.PI * 2, 0.2 + rnd() * 0.6,
    [0.06 + 0.03 * g, 0.09 + 0.03 * g, 0.02], [0.3 + 0.12 * g, 0.4 + 0.1 * g, 0.06 + 0.04 * g]);
}
const shrubs = new Soup();
// coyote brush and coastal sage: low mounded shrubs built from small leaf cards,
// darker inside and underneath, packed into the gullies and patches of the headland
const bush = (x: number, y: number, z: number, R: number, Hh: number, col: RGB, nq: number) => {
  // a few overlapping lobes give an irregular mound; leaves fill the outer part of each lobe's volume,
  // with sizes that vary a lot, so the silhouette is ragged rather than a smooth dome
  const lobes = 2 + Math.floor(rnd() * 3);
  const L: [number, number, number, number, number][] = [];
  for (let l = 0; l < lobes; l++) {
    const a = rnd() * Math.PI * 2, d = l === 0 ? 0 : R * (0.35 + 0.35 * rnd());
    const lr = R * (l === 0 ? 0.8 : 0.45 + 0.35 * rnd());
    L.push([x + Math.cos(a) * d, z + Math.sin(a) * d, lr, Hh * (0.6 + 0.5 * rnd()) * (lr / R + 0.3), 0.85 + 0.3 * rnd()]);
  }
  for (let k = 0; k < nq; k++) {
    const [lx, lz, lr, lh, tone] = L[Math.floor(rnd() * lobes)];
    const a = rnd() * Math.PI * 2, u = Math.sqrt(rnd()), shell = 0.55 + 0.45 * Math.sqrt(rnd());
    const ux = Math.cos(a) * Math.sqrt(1 - u * u), uz = Math.sin(a) * Math.sqrt(1 - u * u);
    const px = lx + ux * lr * shell, py = y + u * lh * shell, pz = lz + uz * lr * shell;
    const q = (0.018 + 0.05 * Math.pow(rnd(), 2)) * Math.sqrt(R);
    // card faces roughly outward with a random twist
    const nx = ux + (rnd() - 0.5) * 1.2, ny = u + (rnd() - 0.5) * 1.2, nz = uz + (rnd() - 0.5) * 1.2;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const ax = -nz / nl, az = nx / nl, al = Math.hypot(ax, az) || 1;
    const tx = ax / al, tz = az / al; // tangent in the ground plane
    const bx = (ny / nl) * tz, by = (nz / nl) * tx - (nx / nl) * tz, bz = -(ny / nl) * tx; // second tangent
    // a little darker inside and low down, with leaf-to-leaf variation; new growth is yellower
    const shade = (0.7 + 0.4 * u * shell) * (0.75 + 0.5 * rnd()) * tone;
    const fresh = rnd() < 0.25 ? 1.25 : 1;
    const c: RGB = [col[0] * shade * fresh, col[1] * shade * (fresh > 1 ? 1.12 : 1), col[2] * shade];
    const qw = q * 0.5, ql = q * 1.5;
    const v0 = shrubs.v(px - tx * qw - bx * ql, py - by * ql, pz - tz * qw - bz * ql, ...c);
    const v1 = shrubs.v(px + tx * qw - bx * ql, py - by * ql, pz + tz * qw - bz * ql, ...c);
    const v2 = shrubs.v(px + tx * qw + bx * ql, py + by * ql, pz + tz * qw + bz * ql, ...c);
    const v3 = shrubs.v(px - tx * qw + bx * ql, py + by * ql, pz - tz * qw + bz * ql, ...c);
    shrubs.quad(v0, v1, v2, v3);
  }
};
for (let i = 0; i < 9000; i++) {
  const r = 4 + Math.pow(rnd(), 1.9) * 420;
  const a = yaw + (rnd() - 0.5) * 2.4;
  const x = camX + Math.sin(a) * r, z = camZ + Math.cos(a) * r;
  const dN = coastN(x) - z;
  if (dN < 10) continue;
  const p = 0.5 + 0.5 * fbm2(n2, x / 70, z / 70, 4) + 0.25 * fbm2(n, x / 30, z / 30, 3);
  if (rnd() > smooth(0.42, 0.72, p) * 0.95) continue;
  const y = ground(x, z);
  const t = rnd();
  const R = (0.6 + rnd() * 1.6 + smooth(0.6, 0.9, p) * 1.2) * (0.45 + 0.55 * smooth(8, 60, r));
  const col: RGB = t < 0.5 ? [0.13, 0.19, 0.04] : t < 0.85 ? [0.19, 0.26, 0.06] : [0.22, 0.24, 0.1];
  bush(x, y - 0.15, z, R, R * (0.55 + 0.3 * rnd()), col, Math.round(r < 40 ? 2600 : r < 120 ? 500 : 60));
}
log("grass tris", fg.idx.length / 3, "shrub tris", shrubs.idx.length / 3);
scene.add(fg.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), "grass"));
scene.add(shrubs.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }), "scrub"));

// ---- camera and render ------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.AgXToneMapping;
document.body.appendChild(renderer.domElement);

const cam = new PhysicalCamera(Number(params.get("fov") ?? 48), W / H, 0.1, 60000);
cam.position.set(camX, camY, camZ);
const pitch = Number(params.get("pitch") ?? -5) * Math.PI / 180;
cam.lookAt(camX + fwd.x * 1000, camY + Math.tan(pitch) * 1000, camZ + fwd.z * 1000);
cam.fStop = 11;
cam.focusDistance = 300;
cam.apertureBlades = 6;
cam.updateMatrixWorld();

const photo = new PhotoRenderer(renderer, {
  bounces: Number(params.get("bounces") ?? 4),
  haze: Number(params.get("haze") ?? 60000), hazeColor: 1, denoise: Number(params.get("dn") ?? 0.35), exposure: Number(params.get("exp") ?? 1.9), whiteBalance: [Number(params.get("wbr") ?? 1.12), 1, Number(params.get("wbb") ?? 0.86)], grain: 0.008, vignette: 0.22, saturation: Number(params.get("sat") ?? 1.18),
  fog: params.get("fog") !== "1" ? undefined : {
    density: Number(params.get("fd") ?? 0.05), falloff: 45, top: Number(params.get("ft") ?? 220), scale: 650, coverage: 0.9,
    ambient: new THREE.Color(0.2, 0.22, 0.27), sunDirection: sunDir, sunColor: sunColor.clone().multiplyScalar(2.2),
    toward: [-0.7, 0.7], span: 1200, origin: [-100, 300],
  },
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
// a slow move for video frames: t runs 0..1, rising off the battery wall while turning a little toward the bridge
const ease = (t: number) => t * t * (3 - 2 * t);
w.setView = (t: number) => {
  const e = ease(t);
  const y = camY + 1.5 * e;
  const yw = yaw + ((-2.5 + 4 * e) * Math.PI) / 180;
  cam.position.set(camX, y, camZ);
  cam.lookAt(camX + Math.sin(yw) * 1000, y + Math.tan(pitch) * 1000, camZ + Math.cos(yw) * 1000);
  photo.updateCamera();
  return [camX, y, camZ];
};
w.physiaReady = true;
