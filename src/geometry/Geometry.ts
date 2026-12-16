/** Primitive shapes. All are centred on the origin; sizes are in metres. */
import { Shape } from "./Shape";
import { createNoise } from "../math/noise";
import { Random } from "../math/random";
import {
  sdBox,
  sdCapsule,
  sdCone,
  sdCylinder,
  sdEllipsoid,
  sdSphere,
  sdTorus,
  type Bounds,
  type SDF,
} from "./sdf";

const cube = (hx: number, hy: number, hz: number): Bounds => ({ min: [-hx, -hy, -hz], max: [hx, hy, hz] });

export const Geometry = {
  sphere: (radius = 1) => new Shape(sdSphere(radius), cube(radius, radius, radius)),
  /** Box with full width, height, depth and an optional corner radius. */
  box: (width = 1, height = width, depth = width, radius = 0) =>
    new Shape(sdBox(width / 2, height / 2, depth / 2, Math.min(radius, width / 2, height / 2, depth / 2)), cube(width / 2, height / 2, depth / 2)),
  /** Upright cylinder (along Y). */
  cylinder: (radius = 0.5, height = 1, cornerRadius = 0) =>
    new Shape(sdCylinder(radius, height, cornerRadius), cube(radius, height / 2, radius)),
  capsule: (radius = 0.3, height = 1) => new Shape(sdCapsule(radius, height), cube(radius, Math.max(height / 2, radius), radius)),
  /** Ring lying flat (in the XZ plane). */
  torus: (radius = 1, tube = 0.25) => new Shape(sdTorus(radius, tube), cube(radius + tube, tube, radius + tube)),
  /** Cone pointing up. */
  cone: (radius = 0.5, height = 1) => new Shape(sdCone(radius, height), cube(radius, height / 2, radius)),
  ellipsoid: (rx = 1, ry = 0.6, rz = 0.8) => new Shape(sdEllipsoid(rx, ry, rz), cube(rx, ry, rz)),

  /**
   * A natural boulder: a lumpy core cut by random fracture planes, so it has both rounded
   * and broken faces. Use .weather() for older, softer stone.
   */
  rock: (size = 1, seed: number | string = 1) => {
    const rnd = new Random(`rock:${seed}`);
    const n = createNoise(`rock:${seed}`);
    const r = size / 2;
    const sx = rnd.range(0.85, 1.25), sy = rnd.range(0.55, 0.85), sz = rnd.range(0.8, 1.15);
    const core = sdEllipsoid(r * sx, r * sy, r * sz);
    const planes: number[][] = [];
    const count = rnd.int(5, 9);
    for (let i = 0; i < count; i++) {
      const th = rnd.range(0, Math.PI * 2);
      const ph = Math.acos(rnd.range(-0.6, 1));
      const nx = Math.sin(ph) * Math.cos(th), ny = Math.cos(ph), nz = Math.sin(ph) * Math.sin(th);
      planes.push([nx, ny, nz, r * rnd.range(0.55, 0.85)]);
    }
    const f = 1.6 / size;
    const sdf: SDF = (x, y, z) => {
      let d = core(x, y, z);
      for (const p of planes) d = Math.max(d, p[0] * x * sx + p[1] * y + p[2] * z * sz - p[3]);
      const lump = n.noise3(x * f, y * f, z * f) * 0.12 + n.noise3(x * f * 3.1, y * f * 3.1, z * f * 3.1) * 0.04;
      return d + lump * r;
    };
    return new Shape(sdf, cube(r * sx * 1.15, r * sy * 1.15, r * sz * 1.15));
  },

  /** Your own distance function. bounds is the half size of a box that contains the shape. */
  custom: (sdf: SDF, halfSize: [number, number, number] | number) => {
    const h = typeof halfSize === "number" ? [halfSize, halfSize, halfSize] : halfSize;
    return new Shape(sdf, cube(h[0], h[1], h[2]));
  },
};

export type { SDF };
