import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { Soup } from "../src/photo/builder";
import { conifer, broadleaf, blade, stone } from "../src/photo/plants";
import { terrainMesh, erodedFbm, ridged } from "../src/photo/terrain";
import { skyRadiance, sunTransmittance } from "../src/photo/sky";
import { createNoise } from "../src/math/noise";
import { mulberry32 } from "../src/math/random";

describe("photo content", () => {
  it("grows varied, finite conifers", () => {
    const a = new Soup(), b = new Soup();
    conifer(a, 0, 0, 0, { height: 20, color: [0.03, 0.05, 0.03] }, mulberry32(1));
    conifer(b, 0, 0, 0, { height: 20, color: [0.03, 0.05, 0.03] }, mulberry32(2));
    expect(a.idx.length).toBeGreaterThan(300);
    expect(a.idx.length).not.toBe(b.idx.length);
    expect(a.pos.every(Number.isFinite)).toBe(true);
    const box = a.mesh(new THREE.MeshBasicMaterial(), "t").geometry.boundingSphere!;
    expect(box.radius).toBeGreaterThan(8);
    expect(box.radius).toBeLessThan(14);
  });
  it("builds broadleaf trees, blades and stones", () => {
    const s = new Soup(), r = mulberry32(3);
    broadleaf(s, 0, 0, 0, { height: 12, color: [0.1, 0.15, 0.04] }, r);
    blade(s, 0, 0, 0, 0.5, 0.01, 0, 0.3, [0, 0.1, 0], [0.2, 0.2, 0.1]);
    stone(s, 0, 0, 0, 0.5, [0.2, 0.2, 0.2], r, 2);
    expect(s.idx.length % 3).toBe(0);
    expect(Math.max(...s.idx)).toBeLessThan(s.count);
  });
  it("meshes terrain with upward normals and finer cells near the focus", () => {
    const m = terrainMesh(() => 0, (_x, _z, _y, _s, c) => c.setRGB(0.2, 0.2, 0.2), { focus: [0, 0], extent: 1000, resolution: 64, near: 1 });
    const n = m.geometry.getAttribute("normal");
    expect(n.getY(100)).toBeGreaterThan(0.99);
    const p = m.geometry.getAttribute("position");
    const row = (i: number) => Math.abs(p.getX(32 * 64 + i + 1) - p.getX(32 * 64 + i));
    expect(row(31)).toBeLessThan(row(1));
  });
  it("noise helpers stay bounded", () => {
    const n = createNoise(4);
    for (let i = 0; i < 200; i++) {
      const e = erodedFbm(n, i * 0.37, i * 0.11), r = ridged(n, i * 0.21, -i * 0.3);
      expect(Math.abs(e)).toBeLessThan(1.5);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1.2);
    }
  });
  it("sky is blue overhead and the low sun is reddened", () => {
    const sun = new THREE.Vector3(0.8, 0.1, -0.6).normalize();
    const out = [0, 0, 0];
    skyRadiance(new THREE.Vector3(0, 1, 0), sun, 20, 1.5, out);
    expect(out[2]).toBeGreaterThan(out[0]);
    const t = sunTransmittance(sun);
    expect(t.r).toBeGreaterThan(t.b);
  });
});
