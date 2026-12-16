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
import type { QualitySettings } from "../core/quality";

export interface LensOptions {
  vignette?: number;
  grain?: number;
  aberration?: number;
  /** Saturation multiplier after tone mapping. */
  saturation?: number;
  /** Contrast multiplier after tone mapping. */
  contrast?: number;
}

const LensShader = {
  name: "PhysiaLens",
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uVignette: { value: 0.28 },
    uGrain: { value: 0.025 },
    uAberration: { value: 0.0012 },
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

export class Pipeline {
  readonly composer: EffectComposer;
  readonly renderPass: RenderPass;
  readonly bloom: UnrealBloomPass;
  readonly output: OutputPass;
  readonly lens: ShaderPass;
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
  }

  render(time: number, dt: number): void {
    this.lens.uniforms.uTime.value = time;
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
  }
}

