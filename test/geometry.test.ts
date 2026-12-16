import { describe, expect, it } from "vitest";
import { Geometry } from "../src/geometry/Geometry";
import { meshSDF } from "../src/geometry/mesher";
import { opSmoothUnion, opSubtract, opUnion, sdBox, sdCylinder, sdSphere, sdTorus, smin } from "../src/geometry/sdf";

describe("signed distance primitives", () => {
  it("give exact distances for spheres and boxes", () => {
    const s = sdSphere(2);
    expect(s(0, 0, 0)).toBeCloseTo(-2);
    expect(s(3, 0, 0)).toBeCloseTo(1);
    const b = sdBox(1, 2, 3);
    expect(b(0, 0, 0)).toBeCloseTo(-1);
    expect(b(2, 0, 0)).toBeCloseTo(1);
    expect(b(2, 3, 0)).toBeCloseTo(Math.SQRT2);
  });
  it("cylinders stand along Y", () => {
    const c = sdCylinder(0.5, 4);
    expect(c(0, 1.9, 0)).toBeLessThan(0);
    expect(c(0, 2.1, 0)).toBeGreaterThan(0);
    expect(c(0.6, 0, 0)).toBeCloseTo(0.1);
  });
  it("torus lies in the XZ plane", () => {
    const t = sdTorus(2, 0.5);
    expect(t(2, 0, 0)).toBeCloseTo(-0.5);
    expect(t(0, 0, 2)).toBeCloseTo(-0.5);
    expect(t(0, 2, 0)).toBeGreaterThan(0);
  });
});

describe("booleans", () => {
  it("subtract carves a hole", () => {
    const d = opSubtract(sdSphere(2), sdCylinder(0.5, 4));
    expect(d(0, 0, 0)).toBeGreaterThan(0); // inside the bore
    expect(d(1, 0, 0)).toBeLessThan(0); // in the metal
  });
  it("smooth union is never larger than a hard union and blends near the seam", () => {
    expect(smin(1, 1, 0.5)).toBeLessThan(1);
    expect(smin(5, 0, 0.5)).toBeCloseTo(0);
    const hard = opUnion(sdSphere(1), sdSphere(1));
    const soft = opSmoothUnion(sdSphere(1), sdSphere(1), 0.3);
    expect(soft(0.5, 0.5, 0)).toBeLessThanOrEqual(hard(0.5, 0.5, 0));
  });
});

/** Signed volume of a closed triangle mesh (divergence theorem). */
function volume(pos: Float32Array, idx: Uint32Array | Uint16Array): number {
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    v += (pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) -
      pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) +
      pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c])) / 6;
  }
  return v;
}

describe("mesher", () => {
  const r = 1.5;
  const m = meshSDF(sdSphere(r), { min: [-2, -2, -2], max: [2, 2, 2] }, { resolution: 48 });

  it("places vertices on the surface", () => {
    let worst = 0;
    for (let i = 0; i < m.vertexCount; i++) {
      const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
      worst = Math.max(worst, Math.abs(Math.hypot(x, y, z) - r));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it("produces a closed, outward facing mesh with the right volume", () => {
    const v = volume(m.positions, m.indices);
    expect(v).toBeGreaterThan(0); // positive means triangles wind counter clockwise seen from outside
    expect(v).toBeCloseTo((4 / 3) * Math.PI * r ** 3, 0);
  });

  it("face winding agrees with the surface normals", () => {
    let agree = 0;
    const p = m.positions, n = m.normals, idx = m.indices;
    const tris = idx.length / 3;
    for (let t = 0; t < tris; t++) {
      const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      if (fx * n[a] + fy * n[a + 1] + fz * n[a + 2] > 0) agree++;
    }
    expect(agree / tris).toBeGreaterThan(0.99);
  });

  it("marks crevices as cavities and rims as edges", () => {
    // a block with a narrow groove cut across its top
    const block = opSubtract(sdBox(1, 0.5, 1), (x, y, z) => sdBox(0.08, 0.3, 1.2)(x, y - 0.5, z));
    const m = meshSDF(block, { min: [-1.2, -0.7, -1.2], max: [1.2, 0.7, 1.2] }, { resolution: 60 });
    let grooveCav = 0, flatCav = 0, ng = 0, nf = 0, rimEdge = 0, flatEdge = 0, nr = 0;
    for (let i = 0; i < m.vertexCount; i++) {
      const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
      if (Math.abs(z) > 0.8) continue;
      if (Math.abs(x) < 0.1 && y > 0.25 && y < 0.35) { grooveCav += m.cavity[i]; ng++; }
      if (Math.abs(x) > 0.4 && Math.abs(x) < 0.7 && y > 0.45) { flatCav += m.cavity[i]; flatEdge += m.edge[i]; nf++; }
      if (Math.abs(x) > 0.92 && y > 0.42) { rimEdge += m.edge[i]; nr++; }
    }
    expect(ng).toBeGreaterThan(0);
    expect(grooveCav / ng).toBeGreaterThan(flatCav / nf + 0.1);
    expect(rimEdge / nr).toBeGreaterThan(flatEdge / nf);
  });
});

describe("Shape API", () => {
  it("builds the spec example into a mesh", () => {
    const shape = Geometry.sphere(2).subtract(Geometry.cylinder(0.5, 4)).smooth(0.1).weather(0.3);
    expect(shape.sdf(0, 0, 0)).toBeGreaterThan(0); // the bore is empty
    expect(shape.sdf(1.2, 0, 0)).toBeLessThan(0); // the metal is solid
    const m = shape.mesh(40);
    expect(m.triangleCount).toBeGreaterThan(1000);
    expect(volume(m.positions, m.indices)).toBeGreaterThan(20);
  });
  it("is immutable for geometry operations", () => {
    const a = Geometry.box(1, 1, 1);
    const b = a.subtract(Geometry.sphere(0.6));
    expect(a.sdf(0, 0, 0)).toBeLessThan(0);
    expect(b.sdf(0, 0, 0)).toBeGreaterThan(0);
  });
  it("makes different rocks from different seeds", () => {
    const r1 = Geometry.rock(1, "a"), r2 = Geometry.rock(1, "b");
    expect(r1.sdf(0.5, 0.2, 0.1)).not.toBeCloseTo(r2.sdf(0.5, 0.2, 0.1), 5);
  });
});
