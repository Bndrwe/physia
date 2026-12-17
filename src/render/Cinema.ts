/**
 * Cinema capture: renders one finished frame from many sub-frames, the way an offline
 * renderer does. Every sub-frame moves three things a little:
 *
 *  - where inside the pixel the camera samples (anti-aliasing, no shimmer on thin lines)
 *  - where on the lens aperture the ray starts (true depth of field, thin lens model)
 *  - when inside the shutter interval the world is sampled (true motion blur)
 *
 * The sub-frames are averaged in linear HDR before bloom and tone mapping, so the result
 * behaves like light collected on a sensor. Everything is driven by one deterministic time.
 */
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

export interface CinemaOptions {
  /** Sub-frames per finished frame. 1 is the plain real-time render. Default 16. */
  samples?: number;
  /** Shutter open time as a fraction of the frame (0.5 is the film-standard 180 degree shutter). 0 freezes motion. */
  shutter?: number;
  /** Frames per second the shutter is measured against. Default 24. */
  fps?: number;
  /** Aperture as an f-number (2.8, 5.6, 11...). 0 or undefined keeps everything sharp. */
  fStop?: number;
  /** Distance in metres the lens is focused at. Defaults to the camera target. */
  focus?: number;
}

/** Radical inverse in a prime base: low-discrepancy samples that cover the pixel evenly. */
export function halton(i: number, base: number): number {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** Maps a unit square sample onto a disc without clumping (Shirley-Chiu concentric map). */
export function concentricDisk(u: number, v: number): [number, number] {
  const a = 2 * u - 1;
  const b = 2 * v - 1;
  if (a === 0 && b === 0) return [0, 0];
  let r: number;
  let phi: number;
  if (Math.abs(a) > Math.abs(b)) {
    r = a;
    phi = (Math.PI / 4) * (b / a);
  } else {
    r = b;
    phi = Math.PI / 2 - (Math.PI / 4) * (a / b);
  }
  return [r * Math.cos(phi), r * Math.sin(phi)];
}

export interface SubFrame {
  /** Pixel offset in [-0.5, 0.5]. */
  jitter: [number, number];
  /** Point on the unit lens disc. */
  lens: [number, number];
  /** Time offset in seconds relative to the frame time. */
  dt: number;
}

/** The sub-frame pattern for one frame. Deterministic, so captures are repeatable. */
export function subFrames(opts: CinemaOptions): SubFrame[] {
  const n = Math.max(1, Math.round(opts.samples ?? 16));
  const fps = opts.fps ?? 24;
  const shutter = (opts.shutter ?? 0.5) / fps;
  const out: SubFrame[] = [];
  for (let i = 0; i < n; i++) {
    const k = i + 1;
    // pixel and lens use different prime pairs; time is stratified and decorrelated by a golden shuffle
    const jitter: [number, number] = n === 1 ? [0, 0] : [halton(k, 2) - 0.5, halton(k, 3) - 0.5];
    const lens = n === 1 ? ([0, 0] as [number, number]) : concentricDisk(halton(k, 5), halton(k, 7));
    const ts = n === 1 ? 0.5 : (((i * 0.6180339887) % 1) * n + 0.5) / n;
    out.push({ jitter, lens, dt: (ts - 0.5) * shutter });
  }
  return out;
}

/** Aperture radius in metres for a lens of this focal length (mm) at this f-number. */
export function apertureRadius(focalLengthMm: number, fStop?: number): number {
  if (!fStop || fStop <= 0) return 0;
  return focalLengthMm / fStop / 2 / 1000;
}

const AccumulateShader = {
  uniforms: { tSample: { value: null as THREE.Texture | null }, uWeight: { value: 1 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tSample;
    uniform float uWeight;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tSample, vUv).rgb;
      // keep a stray firefly (a glint caught in one sub-frame) from becoming a square blob
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= min(1.0, 400.0 / max(l, 1e-4));
      gl_FragColor = vec4(c * uWeight, uWeight);
    }
  `,
};

/** Accumulates HDR sub-frames into one averaged frame. */
export class Accumulator {
  readonly sample: THREE.WebGLRenderTarget;
  readonly accum: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private material: THREE.ShaderMaterial;

  constructor(width: number, height: number) {
    this.sample = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType });
    this.accum = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType });
    this.material = new THREE.ShaderMaterial({
      ...AccumulateShader,
      uniforms: THREE.UniformsUtils.clone(AccumulateShader.uniforms),
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    this.material.uniforms.tSample.value = this.sample.texture;
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(width: number, height: number): void {
    this.sample.setSize(width, height);
    this.accum.setSize(width, height);
  }

  /** Renders n sub-frames, calling prepare(i) before each, and leaves the mean in accum. */
  run(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, n: number, prepare: (i: number) => void): THREE.Texture {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.setRenderTarget(this.accum);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    this.material.uniforms.uWeight.value = 1 / n;
    for (let i = 0; i < n; i++) {
      prepare(i);
      renderer.autoClear = true;
      renderer.setRenderTarget(this.sample);
      renderer.render(scene, camera);
      renderer.autoClear = false;
      renderer.setRenderTarget(this.accum);
      this.quad.render(renderer);
    }
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
    return this.accum.texture;
  }

  dispose(): void {
    this.sample.dispose();
    this.accum.dispose();
    this.quad.dispose();
    this.material.dispose();
  }
}
