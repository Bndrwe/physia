import { describe, expect, it } from "vitest";
import { apertureRadius, concentricDisk, halton, subFrames } from "../src/render/Cinema";

describe("cinema sampling", () => {
  it("halton covers [0, 1) evenly", () => {
    expect(halton(1, 2)).toBe(0.5);
    expect(halton(2, 2)).toBe(0.25);
    expect(halton(1, 3)).toBeCloseTo(1 / 3);
    const xs = Array.from({ length: 64 }, (_, i) => halton(i + 1, 2));
    for (let b = 0; b < 8; b++) expect(xs.filter((x) => x >= b / 8 && x < (b + 1) / 8).length).toBe(8);
  });

  it("concentric disk stays inside the unit disc and keeps the centre", () => {
    expect(concentricDisk(0.5, 0.5)).toEqual([0, 0]);
    for (let i = 1; i < 200; i++) {
      const [x, y] = concentricDisk(halton(i, 5), halton(i, 7));
      expect(Math.hypot(x, y)).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("sub-frames are deterministic, centred in the pixel and spread over the shutter", () => {
    const a = subFrames({ samples: 16, shutter: 0.5, fps: 24 });
    expect(subFrames({ samples: 16, shutter: 0.5, fps: 24 })).toEqual(a);
    expect(a).toHaveLength(16);
    const half = 0.5 / 24 / 2;
    for (const s of a) {
      expect(Math.abs(s.jitter[0])).toBeLessThanOrEqual(0.5);
      expect(Math.abs(s.dt)).toBeLessThanOrEqual(half + 1e-9);
    }
    const times = a.map((s) => s.dt).sort((x, y) => x - y);
    expect(new Set(times.map((t) => t.toFixed(6))).size).toBe(16);
    expect(subFrames({ samples: 1 })).toEqual([{ jitter: [0, 0], lens: [0, 0], dt: 0 }]);
  });

  it("aperture follows focal length over f-number", () => {
    expect(apertureRadius(50, 2)).toBeCloseTo(0.0125);
    expect(apertureRadius(50, 0)).toBe(0);
    expect(apertureRadius(35)).toBe(0);
  });
});
