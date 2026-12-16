/**
 * Heightfield generation and erosion on the CPU.
 *
 * Mountains come from domain warped ridged noise; then thousands of simulated raindrops
 * carve gullies and drop sediment in the valleys (hydraulic erosion), and loose material
 * slumps until slopes are stable (thermal erosion). The flow and sediment maps that fall
 * out of the simulation drive the terrain shader, so streams and scree land where the
 * water actually went.
 */
import { createNoise, fbm2, ridged2, smoothstep, mix } from "../math/noise";
import { Random } from "../math/random";

export class Heightfield {
  readonly n: number;
  readonly size: number;
  readonly heights: Float32Array;
  /** Accumulated water flow per cell, normalised 0..1. */
  readonly flow: Float32Array;
  /** Sediment deposited per cell, normalised 0..1. */
  readonly deposit: Float32Array;

  constructor(n: number, size: number) {
    this.n = n;
    this.size = size;
    this.heights = new Float32Array(n * n);
    this.flow = new Float32Array(n * n);
    this.deposit = new Float32Array(n * n);
  }

  get cell(): number {
    return this.size / (this.n - 1);
  }

  /** World x,z to fractional grid coords. */
  toGrid(x: number, z: number): [number, number] {
    const h = this.size / 2;
    return [((x + h) / this.size) * (this.n - 1), ((z + h) / this.size) * (this.n - 1)];
  }

  toWorld(i: number, j: number): [number, number] {
    const h = this.size / 2;
    return [(i / (this.n - 1)) * this.size - h, (j / (this.n - 1)) * this.size - h];
  }

  /** Bilinear sample of any per cell field. */
  sample(field: Float32Array, x: number, z: number): number {
    const n = this.n;
    let [gx, gz] = this.toGrid(x, z);
    gx = Math.min(Math.max(gx, 0), n - 1.0001);
    gz = Math.min(Math.max(gz, 0), n - 1.0001);
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    const a = field[i + j * n], b = field[i + 1 + j * n];
    const c = field[i + (j + 1) * n], d = field[i + 1 + (j + 1) * n];
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
  }

  /**
   * Smooth (Catmull-Rom) sample. Bilinear heights crease at every cell edge, and when the
   * render mesh has a different resolution those creases beat into visible contour stripes.
   */
  sampleSmooth(field: Float32Array, x: number, z: number): number {
    const n = this.n;
    let [gx, gz] = this.toGrid(x, z);
    gx = Math.min(Math.max(gx, 0), n - 1.0001);
    gz = Math.min(Math.max(gz, 0), n - 1.0001);
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    const row = (jj: number) => {
      const r = Math.min(Math.max(jj, 0), n - 1) * n;
      const at = (ii: number) => field[Math.min(Math.max(ii, 0), n - 1) + r];
      return catmull(at(i - 1), at(i), at(i + 1), at(i + 2), fx);
    };
    return catmull(row(j - 1), row(j), row(j + 1), row(j + 2), fz);
  }

  heightAt(x: number, z: number): number {
    return this.sampleSmooth(this.heights, x, z);
  }
}

export interface ShapeOptions {
  elevation: number;
  seed: string | number;
  /** 0 flat plains .. 1 jagged peaks. */
  ruggedness: number;
  /** Size of the largest landforms in metres. */
  featureScale: number;
  /** Lower the middle of the map so the scene reads as a valley. */
  valley: number;
}

/** Height function used both for the simulated area and the far backdrop. */
export function makeLandform(opts: ShapeOptions) {
  const n = createNoise(opts.seed);
  const warpN = createNoise(`${opts.seed}:warp`);
  const f = 1 / opts.featureScale;
  return (x: number, z: number, halfSize: number): number => {
    const wx = x + fbm2(warpN, x * f * 0.7, z * f * 0.7, 3) * opts.featureScale * 0.35;
    const wz = z + fbm2(warpN, x * f * 0.7 + 50, z * f * 0.7 - 20, 3) * opts.featureScale * 0.35;
    const hills = fbm2(n, wx * f * 1.6, wz * f * 1.6, 5) * 0.5 + 0.5;
    const peaks = ridged2(n, wx * f, wz * f, 7, 2.05, 0.5);
    const d = Math.sqrt(x * x + z * z) / halfSize;
    // mountains rise towards the edges of the scene, the centre stays open
    const ring = mix(1, smoothstep(0.12, 0.95, d + fbm2(warpN, x * f * 0.5, z * f * 0.5, 2) * 0.25), opts.valley);
    const mountain = Math.pow(peaks, 1.6 + (1 - opts.ruggedness)) * mix(0.35, 1.25, ring);
    const base = hills * 0.22 * mix(1, 0.6, ring);
    return (base + mountain * mix(0.5, 1, opts.ruggedness)) * opts.elevation;
  };
}

export interface ErosionOptions {
  /** 0 none .. 1 strong. */
  amount: number;
  seed: string | number;
}

