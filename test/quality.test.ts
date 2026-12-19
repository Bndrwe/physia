import { describe, expect, it } from "vitest";
import { AdaptiveController, detectTier, QUALITY_TIERS, resolveQuality, TIER_ORDER } from "../src/core/quality";

describe("detectTier", () => {
  it("treats software renderers as low end", () => {
    expect(detectTier({ gpu: "Google SwiftShader" })).toBe("low");
    expect(detectTier({ gpu: "llvmpipe (LLVM 15.0.7, 256 bits)" })).toBe("low");
  });
  it("ranks a desktop RTX machine at the top", () => {
    expect(detectTier({ gpu: "NVIDIA GeForce RTX 4070", cores: 16, memoryGB: 8, maxTextureSize: 32768 })).toBe("ultra");
  });
  it("is more careful on phones", () => {
    const desktop = detectTier({ gpu: "Apple M2", cores: 8, memoryGB: 8 });
    const phone = detectTier({ gpu: "Apple GPU", cores: 6, memoryGB: 4, mobile: true });
    expect(TIER_ORDER.indexOf(phone)).toBeLessThan(TIER_ORDER.indexOf(desktop));
  });
});

describe("quality tiers", () => {
  it("get monotonically more expensive", () => {
    for (let i = 1; i < TIER_ORDER.length; i++) {
      const a = QUALITY_TIERS[TIER_ORDER[i - 1]];
      const b = QUALITY_TIERS[TIER_ORDER[i]];
      expect(b.terrainResolution).toBeGreaterThanOrEqual(a.terrainResolution);
      expect(b.sdfResolution).toBeGreaterThanOrEqual(a.sdfResolution);
      expect(b.shadowMapSize).toBeGreaterThanOrEqual(a.shadowMapSize);
      expect(b.vegetationDensity).toBeGreaterThanOrEqual(a.vegetationDensity);
    }
  });
  it("resolve to a copy the caller can change", () => {
    const q = resolveQuality("high", {});
    q.bloom = !q.bloom;
    expect(QUALITY_TIERS.high.bloom).not.toBe(q.bloom);
  });
});

describe("AdaptiveController", () => {
  it("lowers resolution first, then the tier, when frames are slow", () => {
    const c = new AdaptiveController("high", { targetFPS: 60, minScale: 0.5, cooldownFrames: 2 });
    const decisions = [];
    for (let i = 0; i < 400; i++) {
      const d = c.update(40); // 25 fps
      if (d) decisions.push(d);
    }
    expect(decisions[0].tier).toBeUndefined();
    expect(decisions[0].scale).toBeLessThan(1);
    expect(decisions.some((d) => d.tier === "medium")).toBe(true);
    expect(c.scale).toBeGreaterThanOrEqual(0.5);
  });
  it("raises quality again when there is headroom", () => {
    const c = new AdaptiveController("low", { targetFPS: 60, cooldownFrames: 1 });
    for (let i = 0; i < 2000; i++) c.update(5);
    expect(c.tier).toBe("ultra");
  });
  it("ignores hitches such as a background tab", () => {
    const c = new AdaptiveController("medium", { targetFPS: 60 });
    for (let i = 0; i < 100; i++) expect(c.update(5000)).toBeNull();
    expect(c.frameMs).toBe(0);
  });
});
