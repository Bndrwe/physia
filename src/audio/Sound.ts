/**
 * Sound.synthesize: stereo sound made from the same numbers as the picture. No samples or
 * recordings: wind is filtered noise whose loudness follows the gusts that bend the grass
 * at the listener, rain is thousands of tiny drop transients, water laps in slow swells, and
 * moving sources (a boat engine) are placed, attenuated and panned from where they are
 * relative to the camera at every moment. Deterministic for a seed, like the renders.
 *
 * Pure math with no browser APIs, so it runs anywhere and can be written to a WAV file.
 */

export type Vec3 = [number, number, number];

export interface SoundSource {
  /** Where the source is at time t (world metres). */
  at: (t: number) => Vec3;
  /** "engine" (a diesel hull drone) or "hum" (a steady electrical hum). */
  kind: "engine" | "hum";
  /** Loudness at 10 m, 0..1. Default 0.5. */
  loudness?: number;
  /** Fundamental frequency in Hz. Default 42 for an engine, 100 for a hum. */
  pitch?: number;
}

export interface SoundOptions {
  duration: number;
  sampleRate?: number;
  seed?: number;
  /** Listener position and look target over time (the camera). */
  listener: (t: number) => { position: Vec3; target: Vec3 };
  /** Wind strength 0..1; gusts travel exactly as they do through Nature.grass. */
  wind?: number;
  /** Grass or leaves near the listener that rustle in the gusts, 0..1. */
  rustle?: number;
  /** Small waves lapping on a shore, 0..1. */
  water?: number;
  /** Rain falling or dripping, 0..1. */
  rain?: number;
  /** Distant city rumble and traffic, 0..1. */
  city?: number;
  /** Occasional distant bird calls, 0..1. */
  birds?: number;
  sources?: SoundSource[];
  /** Overall level. Default 1. */
  gain?: number;
}

/** Deterministic white noise. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** One-pole low-pass whose cutoff can change every sample. */
class LowPass {
  private y = 0;
  run(x: number, cutoff: number, sr: number): number {
    const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    this.y += a * (x - this.y);
    return this.y;
  }
}

