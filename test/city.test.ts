import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { Soup } from "../src/photo/builder";
import { UVSoup, facade, prism, rect, loft, sphere, tube, beam, poly } from "../src/photo/city";
import { equirectTexture } from "../src/photo/sky";

/** Every triangle's normal should point away from the given centre. */
function outwardFraction(s: Soup, centre: (p: THREE.Vector3) => THREE.Vector3): number {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  let good = 0, total = 0;
  for (let i = 0; i < s.idx.length; i += 3) {
    const [ia, ib, ic] = [s.idx[i], s.idx[i + 1], s.idx[i + 2]];
    a.fromArray(s.pos, ia * 3); b.fromArray(s.pos, ib * 3); c.fromArray(s.pos, ic * 3);
    n.subVectors(b, a).cross(m.subVectors(c, a));
    if (n.lengthSq() < 1e-12) continue;
    const mid = a.clone().add(b).add(c).divideScalar(3);
    total++;
    if (n.dot(mid.clone().sub(centre(mid))) > 0) good++;
  }
  return good / total;
}

describe("city pieces", () => {
  it("draws facade textures with lit windows only when asked", () => {
    const day = facade("glass", { seed: 1, lit: 0, size: 128 });
    const night = facade("office", { seed: 2, lit: 0.5, size: 128 });
    expect(day.material.map).toBeTruthy();
    expect(day.material.emissiveMap).toBeFalsy();
    expect(night.material.emissiveMap).toBeTruthy();
    expect(day.tileW).toBeGreaterThan(10);
    // facade floodlighting alone, with every window dark, still gives the frame a glow
    const washed = facade("glass", { seed: 3, lit: 0, wash: [0.5, 0.7, 1], size: 64 });
    const em = washed.material.emissiveMap as THREE.DataTexture;
    expect(em).toBeTruthy();
    expect(Array.from(em.image.data as Uint8Array).some((v, i) => i % 4 === 2 && v > 0)).toBe(true);
    expect(day.tileH).toBeGreaterThan(10);
  });

  it("floodlights a curtain wall in clean floor stripes of the flood color", () => {
    const S = 128;
    const f = facade("glass", { seed: 4, lit: 0, flood: [1, 0.5, 0.1], floors: 8, bays: 8, size: S });
    const d = (f.material.emissiveMap as THREE.DataTexture).image.data as Uint8Array;
    // mean of one channel along a pixel row; each floor is 16 rows, the lit spandrel at its base
    const row = (y: number, ch: number) => { let t = 0; for (let x = 0; x < S; x++) t += d[(y * S + x) * 4 + ch]; return t / S; };
    expect(row(17, 0)).toBeGreaterThan(row(26, 0) * 3);
    expect(row(17, 0)).toBeGreaterThan(row(17, 2) * 3);
  });

  it("builds prisms with outward walls and a roof, whatever the winding", () => {
    for (const pts of [rect(0, 0, 10, 6, 0.3), rect(0, 0, 10, 6, 0.3).reverse()]) {
      const s = new UVSoup();
      prism(s, pts, 0, 20, [1, 1, 1], { w: 3, h: 3 }, s);
      expect(outwardFraction(s, () => new THREE.Vector3(0, 10, 0))).toBe(1);
      expect(s.uv.length / 2).toBe(s.count);
    }
  });

  it("lofts a tapering tower and closes spheres and tubes outward", () => {
    const s = new Soup();
    loft(s, (t) => rect(0, 0, 20 * (1 - 0.5 * t), 20 * (1 - 0.5 * t)), (t) => t * 100, 10, [1, 1, 1]);
    expect(outwardFraction(s, (p) => new THREE.Vector3(0, Math.min(99, Math.max(1, p.y)), 0))).toBeGreaterThan(0.99);
    const b = new Soup();
    sphere(b, 5, 5, 5, 3, [1, 1, 1], 16, 10);
    expect(outwardFraction(b, () => new THREE.Vector3(5, 5, 5))).toBe(1);
    const t = new Soup();
    tube(t, [[0, 0, 0], [0, 10, 0], [0, 20, 0]], 1, [1, 1, 1], 8);
    expect(outwardFraction(t, (p) => new THREE.Vector3(0, p.y, 0))).toBe(1);
  });

  it("makes beams and polygons with valid indices", () => {
    const s = new Soup();
    beam(s, [0, 0, 0], [10, 2, 0], 0.5, 0.5, [1, 1, 1]);
    poly(s, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [1, 1, 1], [0, 1, 0]);
    expect(s.idx.length % 3).toBe(0);
    expect(Math.max(...s.idx)).toBeLessThan(s.count);
    expect(s.pos.every(Number.isFinite)).toBe(true);
  });

  it("bakes an equirect sky texture from a direction function", () => {
    const tex = equirectTexture((d, out) => { out[0] = d.y > 0 ? 1 : 0; out[1] = 0.5; out[2] = 0.25; }, 16, 8);
    const data = tex.image.data as Float32Array;
    expect(tex.image.width).toBe(16);
    expect(tex.image.height).toBe(8);
    // one row near the top is sky (y > 0), one near the bottom is not
    const top = data[(7 * 16 + 3) * 4], bottom = data[(0 * 16 + 3) * 4];
    expect(top + bottom).toBe(1);
  });
});
