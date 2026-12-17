/**
 * Deterministic gradient noise on the CPU (2D and 3D), with fractal helpers.
 * Used for terrain, placement and SDF weathering. The GPU twin lives in glsl.ts.
 */
import { hashSeed, mulberry32 } from "./random";

export interface Noise {
  noise2(x: number, y: number): number;
  noise3(x: number, y: number, z: number): number;
}

const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);

/** Classic improved Perlin noise with a seeded permutation. Output roughly in [-1, 1]. */
export function createNoise(seed: string | number = 1): Noise {
  const rand = mulberry32(hashSeed(seed));
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  function g2(h: number, x: number, y: number) {
    const i = (h % 12) * 3;
    return GRAD3[i] * x + GRAD3[i + 1] * y;
  }
  function g3(h: number, x: number, y: number, z: number) {
    const i = (h % 12) * 3;
    return GRAD3[i] * x + GRAD3[i + 1] * y + GRAD3[i + 2] * z;
  }

  return {
    noise2(x, y) {
      const X = Math.floor(x);
      const Y = Math.floor(y);
      const xf = x - X;
      const yf = y - Y;
      const xi = X & 255;
      const yi = Y & 255;
      const u = fade(xf);
      const v = fade(yf);
      const aa = perm[perm[xi] + yi];
      const ab = perm[perm[xi] + yi + 1];
      const ba = perm[perm[xi + 1] + yi];
      const bb = perm[perm[xi + 1] + yi + 1];
      return (
        lerp(lerp(g2(aa, xf, yf), g2(ba, xf - 1, yf), u), lerp(g2(ab, xf, yf - 1), g2(bb, xf - 1, yf - 1), u), v) * 1.4
      );
    },
    noise3(x, y, z) {
      const X = Math.floor(x);
      const Y = Math.floor(y);
      const Z = Math.floor(z);
      const xf = x - X;
      const yf = y - Y;
      const zf = z - Z;
      const xi = X & 255;
      const yi = Y & 255;
      const zi = Z & 255;
      const u = fade(xf);
      const v = fade(yf);
      const w = fade(zf);
      const a = perm[xi] + yi;
      const aa = perm[a] + zi;
      const ab = perm[a + 1] + zi;
      const b = perm[xi + 1] + yi;
      const ba = perm[b] + zi;
      const bb = perm[b + 1] + zi;
      return lerp(
        lerp(
          lerp(g3(perm[aa], xf, yf, zf), g3(perm[ba], xf - 1, yf, zf), u),
          lerp(g3(perm[ab], xf, yf - 1, zf), g3(perm[bb], xf - 1, yf - 1, zf), u),
          v,
        ),
        lerp(
          lerp(g3(perm[aa + 1], xf, yf, zf - 1), g3(perm[ba + 1], xf - 1, yf, zf - 1), u),
          lerp(g3(perm[ab + 1], xf, yf - 1, zf - 1), g3(perm[bb + 1], xf - 1, yf - 1, zf - 1), u),
          v,
        ),
        w,
      );
    },
  };
}

/** Fractal Brownian motion in 2D. Output roughly in [-1, 1]. */
export function fbm2(n: Noise, x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * n.noise2(x * f + i * 17.13, y * f - i * 9.71);
    norm += amp;
    amp *= gain;
    f *= lacunarity;
  }
  return sum / norm;
}

/** Fractal Brownian motion in 3D. Output roughly in [-1, 1]. */
export function fbm3(n: Noise, x: number, y: number, z: number, octaves = 4, lacunarity = 2, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * n.noise3(x * f + i * 17.13, y * f - i * 9.71, z * f + i * 3.3);
    norm += amp;
    amp *= gain;
    f *= lacunarity;
  }
  return sum / norm;
}

/** Ridged multifractal: sharp crests like mountain ridges. Output in [0, 1]. */
export function ridged2(n: Noise, x: number, y: number, octaves = 6, lacunarity = 2, gain = 0.5): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let prev = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let r = 1 - Math.abs(n.noise2(x * f + i * 31.7, y * f + i * 11.3));
    r *= r;
    sum += r * amp * prev;
    norm += amp;
    prev = Math.min(1, r * 2);
    amp *= gain;
    f *= lacunarity;
  }
  return sum / norm;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Friendly seeded noise for scene code (heightfields, placement). Inputs are in your own units. */
export function noise(seed: string | number = 1) {
  const n = createNoise(seed);
  return {
    /** Smooth gradient noise, roughly [-1, 1]. */
    value: (x: number, z: number) => n.noise2(x, z),
    /** Rolling fractal noise, roughly [-1, 1]. */
    fbm: (x: number, z: number, octaves = 5) => fbm2(n, x, z, octaves),
    /** Sharp-crested ridges, [0, 1]. */
    ridged: (x: number, z: number, octaves = 6) => ridged2(n, x, z, octaves),
  };
}