/** Two-pole state-variable band-pass. */
class BandPass {
  private low = 0;
  private band = 0;
  run(x: number, freq: number, q: number, sr: number): number {
    const f = 2 * Math.sin((Math.PI * Math.min(freq, sr / 10)) / sr);
    const high = x - this.low - this.band / Math.max(q, 0.7);
    this.band += f * high;
    this.low += f * this.band;
    return this.band;
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Synthesizes the soundtrack for a shot. Returns left and right channels. */
export function synthesize(o: SoundOptions): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const sr = o.sampleRate ?? 48000;
  const n = Math.round(o.duration * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const noiseL = rng((o.seed ?? 7) * 7919 + 1);
  const noiseR = rng((o.seed ?? 7) * 104729 + 3);
  const events = rng((o.seed ?? 7) * 1299709 + 5);

  const wind = o.wind ?? 0, rustle = o.rustle ?? 0, water = o.water ?? 0, rain = o.rain ?? 0, city = o.city ?? 0, birds = o.birds ?? 0;
  const fWindL = new LowPass(), fWindR = new LowPass();
  const fRustL = new BandPass(), fRustR = new BandPass();
  const fWaterL = new BandPass(), fWaterR = new BandPass();
  const fCityL = new LowPass(), fCityR = new LowPass();
  const fHissL = new BandPass(), fHissR = new BandPass();
  const fEngine = (o.sources ?? []).map(() => new LowPass());

  // rain: drops scheduled as decaying ticks with random pan and brightness
  const drops: { at: number; amp: number; pan: number; freq: number }[] = [];
  const rate = rain * 900;
  for (let t = 0; rate > 0 && t < o.duration; ) {
    t += -Math.log(Math.max(1e-6, (events() + 1) / 2)) / rate;
    drops.push({ at: t, amp: 0.15 + 0.85 * ((events() + 1) / 2) ** 3, pan: events(), freq: 1800 + 4000 * ((events() + 1) / 2) });
  }
  // birds: a few short descending whistles
  const calls: { at: number; pan: number; f0: number; len: number }[] = [];
  for (let t = 1 + 3 * ((events() + 1) / 2); birds > 0 && t < o.duration; t += (2.5 + 5 * ((events() + 1) / 2)) / birds) {
    calls.push({ at: t, pan: events() * 0.8, f0: 2600 + 1600 * ((events() + 1) / 2), len: 0.12 + 0.18 * ((events() + 1) / 2) });
  }
  // lapping: a handful of slow swells with fixed phases
  const swells = Array.from({ length: 4 }, () => ({ f: 0.18 + 0.35 * ((events() + 1) / 2), p: events() * Math.PI }));

  const block = 256;
  let pos: Vec3 = [0, 0, 0];
  let fwd = [0, 0, 1], rightV = [1, 0, 0];
  let gust = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (i % block === 0) {
      const l = o.listener(t);
      pos = l.position;
      const dx = l.target[0] - pos[0], dz = l.target[2] - pos[2];
      const len = Math.hypot(dx, dz) || 1;
      fwd = [dx / len, 0, dz / len];
      rightV = [-fwd[2], 0, fwd[0]];
      // the same travelling gust that bends Nature.grass at the listener's feet
      gust = 0.55 + 0.45 * Math.sin(pos[0] * 0.11 + pos[2] * 0.07 - t * 1.3);
    }
    let L = 0, R = 0;
    const wl = noiseL(), wr = noiseR();

    if (wind > 0) {
      const g = 0.25 + 0.75 * gust * gust;
      const cut = 180 + 650 * gust * wind;
      L += fWindL.run(wl, cut, sr) * wind * g * 1.6;
      R += fWindR.run(wr, cut, sr) * wind * g * 1.6;
    }
    if (rustle > 0) {
      const g = Math.pow(gust, 3) * (0.6 + 0.4 * Math.sin(t * 6 + 1.3));
      L += fRustL.run(wl, 3800, 0.8, sr) * rustle * g * 0.35;
      R += fRustR.run(wr, 4300, 0.8, sr) * rustle * g * 0.35;
    }
    if (water > 0) {
      let env = 0;
      for (const s of swells) env += Math.max(0, Math.sin(t * s.f * Math.PI * 2 + s.p));
      env = Math.pow(env / swells.length, 2.2) * 3;
      const f = 380 + 420 * env;
      L += fWaterL.run(wl, f, 1.2, sr) * water * (0.12 + env) * 0.6;
      R += fWaterR.run(wr, f * 1.1, 1.2, sr) * water * (0.12 + env) * 0.6;
    }
    if (city > 0) {
      const swell = 0.7 + 0.3 * Math.sin(t * 0.21) * Math.sin(t * 0.13 + 2);
      L += fCityL.run(wl, 140, sr) * city * swell * 2.2;
      R += fCityR.run(wr, 150, sr) * city * swell * 2.2;
    }
    if (rain > 0) {
      L += fHissL.run(wl, 6000, 0.6, sr) * rain * 0.05;
      R += fHissR.run(wr, 6500, 0.6, sr) * rain * 0.05;
    }
    // moving sources, placed relative to the camera
    (o.sources ?? []).forEach((s, k) => {
      const p = s.at(t);
      const dx = p[0] - pos[0], dy = p[1] - pos[1], dz = p[2] - pos[2];
      const d = Math.max(3, Math.hypot(dx, dy, dz));
      const side = (dx * rightV[0] + dz * rightV[2]) / d;
      const amp = ((s.loudness ?? 0.5) * 10) / d;
      let v = 0;
      if (s.kind === "engine") {
        const f0 = s.pitch ?? 42;
        const ph = 2 * Math.PI * f0 * t;
        v = Math.sin(ph) * 0.6 + Math.sin(ph * 2 + 0.4) * 0.35 + Math.sin(ph * 3 + 1.1) * 0.2;
        v *= 0.75 + 0.25 * Math.sin(2 * Math.PI * (f0 / 4) * t); // cylinder firing
        v += fEngine[k].run(wl, 300, sr) * 1.5;
      } else {
        const f0 = s.pitch ?? 100;
        v = Math.sin(2 * Math.PI * f0 * t) * 0.5 + Math.sin(4 * Math.PI * f0 * t) * 0.2;
      }
      // the far bank absorbs highs; air too
      const a = (side + 1) * 0.25 * Math.PI;
      L += v * amp * Math.cos(a) * 0.5;
      R += v * amp * Math.sin(a) * 0.5;
    });
    left[i] = L;
    right[i] = R;
  }

  // rain drops: short bright ticks with a quick decay
  for (const dr of drops) {
    const start = Math.floor(dr.at * sr);
    const len = Math.floor(sr * 0.012);
    const a = (dr.pan + 1) * 0.25 * Math.PI;
    for (let j = 0; j < len && start + j < n; j++) {
      const v = Math.sin((2 * Math.PI * dr.freq * j) / sr) * Math.exp(-j / (sr * 0.0018)) * dr.amp * rain * 0.12;
      left[start + j] += v * Math.cos(a);
      right[start + j] += v * Math.sin(a);
    }
  }
  // bird calls: two quick descending notes, far away
  for (const c of calls) {
    const start = Math.floor(c.at * sr);
    const len = Math.floor(c.len * sr);
    const a = (c.pan + 1) * 0.25 * Math.PI;
    let ph = 0;
    for (let j = 0; j < len && start + j < n; j++) {
      const u = j / len;
      const f = c.f0 * (1 - 0.35 * u) * (u > 0.55 ? 0.82 : 1);
      ph += (2 * Math.PI * f) / sr;
      const env = smooth(0, 0.08, u) * (1 - smooth(0.8, 1, u)) * (u > 0.5 && u < 0.56 ? 0.1 : 1);
      const v = Math.sin(ph) * env * birds * 0.05;
      left[start + j] += v * Math.cos(a);
      right[start + j] += v * Math.sin(a);
    }
  }

  // master: gain, soft limit, fade in and out
  const gain = o.gain ?? 1;
  let peak = 1e-6;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const norm = (0.55 / peak) * gain;
  const fade = Math.floor(sr * 0.25);
  for (let i = 0; i < n; i++) {
    const f = Math.min(1, i / fade, (n - 1 - i) / fade);
    left[i] = Math.tanh(left[i] * norm) * f;
    right[i] = Math.tanh(right[i] * norm) * f;
  }
  return { left, right, sampleRate: sr };
}

/** Encodes stereo float samples as a 16-bit PCM WAV file. */
export function toWav(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array {
  const n = left.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n * 4, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, left[i])) * 32767, true);
    v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, right[i])) * 32767, true);
  }
  return new Uint8Array(buf);
}
