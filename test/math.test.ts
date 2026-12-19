import { describe, expect, it } from "vitest";
import { createNoise, fbm2, ridged2 } from "../src/math/noise";
import { Random } from "../src/math/random";

describe("Random", () => {
  it("is deterministic for a seed and different across seeds", () => {
    const a = new Random("x"), b = new Random("x"), c = new Random("y");
    const sa = Array.from({ length: 5 }, () => a.float());
    expect(Array.from({ length: 5 }, () => b.float())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.float())).not.toEqual(sa);
  });
  it("keeps ranges", () => {
    const r = new Random(3);
    for (let i = 0; i < 1000; i++) {
      const v = r.range(-2, 5);
      expect(v).toBeGreaterThanOrEqual(-2);
      expect(v).toBeLessThan(5);
      const k = r.int(1, 3);
      expect([1, 2, 3]).toContain(k);
    }
  });
});

describe("noise", () => {
  it("is deterministic, smooth and bounded", () => {
    const n1 = createNoise("seed"), n2 = createNoise("seed");
    let max = 0;
    for (let i = 0; i < 2000; i++) {
      const x = i * 0.137, y = i * 0.071;
      const v = n1.noise2(x, y);
      expect(v).toBe(n2.noise2(x, y));
      max = Math.max(max, Math.abs(v));
      // continuity: a tiny step changes the value only a little
      expect(Math.abs(n1.noise2(x + 1e-4, y) - v)).toBeLessThan(1e-2);
    }
    expect(max).toBeLessThanOrEqual(1.25);
    expect(max).toBeGreaterThan(0.3);
  });
  it("fbm and ridged stay in sensible ranges", () => {
    const n = createNoise(1);
    for (let i = 0; i < 500; i++) {
      const f = fbm2(n, i * 0.31, i * 0.17, 6);
      const r = ridged2(n, i * 0.31, i * 0.17, 6);
      expect(Math.abs(f)).toBeLessThanOrEqual(1.01);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1.01);
    }
  });
});
