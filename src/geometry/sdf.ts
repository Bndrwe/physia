/**
 * Signed distance functions on the CPU. A shape is a function that returns the distance
 * from a point to its surface (negative inside). Booleans, blends and deformations are
 * small closures over these functions, so any object can be described in a few lines and
 * meshed at whatever resolution the hardware can afford.
 */
import { createNoise, type Noise } from "../math/noise";

export type SDF = (x: number, y: number, z: number) => number;

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

export const sdSphere = (r: number): SDF => (x, y, z) => Math.sqrt(x * x + y * y + z * z) - r;

export const sdBox = (hx: number, hy: number, hz: number, round = 0): SDF => {
  const ax = hx - round;
  const ay = hy - round;
  const az = hz - round;
  return (x, y, z) => {
    const qx = Math.abs(x) - ax;
    const qy = Math.abs(y) - ay;
    const qz = Math.abs(z) - az;
    const mx = Math.max(qx, 0);
    const my = Math.max(qy, 0);
    const mz = Math.max(qz, 0);
    return Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qx, qy, qz), 0) - round;
  };
};

/** Cylinder along Y, radius r, total height h. */
export const sdCylinder = (r: number, h: number, round = 0): SDF => {
  const hh = h / 2 - round;
  const rr = r - round;
  return (x, y, z) => {
    const dx = Math.sqrt(x * x + z * z) - rr;
    const dy = Math.abs(y) - hh;
    const mx = Math.max(dx, 0);
    const my = Math.max(dy, 0);
    return Math.min(Math.max(dx, dy), 0) + Math.sqrt(mx * mx + my * my) - round;
  };
};

/** Capsule along Y, radius r, total height h (including caps). */
export const sdCapsule = (r: number, h: number): SDF => {
  const hh = Math.max(h / 2 - r, 0);
  return (x, y, z) => {
    const cy = Math.min(Math.max(y, -hh), hh);
    const dy = y - cy;
    return Math.sqrt(x * x + dy * dy + z * z) - r;
  };
};

/** Torus in the XZ plane. */
export const sdTorus = (major: number, minor: number): SDF => (x, y, z) => {
  const q = Math.sqrt(x * x + z * z) - major;
  return Math.sqrt(q * q + y * y) - minor;
};

/** Cone with base radius r at y = -h/2 and tip at y = +h/2. */
export const sdCone = (r: number, h: number): SDF => {
  const len = Math.sqrt(r * r + h * h);
  const s = r / len;
  const c = h / len;
  return (x, y, z) => {
    const q = Math.sqrt(x * x + z * z);
    const yy = y + h / 2;
    // distance to infinite cone side, then clip by base plane
    const side = c * q - s * (h - yy);
    return Math.max(side, -yy, yy - h);
  };
};

/** Ellipsoid (approximate but well behaved). */
export const sdEllipsoid = (rx: number, ry: number, rz: number): SDF => (x, y, z) => {
  const k0 = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2);
  const k1 = Math.sqrt((x / (rx * rx)) ** 2 + (y / (ry * ry)) ** 2 + (z / (rz * rz)) ** 2);
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
};

export const opUnion = (a: SDF, b: SDF): SDF => (x, y, z) => Math.min(a(x, y, z), b(x, y, z));
export const opSubtract = (a: SDF, b: SDF): SDF => (x, y, z) => Math.max(a(x, y, z), -b(x, y, z));
export const opIntersect = (a: SDF, b: SDF): SDF => (x, y, z) => Math.max(a(x, y, z), b(x, y, z));

/** Polynomial smooth minimum (Inigo Quilez). k is the blend radius in metres. */
export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
export const opSmoothUnion = (a: SDF, b: SDF, k: number): SDF => (x, y, z) => smin(a(x, y, z), b(x, y, z), k);
export const opSmoothSubtract = (a: SDF, b: SDF, k: number): SDF => (x, y, z) => -smin(-a(x, y, z), b(x, y, z), k);
export const opSmoothIntersect = (a: SDF, b: SDF, k: number): SDF => (x, y, z) => -smin(-a(x, y, z), -b(x, y, z), k);

/** Row major 3x3 rotation from Euler XYZ (radians), as used by three.js. */
export function rotationMatrix(rx: number, ry: number, rz: number): number[] {
  const a = Math.cos(rx), b = Math.sin(rx);
  const c = Math.cos(ry), d = Math.sin(ry);
  const e = Math.cos(rz), f = Math.sin(rz);
  // R = Rx * Ry * Rz (three.js 'XYZ' order)
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  return [
    c * e, -c * f, d,
    af + be * d, ae - bf * d, -b * c,
    bf - ae * d, be + af * d, a * c,
  ];
}