/** Droplet based hydraulic erosion (after Hans Beyer's method). */
export function erode(hf: Heightfield, opts: ErosionOptions): void {
  if (opts.amount <= 0) return;
  const n = hf.n;
  const H = hf.heights;
  const rnd = new Random(`${opts.seed}:erosion`);
  const drops = Math.floor(n * n * (0.6 + opts.amount * 1.6));
  const inertia = 0.05;
  const capacityK = 4 * (0.6 + opts.amount);
  const minCapacity = 0.01;
  const depositK = 0.3;
  const erodeK = 0.3;
  const evaporate = 0.015;
  const gravity = 4;
  const maxSteps = 64;
  const radius = 2;
  // precomputed erosion brush
  const brushOff: number[] = [];
  const brushW: number[] = [];
  let wsum = 0;
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d <= radius) {
      const w = 1 - d / radius;
      brushOff.push(dx, dy);
      brushW.push(w);
      wsum += w;
    }
  }
  for (let i = 0; i < brushW.length; i++) brushW[i] /= wsum;
  // erosion works in grid units: heights scaled to cells
  const scale = 1 / hf.cell;
  for (let i = 0; i < H.length; i++) H[i] *= scale;

  const grad = (px: number, py: number): [number, number, number] => {
    const x = Math.floor(px), y = Math.floor(py);
    const u = px - x, v = py - y;
    const i = x + y * n;
    const a = H[i], b = H[i + 1], c = H[i + n], d = H[i + n + 1];
    const gx = (b - a) * (1 - v) + (d - c) * v;
    const gy = (c - a) * (1 - u) + (d - b) * u;
    const h = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
    return [gx, gy, h];
  };

  for (let k = 0; k < drops; k++) {
    let px = rnd.range(2, n - 3);
    let py = rnd.range(2, n - 3);
    let dx = 0, dy = 0, speed = 1, water = 1, sediment = 0;
    for (let s = 0; s < maxSteps; s++) {
      const cx = Math.floor(px), cy = Math.floor(py);
      const ci = cx + cy * n;
      const u = px - cx, v = py - cy;
      const [gx, gy, h] = grad(px, py);
      dx = dx * inertia - gx * (1 - inertia);
      dy = dy * inertia - gy * (1 - inertia);
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-8) break;
      dx /= len;
      dy /= len;
      px += dx;
      py += dy;
      if (px < 2 || px >= n - 3 || py < 2 || py >= n - 3) break;
      const nh = grad(px, py)[2];
      const dh = nh - h;
      hf.flow[ci] += water;
      const capacity = Math.max(-dh * speed * water * capacityK, minCapacity);
      if (sediment > capacity || dh > 0) {
        const amt = dh > 0 ? Math.min(dh, sediment) : (sediment - capacity) * depositK;
        sediment -= amt;
        H[ci] += amt * (1 - u) * (1 - v);
        H[ci + 1] += amt * u * (1 - v);
        H[ci + n] += amt * (1 - u) * v;
        H[ci + n + 1] += amt * u * v;
        hf.deposit[ci] += amt;
      } else {
        const amt = Math.min((capacity - sediment) * erodeK, -dh);
        for (let b = 0; b < brushW.length; b++) {
          const bx = cx + brushOff[b * 2], by = cy + brushOff[b * 2 + 1];
          if (bx < 0 || by < 0 || bx >= n || by >= n) continue;
          const bi = bx + by * n;
          const w = amt * brushW[b];
          const taken = H[bi] < w ? H[bi] : w;
          H[bi] -= taken;
          sediment += taken;
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed + dh * gravity));
      water *= 1 - evaporate;
    }
  }
  for (let i = 0; i < H.length; i++) H[i] /= scale;
  normalise(hf.flow, 0.12);
  normalise(hf.deposit, 0.5);
}

/** Lets steep slopes slump until they are stable (talus angle). */
export function thermal(hf: Heightfield, iterations: number, talusDeg = 38): void {
  const n = hf.n;
  const H = hf.heights;
  const talus = Math.tan((talusDeg * Math.PI) / 180) * hf.cell;
  for (let it = 0; it < iterations; it++) {
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const c = i + j * n;
      let maxD = 0, target = -1;
      const nb = [c - 1, c + 1, c - n, c + n];
      for (const o of nb) {
        const d = H[c] - H[o];
        if (d > maxD) { maxD = d; target = o; }
      }
      if (target >= 0 && maxD > talus) {
        const move = (maxD - talus) * 0.25;
        H[c] -= move;
        H[target] += move;
        hf.deposit[target] += move * 0.02;
      }
    }
  }
}

/** Light box blur, for smoothing raw simulation maps before shading. */
export function blur(field: Float32Array, n: number, passes = 1): void {
  const tmp = new Float32Array(field.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const x = i + di, y = j + dj;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        s += field[x + y * n];
        c++;
      }
      tmp[i + j * n] = s / c;
    }
    field.set(tmp);
  }
}

/** Maps a field into 0..1 using a soft log curve, relative to its 99th percentile. */
function normalise(field: Float32Array, knee: number): void {
  const sorted = Float32Array.from(field).sort();
  const p99 = sorted[Math.floor(sorted.length * 0.99)] || 1;
  for (let i = 0; i < field.length; i++) {
    const v = field[i] / p99;
    field[i] = Math.min(1, Math.log1p(v / knee) / Math.log1p(1 / knee));
  }
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
