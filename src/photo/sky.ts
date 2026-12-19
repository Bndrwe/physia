/**
 * Physically based sky: single scattering through a Rayleigh + Mie
 * atmosphere (Nishita), integrated on the CPU into an equirect radiance map.
 * The path tracer uses it as both the background and the sky light, so
 * shade picks up the right blue and the horizon the right haze.
 */
import * as THREE from "three";

export interface SkyOptions {
  /** Unit vector toward the sun. */
  sun: THREE.Vector3;
  width?: number;
  height?: number;
  /** Sun radiance scale. */
  intensity?: number;
  /** Aerosol amount, 1 = clear, 3 = hazy. */
  turbidity?: number;
  /** Optional cloud cover: returns 0..1 opacity for a unit view direction above the horizon. */
  clouds?: (dir: THREE.Vector3) => number;
}

const R_EARTH = 6360e3, R_ATM = 6420e3;
const BETA_R = [5.8e-6, 13.5e-6, 33.1e-6];
const BETA_M = 21e-6;
const H_R = 7994, H_M = 1200, G = 0.76;
/** Ozone absorbs orange light and keeps twilight skies blue (layer centred at 25 km). */
const BETA_O = [0.65e-6, 1.881e-6, 0.085e-6];
const ozone = (h: number) => Math.max(0, 1 - Math.abs(h - 25000) / 15000);

function raySphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r: number): number {
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const d = b * b - c;
  if (d < 0) return -1;
  return -b + Math.sqrt(d);
}

/** Radiance arriving at a viewer 2 m above ground, looking along dir. */
export function skyRadiance(dir: THREE.Vector3, sun: THREE.Vector3, intensity: number, turbidity: number, out: number[]): void {
  const oy = R_EARTH + 2;
  let dy = dir.y;
  // below the horizon: mirror slightly so the lower hemisphere is a dim ground glow
  const below = dy < 0;
  if (below) dy = Math.abs(dy) * 0.25 + 0.001;
  const len = Math.hypot(dir.x, dy, dir.z);
  const dx = dir.x / len, dz = dir.z / len; dy /= len;
  const tMax = raySphere(0, oy, 0, dx, dy, dz, R_ATM);
  const steps = 16, lsteps = 8;
  const ds = tMax / steps;
  const mu = dx * sun.x + dy * sun.y + dz * sun.z;
  const pR = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const pM = (3 / (8 * Math.PI)) * ((1 - G * G) * (1 + mu * mu)) / ((2 + G * G) * Math.pow(1 + G * G - 2 * G * mu, 1.5));
  const bM = BETA_M * turbidity;
  let odR = 0, odM = 0, odO = 0;
  const sumR = [0, 0, 0], sumM = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * ds;
    const px = dx * t, py = oy + dy * t, pz = dz * t;
    const h = Math.hypot(px, py, pz) - R_EARTH;
    const hr = Math.exp(-h / H_R) * ds, hm = Math.exp(-h / H_M) * ds;
    odR += hr; odM += hm; odO += ozone(h) * ds;
    const tl = raySphere(px, py, pz, sun.x, sun.y, sun.z, R_ATM);
    const dsl = tl / lsteps;
    let lR = 0, lM = 0, lO = 0, blocked = false;
    for (let j = 0; j < lsteps; j++) {
      const tt = (j + 0.5) * dsl;
      const qx = px + sun.x * tt, qy = py + sun.y * tt, qz = pz + sun.z * tt;
      const hl = Math.hypot(qx, qy, qz) - R_EARTH;
      if (hl < 0) { blocked = true; break; }
      lR += Math.exp(-hl / H_R) * dsl; lM += Math.exp(-hl / H_M) * dsl; lO += ozone(hl) * dsl;
    }
    if (blocked) continue;
    for (let k = 0; k < 3; k++) {
      const tau = BETA_R[k] * (odR + lR) + bM * 1.1 * (odM + lM) + BETA_O[k] * (odO + lO);
      const att = Math.exp(-tau);
      sumR[k] += att * hr; sumM[k] += att * hm;
    }
  }
  for (let k = 0; k < 3; k++) out[k] = intensity * (sumR[k] * BETA_R[k] * pR + sumM[k] * bM * pM);
  if (below) { out[0] *= 0.35; out[1] *= 0.33; out[2] *= 0.3; }
}

