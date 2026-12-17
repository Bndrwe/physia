/**
 * Photo renderer: a path tracer (three-gpu-pathtracer) for light that
 * bounces, soft sun shadows, true reflections and refraction, plus a
 * finishing pass that adds aerial perspective from a distance buffer, AgX
 * tone mapping, a lens vignette and fine film grain.
 */
import * as THREE from "three";
import { WebGLPathTracer } from "three-gpu-pathtracer";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

export interface PhotoOptions {
  bounces?: number;
  /** Distance in metres over which haze hides about 63% of the scene. */
  haze?: number;
  /** How strongly the haze takes the sky's horizon color. */
  hazeColor?: number;
  exposure?: number;
  grain?: number;
  vignette?: number;
  /** Edge-aware smoothing of leftover sample noise, 0 = off. */
  denoise?: number;
}

export class PhotoRenderer {
  readonly pathTracer: WebGLPathTracer;
  private distTarget: THREE.WebGLRenderTarget;
  private distMaterial: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  private composite: THREE.ShaderMaterial;
  private camera: THREE.PerspectiveCamera | null = null;

  constructor(readonly renderer: THREE.WebGLRenderer, readonly options: PhotoOptions = {}) {
    const pt = new WebGLPathTracer(renderer);
    pt.bounces = options.bounces ?? 5;
    pt.renderDelay = 0;
    pt.minSamples = 0;
    pt.fadeDuration = 0;
    pt.dynamicLowRes = false;
    pt.renderToCanvas = false;
    pt.multipleImportanceSampling = true;
    pt.filterGlossyFactor = 0.15;
    pt.tiles.set(1, 1);
    this.pathTracer = pt;
    const size = renderer.getSize(new THREE.Vector2()).multiplyScalar(renderer.getPixelRatio());
    this.distTarget = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.FloatType, format: THREE.RGBAFormat });
    this.distMaterial = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `varying vec3 vW; void main(){ gl_FragColor = vec4(length(vW - cameraPosition), vW.y, 0.0, 1.0); }`,
    });
    this.composite = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null },
        tDist: { value: this.distTarget.texture },
        tSky: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uHaze: { value: options.haze ?? 5000 },
        uHazeColor: { value: options.hazeColor ?? 1 },
        uExposure: { value: options.exposure ?? 1 },
        uGrain: { value: options.grain ?? 0.012 },
        uVignette: { value: options.vignette ?? 0.22 },
        uSeed: { value: 0 },
        uDenoise: { value: options.denoise ?? 0.6 },
        uTexel: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor; uniform sampler2D tDist; uniform sampler2D tSky;
        uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos;
        uniform float uHaze, uHazeColor, uExposure, uGrain, uVignette, uSeed, uDenoise; uniform vec2 uTexel;
        varying vec2 vUv;
        vec2 equirect(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5); }
        float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        void main(){
          vec3 col = texture2D(tColor, vUv).rgb;
          // firefly clamp: a pixel far brighter than all its neighbours is sample noise
          float lc = dot(col, vec3(0.2126, 0.7152, 0.0722));
          vec3 sum = vec3(0.0); float wsum = 0.0; float lmax = 0.0; vec3 mean = vec3(0.0);
          for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
            vec3 s = texture2D(tColor, vUv + vec2(float(i), float(j)) * uTexel).rgb;
            float ls = dot(s, vec3(0.2126, 0.7152, 0.0722));
            if (abs(i) <= 1 && abs(j) <= 1 && (i != 0 || j != 0)) { lmax = max(lmax, ls); mean += s; }
            float dl = log(1.0 + ls) - log(1.0 + lc);
            float w = exp(-float(i * i + j * j) / 4.5) * exp(-dl * dl / (0.02 + 0.0001));
            sum += s * w; wsum += w;
          }
          if (lc > lmax * 3.0 + 0.05) col = mean / 8.0;
          col = mix(col, sum / wsum, uDenoise);
          vec2 dh = texture2D(tDist, vUv).rg;
          float dist = dh.r;
          if (dist > 0.0) {
            vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
            vec3 dir = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
            // haze thins with height: integrate exp(-y/1200) along the ray
            float y0 = uCamPos.y, y1 = dh.g;
            float k = 1.0 / 1200.0;
            float dy = y1 - y0;
            float hf = abs(dy) < 1.0 ? exp(-y0 * k) : (exp(-y0 * k) - exp(-y1 * k)) / (dy * k);
            float T = exp(-dist / uHaze * hf);
            vec3 sky = texture2D(tSky, equirect(normalize(vec3(dir.x, max(dir.y, 0.015), dir.z)))).rgb;
            col = col * T + sky * uHazeColor * (1.0 - T);
          }
          col *= uExposure;
          vec2 q = vUv - 0.5;
          col *= 1.0 - uVignette * dot(q, q) * 2.2;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          float n = hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.xy * 1.37 - uSeed) - 1.0;
          gl_FragColor.rgb += n * uGrain;
        }`,
      toneMapped: true,
    });
    this.quad = new FullScreenQuad(this.composite);
  }

  setScene(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.camera = camera;
    this.pathTracer.setScene(scene, camera);
    this.composite.uniforms.tSky.value = scene.environment ?? scene.background;
    // distance buffer for haze (rendered once, the camera does not move)
    const r = this.renderer;
    const prevBg = scene.background;
    scene.background = null;
    scene.overrideMaterial = this.distMaterial;
    r.setRenderTarget(this.distTarget);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(null);
    scene.overrideMaterial = null;
    scene.background = prevBg;
  }

  get samples(): number { return this.pathTracer.samples; }

  sample(n = 1): void {
    for (let i = 0; i < n; i++) this.pathTracer.renderSample();
  }

  /** Draw the finished frame to the canvas. */
  present(): void {
    const cam = this.camera!;
    const u = this.composite.uniforms;
    u.tColor.value = this.pathTracer.target.texture;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCamWorld.value.copy(cam.matrixWorld);
    u.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
    u.uSeed.value = (u.uSeed.value + 17.13) % 1000;
    const sz = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    u.uTexel.value.set(1 / sz.x, 1 / sz.y);
    this.renderer.setRenderTarget(null);
    this.quad.render(this.renderer);
  }
}
