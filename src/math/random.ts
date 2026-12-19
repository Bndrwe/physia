/** Small, fast, seeded random numbers so every scene is reproducible. */

/** Hashes any string or number into a 32 bit seed. */
export function hashSeed(seed: string | number): number {
  const s = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 generator. Returns a function giving floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Random {
  private next: () => number;
  constructor(seed: string | number = 1) {
    this.next = mulberry32(hashSeed(seed));
  }
  /** Float in [0, 1). */
  float(): number {
    return this.next();
  }
  /** Float in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  /** Integer in [min, max]. */
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
  /** Picks one element. */
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }
  /** Roughly normal distribution (sum of 3 uniforms). */
  gaussian(mean = 0, sd = 1): number {
    const u = (this.next() + this.next() + this.next()) / 3;
    return mean + (u - 0.5) * 2 * 1.7320508 * sd;
  }
  /** New generator derived from this one, so sub systems stay independent. */
  fork(label: string | number): Random {
    return new Random(hashSeed(`${label}:${Math.floor(this.next() * 1e9)}`));
  }
}