/** Sun color after passing through the atmosphere, for the directional light. */
export function sunTransmittance(sun: THREE.Vector3, turbidity = 1.5): THREE.Color {
  const oy = R_EARTH + 2;
  const t = raySphere(0, oy, 0, sun.x, sun.y, sun.z, R_ATM);
  const n = 64, ds = t / n;
  let r = 0, m = 0, o = 0;
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * ds;
    const h = Math.hypot(sun.x * s, oy + sun.y * s, sun.z * s) - R_EARTH;
    r += Math.exp(-h / H_R) * ds; m += Math.exp(-h / H_M) * ds; o += ozone(h) * ds;
  }
  const c = [0, 1, 2].map((k) => Math.exp(-(BETA_R[k] * r + BETA_M * turbidity * 1.1 * m + BETA_O[k] * o)));
  return new THREE.Color(c[0], c[1], c[2]);
}

export function skyTexture(o: SkyOptions): THREE.DataTexture {
  const W = o.width ?? 512, H = o.height ?? 256;
  const data = new Float32Array(W * H * 4);
  const dir = new THREE.Vector3();
  const out = [0, 0, 0];
  const intensity = o.intensity ?? 20, turb = o.turbidity ?? 1.5;
  for (let y = 0; y < H; y++) {
    // three's equirect: v=0 bottom (-y) to v=1 top (+y)
    const theta = (1 - (y + 0.5) / H) * Math.PI; // polar angle from +y
    for (let x = 0; x < W; x++) {
      const phi = ((x + 0.5) / W) * Math.PI * 2;
      // equirectUv: u = atan(dir.z, dir.x) / 2pi + 0.5
      const ang = phi - Math.PI;
      dir.set(Math.cos(ang) * Math.sin(theta), Math.cos(theta), Math.sin(ang) * Math.sin(theta));
      skyRadiance(dir, o.sun, intensity, turb, out);
      if (o.clouds && dir.y > 0.005) {
        const a = o.clouds(dir);
        if (a > 0) {
          // clouds lit by the sun from behind/side: bright rims toward the sun, grey bellies
          const mu = dir.dot(o.sun);
          const glow = 0.45 + 2.2 * Math.pow(Math.max(0, mu), 6);
          const base = 0.075 * intensity;
          const sc = sunTransmittance(new THREE.Vector3(o.sun.x, Math.max(o.sun.y, 0.02), o.sun.z), turb);
          for (let k = 0; k < 3; k++) {
            const cc = base * (k === 0 ? sc.r : k === 1 ? sc.g : sc.b) * glow * (0.55 + 0.45 * a) + out[k] * 0.5;
            out[k] = out[k] * (1 - a) + cc * a;
          }
        }
      }
      const i = (y * W + x) * 4;
      data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2]; data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Equirect sky from any radiance function of view direction (linear, float). */
export function equirectTexture(fn: (dir: THREE.Vector3, out: number[]) => void, W = 512, H = 256): THREE.DataTexture {
  const data = new Float32Array(W * H * 4);
  const dir = new THREE.Vector3();
  const out = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    const theta = (1 - (y + 0.5) / H) * Math.PI;
    for (let x = 0; x < W; x++) {
      const ang = ((x + 0.5) / W) * Math.PI * 2 - Math.PI;
      dir.set(Math.cos(ang) * Math.sin(theta), Math.cos(theta), Math.sin(ang) * Math.sin(theta));
      fn(dir, out);
      const i = (y * W + x) * 4;
      data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2]; data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
