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
  /** Per-channel gain before tone mapping, like a camera's white balance (default 1, 1, 1). */
  whiteBalance?: [number, number, number];
  grain?: number;
  vignette?: number;
  /** Edge-aware smoothing of leftover sample noise, 0 = off. */
  denoise?: number;
  /** Color saturation before tone mapping (AgX mutes color; 1 = unchanged). */
  saturation?: number;
  /** Low ground fog, ray marched once per view through a noise field. */
  fog?: FogOptions;
  /** S-curve contrast after tone mapping, as a photo editor would add (0 = off, 0.3 is moderate). */
  contrast?: number;
  /** Saturation after tone mapping, where AgX has muted bright colors (1 = unchanged). */
  punch?: number;
  /** Lens glare: how much of each pixel's light spreads into a soft halo (0 = off, 0.03 is subtle). */
  bloom?: number;
  /** Height of a water surface. Leftover noise in its glossy reflections is smoothed along the vertical streaks that ripples draw. */
  water?: { level: number; streak?: number };
}

export interface FogOptions {
  /** Extinction per metre at the fog's base. */
  density: number;
  /** Height in metres over which density falls by 1/e. */
  falloff: number;
  /** No fog above this height. */
  top: number;
  /** Size of the fog's billows in metres. */
  scale: number;
  /** 0..1, how much of the area the fog covers. */
  coverage?: number;
  /** Ambient light on the fog (linear, scene units). */
  ambient: THREE.Color;
  sunDirection?: THREE.Vector3;
  sunColor?: THREE.Color;
  /** Fog thickens toward this horizontal direction (x, z) ... */
  toward?: [number, number];
  /** ... over this many metres around `origin` along it. */
  span?: number;
  origin?: [number, number];
}

