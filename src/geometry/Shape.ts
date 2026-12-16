/**
 * Geometry built from maths. A Shape is a signed distance function plus its bounds; every
 * operation returns a new Shape, so shapes can be reused and combined freely.
 *
 *   const object = Geometry.sphere(2)
 *     .subtract(Geometry.cylinder(0.5, 4))
 *     .smooth(0.1)
 *     .weather(0.3);
 *   object.material(Material.copper().oxidize(0.4).scratch(0.2));
 *   scene.add(object.at(0, 2, 0));
 */
import * as THREE from "three";
import type { BuildContext, Buildable } from "../core/types";
import { Material, PhysiaMaterial } from "../materials/Material";
import { meshSDF, type MeshData } from "./mesher";
import {
  boundsSize,
  intersectBounds,
  opBend,
  opBlur,
  opDisplace,
  opIntersect,
  opRotate,
  opRound,
  opScale,
  opShell,
  opSmoothIntersect,
  opSmoothSubtract,
  opSmoothUnion,
  opSubtract,
  opTranslate,
  opTwist,
  opUnion,
  opWeather,
  padBounds,
  rotateBounds,
  rotationMatrix,
  unionBounds,
  type Bounds,
  type SDF,
} from "./sdf";

type Op = { kind: "union" | "subtract" | "intersect"; a: Shape; b: Shape[] };

let shapeCounter = 0;

export class Shape implements Buildable {
  readonly order = 30;
  readonly sdf: SDF;
  readonly bounds: Bounds;
  /** The boolean that produced this shape, kept so `.smooth()` can redo it softly. */
  private readonly op?: Op;
  private _material: PhysiaMaterial | null = null;
  private _position: [number, number, number] = [0, 0, 0];
  private _rotation: [number, number, number] = [0, 0, 0];
  private _detail: number | null = null;
  private _castShadow = true;
  private _ground = false;
  readonly id = ++shapeCounter;

  constructor(sdf: SDF, bounds: Bounds, op?: Op, material?: PhysiaMaterial | null) {
    this.sdf = sdf;
    this.bounds = bounds;
    this.op = op;
    this._material = material ?? null;
  }

  private derive(sdf: SDF, bounds: Bounds, op?: Op): Shape {
    const s = new Shape(sdf, bounds, op, this._material);
    s._position = [...this._position];
    s._rotation = [...this._rotation];
    s._detail = this._detail;
    s._ground = this._ground;
    return s;
  }

  /** Characteristic size (longest side of the bounds) in metres. */
  get size(): number {
    return boundsSize(this.bounds);
  }

  // Booleans -------------------------------------------------------------

  /** Joins shapes together. */
  union(...others: Shape[]): Shape {
    let f = this.sdf;
    let b = this.bounds;
    for (const o of others) {
      f = opUnion(f, o.sdf);
      b = unionBounds(b, o.bounds);
    }
    return this.derive(f, b, { kind: "union", a: this, b: others });
  }
  /** Alias of union. */
  add(...others: Shape[]): Shape {
    return this.union(...others);
  }
  /** Carves other shapes out of this one. */
  subtract(...others: Shape[]): Shape {
    let f = this.sdf;
    for (const o of others) f = opSubtract(f, o.sdf);
    return this.derive(f, this.bounds, { kind: "subtract", a: this, b: others });
  }
  /** Keeps only the overlap. */
  intersect(...others: Shape[]): Shape {
    let f = this.sdf;
    let b = this.bounds;
    for (const o of others) {
      f = opIntersect(f, o.sdf);
      b = intersectBounds(b, o.bounds);
    }
    return this.derive(f, b, { kind: "intersect", a: this, b: others });
  }

  /**
   * Softens the shape by `radius` metres. Right after a boolean it redoes that boolean as a
   * smooth blend (a fillet where shapes meet); otherwise it rounds every edge.
   */
  smooth(radius = 0.1): Shape {
    if (this.op) {
      const { kind, a, b } = this.op;
      let f = a.sdf;
      let bb = a.bounds;
      for (const o of b) {
        if (kind === "union") {
          f = opSmoothUnion(f, o.sdf, radius);
          bb = unionBounds(bb, o.bounds);
        } else if (kind === "subtract") f = opSmoothSubtract(f, o.sdf, radius);
        else {
          f = opSmoothIntersect(f, o.sdf, radius);
          bb = intersectBounds(bb, o.bounds);
        }
      }
      return this.derive(f, padBounds(bb, radius * 0.5));
    }
    // no boolean to redo: average the field so every edge rounds off
    return this.derive(opBlur(this.sdf, radius), padBounds(this.bounds, radius * 0.2));
  }

  /** Grows (positive) or shrinks (negative) the shape by a distance in metres. */
  inflate(distance: number): Shape {
    return this.derive(opRound(this.sdf, distance), padBounds(this.bounds, Math.max(0, distance)));
  }

  /** Erodes the surface like old stone or metal left outside: softened edges, pits, uneven faces. 0 to 1. */
  weather(amount = 0.3, seed: number | string = this.id): Shape {
    return this.derive(opWeather(this.sdf, amount, this.size, seed), this.bounds);
  }