/** Applies a rotation: the shape is evaluated in the rotated frame (inverse = transpose). */
export const opRotate = (a: SDF, m: number[]): SDF => (x, y, z) =>
  a(m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z);

export const opTranslate = (a: SDF, tx: number, ty: number, tz: number): SDF => (x, y, z) => a(x - tx, y - ty, z - tz);
export const opScale = (a: SDF, s: number): SDF => (x, y, z) => a(x / s, y / s, z / s) * s;

/** Twist around Y by `k` radians per metre. Distances are slightly stretched, so callers pad bounds. */
export const opTwist = (a: SDF, k: number): SDF => (x, y, z) => {
  const c = Math.cos(k * y);
  const s = Math.sin(k * y);
  return a(c * x - s * z, y, s * x + c * z) / Math.max(1, Math.abs(k) * 0.5 + 1);
};

/** Bend around Z by `k` radians per metre along X. */
export const opBend = (a: SDF, k: number): SDF => (x, y, z) => {
  const c = Math.cos(k * x);
  const s = Math.sin(k * x);
  return a(c * x - s * y, s * x + c * y, z) / Math.max(1, Math.abs(k) * 0.5 + 1);
};

export const opRound = (a: SDF, r: number): SDF => (x, y, z) => a(x, y, z) - r;
export const opShell = (a: SDF, t: number): SDF => (x, y, z) => Math.abs(a(x, y, z)) - t / 2;

/** Noise displacement. amount in metres, frequency in cycles per metre. */
export function opDisplace(a: SDF, amount: number, frequency: number, seed: number | string, octaves = 4): SDF {
  const n: Noise = createNoise(seed);
  return (x, y, z) => {
    let s = 0, amp = 1, f = frequency, norm = 0;
    for (let i = 0; i < octaves; i++) {
      s += amp * n.noise3(x * f + i * 7.1, y * f - i * 3.7, z * f + i * 1.3);
      norm += amp;
      amp *= 0.5;
      f *= 2.07;
    }
    return a(x, y, z) + (s / norm) * amount;
  };
}

/**
 * Weathering: rounds sharp edges a little, then erodes the surface with rough noise and
 * scattered pits, the way stone and old metal lose their crispness.
 * `amount` 0 to 1, `size` is the object's characteristic size in metres.
 */
export function opWeather(a: SDF, amount: number, size: number, seed: number | string): SDF {
  if (amount <= 0) return a;
  const n = createNoise(`${seed}:weather`);
  const depth = amount * size * 0.03;
  const freq = 4 / size;
  const pitFreq = 14 / size;
  const pitDepth = amount * size * 0.012;
  return (x, y, z) => {
    const d = a(x, y, z);
    if (d > depth * 4) return d - depth * 0.3; // far from the surface, skip the noise
    let s = 0, amp = 1, f = freq, norm = 0;
    for (let i = 0; i < 4; i++) {
      s += amp * Math.abs(n.noise3(x * f + i * 5.3, y * f + i * 1.7, z * f - i * 2.9));
      norm += amp;
      amp *= 0.5;
      f *= 2.1;
    }
    const erosion = (s / norm) * depth * 2;
    const pit = Math.max(0, n.noise3(x * pitFreq + 31, y * pitFreq, z * pitFreq - 17) - 0.25) * pitDepth * 3;
    return d + erosion * 0.8 + pit - depth * 0.3;
  };
}

/** Grows bounds uniformly. */
export function padBounds(b: Bounds, pad: number): Bounds {
  return {
    min: [b.min[0] - pad, b.min[1] - pad, b.min[2] - pad],
    max: [b.max[0] + pad, b.max[1] + pad, b.max[2] + pad],
  };
}

export function unionBounds(a: Bounds, b: Bounds): Bounds {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

export function intersectBounds(a: Bounds, b: Bounds): Bounds {
  return {
    min: [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])],
    max: [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])],
  };
}

/** Bounds of a rotated box (forward rotation m applied to the 8 corners). */
export function rotateBounds(b: Bounds, m: number[]): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? b.max[0] : b.min[0];
    const y = i & 2 ? b.max[1] : b.min[1];
    const z = i & 4 ? b.max[2] : b.min[2];
    const p = [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  return { min, max };
}

export function boundsSize(b: Bounds): number {
  return Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
}

/** Averages the field over a small cube of offsets: rounds edges and fillets corners for any shape. */
export function opBlur(a: SDF, r: number): SDF {
  const k = r * 0.577;
  return (x, y, z) => {
    let s = 0;
    for (let i = 0; i < 8; i++) s += a(x + (i & 1 ? k : -k), y + (i & 2 ? k : -k), z + (i & 4 ? k : -k));
    return s / 8;
  };
}