export class PhotoRenderer {
  readonly pathTracer: WebGLPathTracer;
  private distTarget: THREE.WebGLRenderTarget;
  private distMaterial: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  private composite: THREE.ShaderMaterial;
  private camera: THREE.PerspectiveCamera | null = null;
  private fogTarget: THREE.WebGLRenderTarget | null = null;
  private scene: THREE.Scene | null = null;
  private bloomDown: THREE.WebGLRenderTarget[] = [];
  private bloomUp: THREE.WebGLRenderTarget[] = [];
  private downQuad: FullScreenQuad | null = null;
  private upQuad: FullScreenQuad | null = null;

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
        uWB: { value: new THREE.Vector3(...(options.whiteBalance ?? [1, 1, 1])) },
        uGrain: { value: options.grain ?? 0.012 },
        uVignette: { value: options.vignette ?? 0.22 },
        uSeed: { value: 0 },
        uDenoise: { value: options.denoise ?? 0.6 },
        uTexel: { value: new THREE.Vector2(1, 1) },
        tFog: { value: null },
        uFog: { value: 0 },
        uSat: { value: options.saturation ?? 1 },
        uContrast: { value: options.contrast ?? 0 },
        uPunch: { value: options.punch ?? 1 },
        tBloom: { value: null },
        uBloom: { value: 0 },
        uWater: { value: options.water ? 1 : 0 },
        uWaterY: { value: options.water?.level ?? 0 },
        uStreak: { value: options.water?.streak ?? 1 },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor; uniform sampler2D tDist; uniform sampler2D tSky;
        uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos;
        uniform float uHaze, uHazeColor, uExposure, uGrain, uVignette, uSeed, uDenoise; uniform vec2 uTexel; uniform vec3 uWB;
        uniform sampler2D tFog; uniform float uFog; uniform float uSat; uniform float uContrast; uniform float uPunch;
        uniform sampler2D tBloom; uniform float uBloom;
        uniform float uWater, uWaterY, uStreak;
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
          if (lc > lmax * 2.2 + 0.03) col = mean / 8.0;
          col = mix(col, sum / wsum, uDenoise);
          vec2 dh = texture2D(tDist, vUv).rg;
          if (uWater > 0.5 && dh.r > 0.0 && abs(dh.g - uWaterY) < 0.05) {
            // reflections on rippled water smear into vertical streaks; average along them, water pixels only
            vec3 ws = vec3(0.0); float ww = 0.0;
            for (int j = -16; j <= 16; j++) for (int i = -1; i <= 1; i++) {
              vec2 o = vec2(float(i), float(j) * uStreak) * uTexel;
              vec2 d2 = texture2D(tDist, vUv + o).rg;
              if (d2.r <= 0.0 || abs(d2.g - uWaterY) > 0.05) continue;
              vec3 s = texture2D(tColor, vUv + o).rgb;
              s = min(s, vec3(20.0));
              float w = exp(-float(j * j) / 90.0) * (i == 0 ? 1.0 : 0.5);
              ws += s * w; ww += w;
            }
            if (ww > 0.0) col = ws / ww;
          }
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
          if (uFog > 0.5) { vec4 fg = texture2D(tFog, vUv); col = col * fg.a + fg.rgb; }
          if (uBloom > 0.0) col = mix(col, texture2D(tBloom, vUv).rgb, uBloom);
          col *= uExposure * uWB;
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = max(vec3(0.0), mix(vec3(lum), col, uSat));
          vec2 q = vUv - 0.5;
          col *= 1.0 - uVignette * dot(q, q) * 2.2;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          if (uContrast > 0.0) { vec3 c = clamp(gl_FragColor.rgb, 0.0, 1.0); gl_FragColor.rgb = mix(c, c * c * (3.0 - 2.0 * c), uContrast); }
          if (uPunch != 1.0) { float l = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor.rgb = clamp(mix(vec3(l), gl_FragColor.rgb, uPunch), 0.0, 1.0); }
          float n = hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.xy * 1.37 - uSeed) - 1.0;
          gl_FragColor.rgb += n * uGrain;
        }`,
      toneMapped: true,
    });
    this.quad = new FullScreenQuad(this.composite);
  }

  setScene(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.camera = camera;
    this.scene = scene;
    this.pathTracer.setScene(scene, camera);
    this.composite.uniforms.tSky.value = scene.environment ?? scene.background;
    this.renderViewBuffers();
  }

  /**
   * Call after moving or turning the camera (for an animation): restarts the
   * path tracer from zero samples and redraws the haze and fog for the new view.
   */
  updateCamera(): void {
    const cam = this.camera!;
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    this.pathTracer.updateCamera();
    this.renderViewBuffers();
  }

  private renderViewBuffers(): void {
    const scene = this.scene!, camera = this.camera!;
    // distance buffer for haze, rendered once per camera view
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
    if (this.options.fog) this.renderFog(camera, this.options.fog);
  }

  private renderFog(cam: THREE.PerspectiveCamera, f: FogOptions): void {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.fogTarget?.dispose();
    this.fogTarget = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.FloatType, format: THREE.RGBAFormat });
    const toward = f.toward ?? [0, 0];
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        tDist: { value: this.distTarget.texture },
        uInvProj: { value: cam.projectionMatrixInverse.clone() },
        uCamWorld: { value: cam.matrixWorld.clone() },
        uCamPos: { value: new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld) },
        uDensity: { value: f.density }, uFalloff: { value: f.falloff }, uTop: { value: f.top }, uScale: { value: f.scale },
        uCoverage: { value: f.coverage ?? 0.5 },
        uAmbient: { value: f.ambient },
        uSunDir: { value: (f.sunDirection ?? new THREE.Vector3(0, 1, 0)).clone().normalize() },
        uSunColor: { value: f.sunColor ?? new THREE.Color(0, 0, 0) },
        uToward: { value: new THREE.Vector2(toward[0], toward[1]) },
        uSpan: { value: f.span ?? 1 },
        uOrigin: { value: new THREE.Vector2(...(f.origin ?? [0, 0])) },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDist; uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos;
        uniform float uDensity, uFalloff, uTop, uScale, uCoverage, uSpan;
        uniform vec3 uAmbient, uSunDir, uSunColor; uniform vec2 uToward, uOrigin;
        varying vec2 vUv;
        float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
        float fbm2(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vn(vec3(p, 0.37 * float(i))); p = p * 2.07 + 5.3; a *= 0.5; } return s; }
        // a fog bank with a billowing top: thick inside, soft at the surface, thinning away from where it rolls in
        float dens(vec3 p){
          if (p.y > uTop || p.y < -2.0) return 0.0;
          float g = 1.0;
          if (dot(uToward, uToward) > 0.0) g = clamp(0.5 + dot(p.xz - uOrigin, normalize(uToward)) / uSpan, 0.0, 1.0);
          // the large-scale noise only shapes the bank where it is; it never makes stray patches far from it
          float top = uTop * (g * 1.3 - 0.3 + ((fbm2(p.xz / uScale) - 0.5) * 1.1 * uCoverage + (fbm2(p.xz / (uScale * 0.22) + 9.0) - 0.5) * 0.35) * smoothstep(0.15, 0.6, g));
          if (top <= 0.0) return 0.0;
          // rounded billows on the surface: a coarse lumpy field plus finer curls
          float lump = fbm(p / (uScale * 0.09) + vec3(0.0, 3.1, 0.0));
          float puff = fbm(p / (uScale * 0.03));
          float surf = top + (lump - 0.5) * uFalloff * 2.2 + (puff - 0.5) * uFalloff * 0.8;
          float edge = smoothstep(surf + 1.0, surf - uFalloff * 0.6, p.y);
          return uDensity * edge * (0.5 + 0.9 * puff);
        }
        void main(){
          float dist = texture2D(tDist, vUv).r;
          vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
          vec3 dir = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
          float tmax = dist > 0.0 ? dist : 40000.0;
          float t0 = 0.0, t1 = tmax;
          if (uCamPos.y > uTop) {
            if (dir.y >= -1e-4) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
            t0 = (uTop - uCamPos.y) / dir.y;
          }
          if (dir.y > 1e-4) t1 = min(t1, (uTop - uCamPos.y) / dir.y);
          if (t1 <= t0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
          const int N = 128;
          float dt = (t1 - t0) / float(N);
          float T = 1.0; vec3 S = vec3(0.0);
          float mu = dot(dir, uSunDir);
          float phase = 0.35 + 0.65 * pow(max(mu, 0.0), 6.0) * 3.0 + 0.15 * mu;
          float j = 0.5;
          for (int i = 0; i < N; i++) {
            float t = t0 + (float(i) + j) * dt;
            vec3 p = uCamPos + dir * t;
            float d = dens(p);
            if (d <= 0.0) continue;
            // light reaching this point: sun dimmed by the fog above it, plus ambient
            float above = dens(p + uSunDir * 8.0) * 8.0 + dens(p + uSunDir * 25.0) * 17.0 + dens(p + uSunDir * 70.0) * 45.0;
            vec3 L = uAmbient + uSunColor * phase * exp(-above);
            float a = 1.0 - exp(-d * dt);
            S += T * a * L;
            T *= 1.0 - a;
            if (T < 0.01) break;
          }
          gl_FragColor = vec4(S, T);
        }`,
    });
    const q = new FullScreenQuad(mat);
    const r = this.renderer;
    r.setRenderTarget(this.fogTarget);
    q.render(r);
    r.setRenderTarget(null);
    q.dispose();
    mat.dispose();
    this.composite.uniforms.tFog.value = this.fogTarget.texture;
    this.composite.uniforms.uFog.value = 1;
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
    if ((this.options.bloom ?? 0) > 0) {
      u.tBloom.value = this.renderBloom(this.pathTracer.target.texture, sz);
      u.uBloom.value = this.options.bloom;
    }
    this.renderer.setRenderTarget(null);
    this.quad.render(this.renderer);
  }

  /** Downsample the frame to 1/64 size and back up with a tent filter: a wide, smooth glare kernel. */
  private renderBloom(src: THREE.Texture, size: THREE.Vector2): THREE.Texture {
    const r = this.renderer;
    const LEVELS = 6;
    if (!this.downQuad) {
      const vs = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
      // 13-tap downsample; the first level weights by 1/(1+luma) so lone fireflies do not bloom
      this.downQuad = new FullScreenQuad(new THREE.ShaderMaterial({
        uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uKaris: { value: 0 } },
        vertexShader: vs,
        fragmentShader: /* glsl */ `
          uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKaris; varying vec2 vUv;
          vec3 t(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
          vec4 w(vec3 c){ float k = uKaris > 0.5 ? 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))) : 1.0; return vec4(c * k, k); }
          void main(){
            vec4 a = w(t(vec2(-1.0,-1.0))) + w(t(vec2(1.0,-1.0))) + w(t(vec2(-1.0,1.0))) + w(t(vec2(1.0,1.0)));
            vec4 b = w(t(vec2(-2.0,-2.0))) + w(t(vec2(0.0,-2.0))) + w(t(vec2(-2.0,0.0))) + w(t(vec2(0.0,0.0)));
            vec4 c = w(t(vec2(2.0,-2.0))) + w(t(vec2(2.0,0.0))) + w(t(vec2(0.0,0.0))) + w(t(vec2(0.0,-2.0)));
            vec4 d = w(t(vec2(-2.0,2.0))) + w(t(vec2(0.0,2.0))) + w(t(vec2(-2.0,0.0))) + w(t(vec2(0.0,0.0)));
            vec4 e = w(t(vec2(2.0,2.0))) + w(t(vec2(0.0,2.0))) + w(t(vec2(2.0,0.0))) + w(t(vec2(0.0,0.0)));
            vec4 s = a * 0.125 + (b + c + d + e) * 0.03125;
            gl_FragColor = vec4(s.rgb / s.a, 1.0);
          }`,
        depthTest: false, depthWrite: false,
      }));
      this.upQuad = new FullScreenQuad(new THREE.ShaderMaterial({
        uniforms: { tLow: { value: null }, tHigh: { value: null }, uTexel: { value: new THREE.Vector2() } },
        vertexShader: vs,
        fragmentShader: /* glsl */ `
          uniform sampler2D tLow; uniform sampler2D tHigh; uniform vec2 uTexel; varying vec2 vUv;
          vec3 t(vec2 o){ return texture2D(tLow, vUv + o * uTexel).rgb; }
          void main(){
            vec3 s = t(vec2(0.0)) * 4.0 + (t(vec2(-1.0,0.0)) + t(vec2(1.0,0.0)) + t(vec2(0.0,-1.0)) + t(vec2(0.0,1.0))) * 2.0
              + t(vec2(-1.0,-1.0)) + t(vec2(1.0,-1.0)) + t(vec2(-1.0,1.0)) + t(vec2(1.0,1.0));
            // each coarser level is wider and dimmer, which approximates a lens's long glare tail
            gl_FragColor = vec4(mix(texture2D(tHigh, vUv).rgb, s / 16.0, 0.6), 1.0);
          }`,
        depthTest: false, depthWrite: false,
      }));
      let w = size.x, h = size.y;
      for (let i = 0; i < LEVELS; i++) {
        w = Math.max(1, Math.floor(w / 2)); h = Math.max(1, Math.floor(h / 2));
        const opts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
        this.bloomDown.push(new THREE.WebGLRenderTarget(w, h, opts));
        if (i < LEVELS - 1) this.bloomUp.push(new THREE.WebGLRenderTarget(w, h, opts));
      }
    }
    const dm = this.downQuad.material as THREE.ShaderMaterial;
    let prev: THREE.Texture = src, pw = size.x, ph = size.y;
    for (let i = 0; i < LEVELS; i++) {
      dm.uniforms.tSrc.value = prev;
      dm.uniforms.uTexel.value.set(1 / pw, 1 / ph);
      dm.uniforms.uKaris.value = i === 0 ? 1 : 0;
      const t = this.bloomDown[i];
      r.setRenderTarget(t);
      this.downQuad.render(r);
      prev = t.texture; pw = t.width; ph = t.height;
    }
    const um = this.upQuad!.material as THREE.ShaderMaterial;
    let low = this.bloomDown[LEVELS - 1];
    for (let i = LEVELS - 2; i >= 0; i--) {
      um.uniforms.tLow.value = low.texture;
      um.uniforms.tHigh.value = this.bloomDown[i].texture;
      um.uniforms.uTexel.value.set(1 / low.width, 1 / low.height);
      r.setRenderTarget(this.bloomUp[i]);
      this.upQuad!.render(r);
      low = this.bloomUp[i];
    }
    r.setRenderTarget(null);
    return low.texture;
  }
}