  /** Bumpy displacement. amount in metres, frequency in bumps per metre. */
  displace(amount = 0.05, frequency = 2, seed: number | string = this.id): Shape {
    return this.derive(opDisplace(this.sdf, amount, frequency, seed), padBounds(this.bounds, Math.abs(amount)));
  }

  /** Makes the shape hollow with walls `thickness` metres thick. */
  shell(thickness = 0.05): Shape {
    return this.derive(opShell(this.sdf, thickness), padBounds(this.bounds, thickness));
  }

  /** Twists around the vertical axis, `turns` radians per metre. */
  twist(radiansPerMetre = 0.5): Shape {
    const r = Math.max(Math.abs(this.bounds.max[0]), Math.abs(this.bounds.min[0]), Math.abs(this.bounds.max[2]), Math.abs(this.bounds.min[2]));
    const b: Bounds = { min: [-r * 1.42, this.bounds.min[1], -r * 1.42], max: [r * 1.42, this.bounds.max[1], r * 1.42] };
    return this.derive(opTwist(this.sdf, radiansPerMetre), b);
  }

  /** Bends along X. */
  bend(radiansPerMetre = 0.2): Shape {
    return this.derive(opBend(this.sdf, radiansPerMetre), padBounds(this.bounds, this.size * Math.abs(radiansPerMetre) * 0.6));
  }

  // Transforms (baked into the distance field) ---------------------------

  /** Moves the shape inside its own coordinate system (use before booleans). */
  translate(x: number, y: number, z: number): Shape {
    const b = this.bounds;
    return this.derive(opTranslate(this.sdf, x, y, z), {
      min: [b.min[0] + x, b.min[1] + y, b.min[2] + z],
      max: [b.max[0] + x, b.max[1] + y, b.max[2] + z],
    });
  }
  /** Rotates the shape (radians, XYZ order) inside its own coordinate system. */
  rotate(x: number, y = 0, z = 0): Shape {
    const m = rotationMatrix(x, y, z);
    return this.derive(opRotate(this.sdf, m), rotateBounds(this.bounds, m));
  }
  /** Uniform scale. */
  scale(s: number): Shape {
    const b = this.bounds;
    return this.derive(opScale(this.sdf, s), {
      min: [b.min[0] * s, b.min[1] * s, b.min[2] * s],
      max: [b.max[0] * s, b.max[1] * s, b.max[2] * s],
    });
  }

  // Placement and appearance --------------------------------------------

  /** Sets the material (mutates and returns this shape). */
  material(m: PhysiaMaterial): this {
    this._material = m;
    return this;
  }
  /** Places the finished object in the world. */
  at(x: number, y: number, z: number): this {
    this._position = [x, y, z];
    return this;
  }
  /** Places the object so its lowest point rests on the terrain (or y = 0) at x, z, optionally lifted. */
  onGround(x = 0, z = 0, lift = 0): this {
    this._position = [x, lift, z];
    this._ground = true;
    return this;
  }
  /** Rotates the finished object in the world (radians). */
  turn(x: number, y = 0, z = 0): this {
    this._rotation = [x, y, z];
    return this;
  }
  /** Overrides the meshing resolution (cells along the longest side). */
  detail(cells: number): this {
    this._detail = cells;
    return this;
  }
  /** Disables shadow casting. */
  noShadow(): this {
    this._castShadow = false;
    return this;
  }

  /** Evaluates the distance at a point (useful for tests and placement). */
  distance(x: number, y: number, z: number): number {
    return this.sdf(x, y, z);
  }

  /** Meshes the shape at a given resolution. */
  mesh(resolution: number): MeshData {
    return meshSDF(this.sdf, padBounds(this.bounds, this.size * 0.02), { resolution });
  }

  /**
   * Compiles the shape. One mathematical definition becomes several representations: full
   * geometry up close, then coarser meshes as the object shrinks on screen.
   */
  build(ctx: BuildContext): THREE.Object3D {
    const full = this._detail ?? ctx.quality.sdfResolution;
    const mat = ctx.atmospheric((this._material ?? Material.plastic()).toThree(ctx.quality.materialOctaves));
    const lod = new THREE.LOD();
    lod.name = `physia.shape.${this.id}`;
    const levels = [full, Math.max(12, Math.round(full / 2.5)), Math.max(8, Math.round(full / 6))];
    const size = this.size;
    levels.forEach((res, i) => {
      const geometry = toBufferGeometry(this.mesh(res));
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.castShadow = this._castShadow;
      mesh.receiveShadow = true;
      lod.addLevel(mesh, i === 0 ? 0 : size * (i === 1 ? 12 : 40));
    });
    let [x, y, z] = this._position;
    if (this._ground) y += (ctx.ground ? ctx.ground.heightAt(x, z) : 0) - this.bounds.min[1] - size * 0.03;
    lod.position.set(x, y, z);
    lod.rotation.set(...this._rotation);
    return lod;
  }
}

export function toBufferGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
  g.setAttribute("pxCavity", new THREE.BufferAttribute(m.cavity, 1));
  g.setAttribute("pxEdge", new THREE.BufferAttribute(m.edge, 1));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}
