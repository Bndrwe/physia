import { describe, expect, it } from "vitest";
import { Heightfield, erode, makeLandform, thermal } from "../src/nature/heightfield";
import { sunDirection, sunElevation, sunLight } from "../src/atmosphere/sun";
import { Material } from "../src/materials/Material";

describe("terrain simulation", () => {
  const make = () => {
    const hf = new Heightfield(64, 200);
    const land = makeLandform({ elevation: 50, seed: "t", ruggedness: 0.7, featureScale: 120, valley: 0.6 });
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
      const [x, z] = hf.toWorld(i, j);
      hf.heights[i + j * 64] = land(x, z, 100);
    }
    return hf;
  };
  it("samples heights smoothly and exactly at grid points", () => {
    const hf = make();
    for (let k = 0; k < 50; k++) {
      const i = 2 + (k * 7) % 58, j = 2 + (k * 11) % 58;
      const [x, z] = hf.toWorld(i, j);
      expect(hf.heightAt(x, z)).toBeCloseTo(hf.heights[i + j * 64], 4);
      // between grid points the smooth sample stays close to the bilinear one
      const mx = x + hf.cell * 0.37, mz = z + hf.cell * 0.61;
      expect(Math.abs(hf.heightAt(mx, mz) - hf.sample(hf.heights, mx, mz))).toBeLessThan(2);
    }
  });
  it("is deterministic", () => {
    const a = make(), b = make();
    erode(a, { amount: 0.5, seed: 1 });
    erode(b, { amount: 0.5, seed: 1 });
    expect(Array.from(a.heights)).toEqual(Array.from(b.heights));
  });
  it("erosion carves channels and records where water flowed", () => {
    const hf = make();
    const before = Float32Array.from(hf.heights);
    erode(hf, { amount: 0.8, seed: 2 });
    let changed = 0, flow = 0;
    for (let i = 0; i < before.length; i++) {
      if (Math.abs(before[i] - hf.heights[i]) > 1e-3) changed++;
      flow += hf.flow[i];
    }
    expect(changed).toBeGreaterThan(before.length * 0.2);
    expect(flow).toBeGreaterThan(0);
    for (const h of hf.heights) expect(Number.isFinite(h)).toBe(true);
  });
  it("thermal erosion relaxes slopes steeper than the talus angle", () => {
    const hf = new Heightfield(32, 32);
    hf.heights[16 + 16 * 32] = 30; // a needle
    thermal(hf, 30);
    expect(hf.heights[16 + 16 * 32]).toBeLessThan(30);
  });
});

describe("sun", () => {
  it("follows the named times of day", () => {
    expect(sunElevation("noon")).toBeGreaterThan(sunElevation("morning"));
    expect(sunElevation("sunset")).toBeGreaterThan(0);
    expect(sunElevation("night")).toBeLessThan(0);
    const d = sunDirection(30, 180);
    expect(d.length()).toBeCloseTo(1);
    expect(d.y).toBeCloseTo(0.5);
  });
  it("turns warm and dim near the horizon", () => {
    const noon = sunLight(60), sunset = sunLight(3);
    expect(sunset.intensity).toBeLessThan(noon.intensity);
    expect(sunset.color.b / sunset.color.r).toBeLessThan(noon.color.b / noon.color.r);
  });
});

describe("Material", () => {
  it("chains and clones without shared state", () => {
    const a = Material.copper().oxidize(0.4).scratch(0.2);
    const b = a.clone().oxidize(0.9);
    expect(a.params.oxidation).toBeCloseTo(0.4);
    expect(b.params.oxidation).toBeCloseTo(0.9);
    expect(a.params.scratches).toBeCloseTo(0.2);
  });
  it("compiles to a physically based three.js material with the right shader branch", () => {
    const m = Material.granite().dirt(0.3).toThree();
    expect(m.type).toBe("MeshPhysicalMaterial");
    expect(Object.keys(m.defines ?? {})).toContain("PX_STONE");
    const metal = Material.steel().toThree();
    expect(metal.metalness).toBe(1);
  });
});
