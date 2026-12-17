/**
 * The frame pipeline: HDR render, bloom, filmic tone mapping and a light lens pass
 * (vignette, grain, faint chromatic fringing) so frames read like photographs.
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { TexturePass } from "three/examples/jsm/postprocessing/TexturePass.js";
import { Accumulator } from "./Cinema";
import type { QualitySettings } from "../core/quality";

export interface LensOptions {
  vignette?: number;
  grain?: number;
  aberration?: number;
  /** Saturation multiplier after tone mapping. */
  saturation?: number;
  /** Contrast multiplier after tone mapping. */
  contrast?: number;
  /** Strength of sun shafts through gaps in trees, fog and buildings. Default 0.35, 0 turns them off. */
  shafts?: number;
}

const LensShader = {
  name: "PhysiaLens",
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uVignette: { value: 0.28 },
    uGrain: { value: 0.025 },
    uAberration: { value: 0.0006 },
    uSaturation: { value: 1.05 },
    uContrast: { value: 1.04 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uGrain, uAberration, uSaturation, uContrast;
    uniform vec2 uResolution;
    varying vec2 vUv;
    float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * r2 * uAberration * 8.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + off).b;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      col *= mix(1.0, smoothstep(0.85, 0.15, r2 * 1.6), uVignette);
      float n = hash(vUv * uResolution + fract(uTime * 13.7) * 97.0) - 0.5;
      col += n * uGrain * (1.0 - l * 0.6);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

/**
 * Sun shafts: light from the bright sky around the sun streaks through gaps in trees,
 * cables, fog and buildings. Works on the HDR image, so only light far brighter than the
 * scene's whites contributes, and objects in front of the sun occlude it naturally.
 */
const ShaftShader = {
  name: "PhysiaShafts",
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSun: { value: new THREE.Vector2(0.5, 0.5) },
    uVisible: { value: 0 },
    uThreshold: { value: 1 },
    uStrength: { value: 0.35 },
    uAspect: { value: 16 / 9 },
    uTint: { value: new THREE.Color(1, 0.9, 0.75) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uSun;
    uniform float uVisible, uThreshold, uStrength, uAspect;
    uniform vec3 uTint;
    varying vec2 vUv;
    float bright(vec2 uv) {
      vec3 c = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      return max(l - uThreshold, 0.0) / (1.0 + max(l - uThreshold, 0.0) / (uThreshold * 6.0));
    }
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uVisible <= 0.0) { gl_FragColor = base; return; }
      vec2 d = (uSun - vUv);
      float dist = length(d * vec2(uAspect, 1.0));
      const int N = 56;
      vec2 stepv = d / float(N) * 0.92;
      // a per-pixel offset breaks the stepping into fine noise that the sub-frames average out
      float j = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
      vec2 uv = vUv + stepv * j;
      float acc = 0.0, w = 1.0, wsum = 0.0;
      for (int i = 0; i < N; i++) {
        acc += bright(uv) * w;
        wsum += w;
        w *= 0.965;
        uv += stepv;
      }
      float shafts = acc / wsum * exp(-dist * 1.6) * uStrength * uVisible;
      gl_FragColor = vec4(base.rgb + uTint * shafts * uThreshold, base.a);
    }
  `,
};

export class Pipeline {
  readonly composer: EffectComposer;
  readonly renderPass: RenderPass;
  readonly bloom: UnrealBloomPass;
  readonly output: OutputPass;
  readonly lens: ShaderPass;
  readonly shafts: ShaderPass;
  /** Feeds an accumulated cinema frame into the chain in place of the live render. */
  readonly source: TexturePass;
  private accumulator: Accumulator | null = null;
  private size = new THREE.Vector2();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    quality: QualitySettings,
    lens: LensOptions = {},
  ) {
    renderer.getDrawingBufferSize(this.size);
    const target = new THREE.WebGLRenderTarget(this.size.x, this.size.y, {
      type: THREE.HalfFloatType,
      samples: quality.msaa,
    });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    this.source = new TexturePass(null as unknown as THREE.Texture);
    this.source.enabled = false;
    this.composer.addPass(this.source);
    this.shafts = new ShaderPass(ShaftShader);
    this.shafts.enabled = false;
    this.composer.addPass(this.shafts);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(this.size.x, this.size.y), 0.16, 0.35, 1.4);
    this.bloom.enabled = quality.bloom;
    this.composer.addPass(this.bloom);
    this.output = new OutputPass();
    this.composer.addPass(this.output);
    this.lens = new ShaderPass(LensShader);
    const u = this.lens.uniforms;
    if (lens.vignette !== undefined) u.uVignette.value = lens.vignette;
    if (lens.grain !== undefined) u.uGrain.value = lens.grain;
    if (lens.aberration !== undefined) u.uAberration.value = lens.aberration;
    if (lens.saturation !== undefined) u.uSaturation.value = lens.saturation;
    if (lens.contrast !== undefined) u.uContrast.value = lens.contrast;
    this.composer.addPass(this.lens);
  }

  applyQuality(q: QualitySettings): void {
    this.bloom.enabled = q.bloom;
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.lens.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    this.shafts.uniforms.uAspect.value = width / height;
    this.accumulator?.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
  }

  /**
   * Renders a finished cinema frame: n sub-frames averaged in HDR (prepare(i) moves the
   * camera and time for each), then bloom, tone mapping and the lens pass once.
   */
  renderAccumulated(renderer: THREE.WebGLRenderer, n: number, prepare: (i: number) => void, time: number): void {
    renderer.getDrawingBufferSize(this.size);
    if (!this.accumulator) this.accumulator = new Accumulator(this.size.x, this.size.y);
    else this.accumulator.setSize(this.size.x, this.size.y);
    const pass = this.renderPass;
    const tex = this.accumulator.run(renderer, pass.scene, pass.camera, n, prepare);
    this.source.map = tex;
    this.renderPass.enabled = false;
    this.source.enabled = true;
    this.lens.uniforms.uTime.value = time;
    this.composer.render(1 / 24);
    this.renderPass.enabled = true;
    this.source.enabled = false;
  }

  render(time: number, dt: number): void {
    this.lens.uniforms.uTime.value = time;
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
  }
}

