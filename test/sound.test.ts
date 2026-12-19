import { describe, expect, it } from "vitest";
import { synthesize, toWav } from "../src/audio/Sound";

const listener = (t: number) => ({ position: [t, 1.7, 0] as [number, number, number], target: [100, 1.7, 0] as [number, number, number] });

describe("Sound", () => {
  it("is deterministic and bounded", () => {
    const o = { duration: 0.5, sampleRate: 8000, listener, wind: 0.6, rain: 0.4, water: 0.5 };
    const a = synthesize(o), b = synthesize(o);
    expect(Array.from(a.left)).toEqual(Array.from(b.left));
    expect(a.left.length).toBe(4000);
    for (const v of a.left) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it("pans a source to the side it is on", () => {
    // looking down +x, a source at +z is on the right
    const s = synthesize({ duration: 0.4, sampleRate: 8000, listener: () => ({ position: [0, 0, 0], target: [10, 0, 0] }), sources: [{ kind: "hum", at: () => [0, 0, 20] }] });
    const e = (c: Float32Array) => c.reduce((a, v) => a + v * v, 0);
    expect(e(s.right)).toBeGreaterThan(e(s.left) * 4);
  });

  it("writes a valid 16-bit stereo WAV", () => {
    const w = toWav(new Float32Array(10), new Float32Array(10), 48000);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe("RIFF");
    expect(w.length).toBe(44 + 40);
  });
});
