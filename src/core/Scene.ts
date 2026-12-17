/**
 * Scene: the one object you talk to.
 *
 *   const scene = new Scene({ targetFPS: 60, quality: "adaptive" });
 *   scene.add(Nature.terrain(), Nature.forest(), Nature.lake());
 *   scene.atmosphere({ time: "sunset", fog: 0.2, clouds: true });
 *   scene.mount("#canvas");
 *
 * Mounting compiles every description into three.js objects at a cost the machine can
 * afford, then runs a render loop that keeps the frame rate on target.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Atmosphere, type AtmosphereOptions } from "../atmosphere/Atmosphere";
import { patchMaterialWithAtmosphere } from "../atmosphere/fog";
import { Pipeline, type LensOptions } from "../render/Pipeline";
import { subFrames, apertureRadius, type CinemaOptions } from "../render/Cinema";
import { Random } from "../math/random";
import {
  AdaptiveController,
  QUALITY_TIERS,
  resolveQuality,
  type HardwareInfo,
  type QualityOption,
  type QualitySettings,
} from "./quality";
import { isBuildable, type BuildContext, type Buildable, type Ground, type Vec3 } from "./types";

export interface CameraOptions {
  position?: Vec3;
  target?: Vec3;
  /** Vertical field of view in degrees. Default 50. */
  fov?: number;
  /** Lens focal length in mm on a full frame sensor (alternative to fov). */
  focalLength?: number;
  /** Treat the y of position and target as height above the ground below them. */
  aboveGround?: boolean;
}

export interface SceneOptions {
  /** Frame rate the adaptive runtime aims for. Default 60. */
  targetFPS?: number;
  /** "adaptive" (default) picks a tier from the hardware and adjusts at runtime; or force "low" | "medium" | "high" | "ultra". */
  quality?: QualityOption;
  /** Seed for every random choice, so a scene always looks the same. */
  seed?: string | number;
  /** Camera placement. Defaults to a view across the scene. */
  camera?: CameraOptions;
  /** Mouse and touch orbit controls. Default true. */
  controls?: boolean;
  /** Exposure multiplier. Default 1. */
  exposure?: number;
  /** Photographic finishing: vignette, grain and so on. */
  lens?: LensOptions;
  /** Half width (m) of the area that receives sharp sun shadows. Default 150. */
  shadowArea?: number;
  /** Defaults for capture(): sub-frames, shutter, aperture and focus. */
  cinema?: CinemaOptions;
  /** Keep the drawing buffer so canvas.toDataURL works (screenshots). Default false. */
  preserveDrawingBuffer?: boolean;
}

export interface SceneStats {
  fps: number;
  frameMs: number;
  tier: string;
  resolutionScale: number;
  triangles: number;
  drawCalls: number;
  buildMs: number;
}

type Addable = Buildable | THREE.Object3D;

export class Scene {
  readonly options: SceneOptions;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer | null = null;
  quality: QualitySettings = { ...QUALITY_TIERS.medium };
  readonly random: Random;
  private items: Addable[] = [];
  private atmos: Atmosphere;
  private pipeline: Pipeline | null = null;
  private controller: AdaptiveController | null = null;
  private controls: OrbitControls | null = null;
  private frameCallbacks: ((time: number, dt: number) => void)[] = [];
  private shotFn: ((time: number) => CameraOptions) | null = null;
  private running = false;
  private rafId = 0;
  private lastFrame = 0;
  private time = 0;
  private container: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private target = new THREE.Vector3();
  private buildMs = 0;
  private lastView: CameraOptions = {};
  private ground: Ground | null = null;
  /** Height of the first lake's surface, once mounted (null without water). */
  waterLevel: number | null = null;
  private fpsEma = 0;
  private resolutionScale = 1;
  private _ready: Promise<this>;
  private resolveReady!: (s: this) => void;

  constructor(options: SceneOptions = {}) {
    this.options = { targetFPS: 60, quality: "adaptive", controls: true, exposure: 1, shadowArea: 150, ...options };
    this.random = new Random(this.options.seed ?? "physia");
    const cam = this.options.camera ?? {};
    this.camera = new THREE.PerspectiveCamera(cam.fov ?? 50, 16 / 9, 0.25, 40000);
    this.view(cam);
    this.atmos = new Atmosphere();
    this._ready = new Promise((r) => (this.resolveReady = r));
  }

  /** Resolves once the scene is compiled and the first frame is drawn. */
  get ready(): Promise<this> {
    return this._ready;
  }

  /** Adds environments, shapes or plain three.js objects. */
  add(...items: Addable[]): this {
    for (const item of items) {
      if (!item) continue;
      if (this.renderer) throw new Error("physia: add() objects before mount() (live editing arrives in a later phase)");
      this.items.push(item);
    }
    return this;
  }

  /** Sets sky, sun, haze and clouds. */
  atmosphere(options: AtmosphereOptions = {}): this {
    this.atmos = new Atmosphere(options);
    return this;
  }

  /** Moves the camera. */
  view(options: CameraOptions): this {
    this.lastView = options;
    let pos = options.position ?? [0, 30, 160];
    let target = options.target ?? [0, 10, 0];
    if (options.aboveGround && this.ground) {
      pos = [pos[0], pos[1] + this.heightAt(pos[0], pos[2]), pos[2]];
      target = [target[0], target[1] + this.heightAt(target[0], target[2]), target[2]];
    }
    this.camera.position.set(...pos);
    this.target.set(...target);
    this.camera.lookAt(this.target);
    if (options.fov) this.camera.fov = options.fov;
    if (options.focalLength) this.camera.setFocalLength(options.focalLength);
    this.camera.updateProjectionMatrix();
    if (this.controls) {
      this.controls.target.copy(this.target);
      // orbit limits (no looking up from below the target) must not bend a scripted shot
      if (!this.shotFn) this.controls.update();
    }
    return this;
  }

  /**
   * Drives the camera from scene time, so a camera move is part of the scene like waves and
   * traffic: captures are repeatable and motion blur follows the real path of the lens.
   *
   *   scene.shot((t) => ({ position: [x0 + 2 * t, 1.7, z], target: [0, 20, 0], focalLength: 35 }))
   */
  shot(fn: ((time: number) => CameraOptions) | null): this {
    this.shotFn = fn;
    return this;
  }

  /** Ground height at (x, z), once mounted. Handy for placing cameras and objects. */
  heightAt(x: number, z: number): number {
    return this.ground ? this.ground.heightAt(x, z) : 0;
  }

  /** Runs a callback every frame with the scene time and delta in seconds. */
  onFrame(cb: (time: number, dt: number) => void): this {
    this.frameCallbacks.push(cb);
    return this;
  }

  /** The underlying three.js objects, for anything Physia does not cover yet. */
  get three() {
    return { scene: this.scene, camera: this.camera, renderer: this.renderer, sun: this.atmos.sun, controls: this.controls };
  }

  /** Builds everything and starts rendering into a canvas or element (CSS selector or element). */
  mount(target: string | HTMLElement, opts: { autostart?: boolean } = {}): this {
    const el = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
    if (!el) throw new Error(`physia: mount target "${String(target)}" not found`);
    let canvas: HTMLCanvasElement;
    if (el instanceof HTMLCanvasElement) {
      canvas = el;
      this.container = el.parentElement ?? el;
    } else {
      canvas = document.createElement("canvas");
      canvas.style.display = "block";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      el.appendChild(canvas);
      this.container = el;
    }

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: this.options.preserveDrawingBuffer ?? false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 0.85 * (this.options.exposure ?? 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = renderer;

    this.quality = resolveQuality(this.options.quality ?? "adaptive", hardwareInfo(renderer));
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    renderer.setPixelRatio(Math.min(dpr, this.quality.maxPixelRatio));
    const { width, height } = this.measure(canvas);
    renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.compile();
    if (this.lastView.aboveGround) this.view(this.lastView);

    this.pipeline = new Pipeline(renderer, this.scene, this.camera, this.quality, this.options.lens);
    this.pipeline.setSize(width, height, renderer.getPixelRatio());
    // only things far brighter than a sunlit white wall glow (the sun, glints, bright sky near it)
    const u = this.atmos.uniforms;
    this.pipeline.bloom.threshold = Math.max(1e-4, u.uPxEmit.value * 4);
    // after dark, lamps and windows get the soft glow a real lens gives them
    this.pipeline.bloom.strength = 0.16 + 0.22 * u.uPxNight.value;

    if (this.options.controls) {
      this.controls = new OrbitControls(this.camera, canvas);
      this.controls.target.copy(this.target);
      this.controls.enableDamping = true;
      this.controls.maxPolarAngle = Math.PI * 0.495;
      this.controls.update();
    }
    if (this.options.quality === "adaptive") {
      this.controller = new AdaptiveController(this.quality.tier, {
        targetFPS: this.options.targetFPS ?? 60,
        maxScale: 1,
        minScale: 0.5,
      });
    }
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
    this.renderFrame(0);
    this.resolveReady(this);
    if (opts.autostart !== false) this.start();
    return this;
  }

  private measure(canvas: HTMLCanvasElement) {
    const box = this.container && this.container !== canvas ? this.container : canvas;
    const width = Math.max(1, box.clientWidth || canvas.width || 1280);
    const height = Math.max(1, box.clientHeight || canvas.height || 720);
    return { width, height };
  }

  /** Turns every description into three.js objects. */
  private compile(): void {
    const t0 = performance.now();
    const renderer = this.renderer!;
    const atmos = this.atmos;
    if (this.shotFn) this.view(this.shotFn(0));
    // where the camera will be: the first 20 s of the shot, or the opening view
    let path: { x: number; z: number; ax: number; az: number }[] | null = null;
    const cameraPath = () => {
      if (path) return path;
      const views = this.shotFn ? Array.from({ length: 41 }, (_, i) => this.shotFn!(i * 0.5)) : [this.lastView];
      path = views.map((v) => {
        const p = v.position ?? [0, 0, 0], t = v.target ?? [0, 0, 0];
        const ax = t[0] - p[0], az = t[2] - p[2], l = Math.hypot(ax, az) || 1;
        return { x: p[0], z: p[2], ax: ax / l, az: az / l };
      });
      return path;
    };
    const keepClear = (x: number, z: number, pad: number) => {
      for (const c of cameraPath()) {
        const dx = x - c.x, dz = z - c.z;
        if (dx * dx + dz * dz < pad * pad) return true;
        const along = dx * c.ax + dz * c.az;
        if (along > 0 && along < 12 && Math.abs(dx * c.az - dz * c.ax) < pad * 0.6) return true;
      }
      return false;
    };
    const ctx: BuildContext = {
      quality: this.quality,
      random: this.random,
      renderer,
      scene: this.scene,
      camera: this.camera,
      viewTarget: this.target,
      sunDirection: atmos.sunDirection,
      water: [],
      atmosphereUniforms: atmos.uniforms,
      onFrame: (cb) => this.frameCallbacks.push(cb),
      keepClear,
      atmospheric: (m) => {
        patchMaterialWithAtmosphere(m, atmos.uniforms);
        return m;
      },
    };
    const buildables = this.items.filter(isBuildable).sort((a, b) => (a.order ?? 30) - (b.order ?? 30));
    for (const b of buildables) b.prepare?.(ctx);
    this.ground = ctx.ground ?? null;
    for (const b of buildables) {
      const obj = b.build(ctx);
      if (obj) this.scene.add(obj);
    }
    this.waterLevel = ctx.water.length ? ctx.water[0].level : null;
    for (const item of this.items) if (!isBuildable(item)) this.scene.add(item as THREE.Object3D);

    atmos.install(this.scene, renderer);
    renderer.toneMappingExposure = 0.85 * atmos.exposure * (this.options.exposure ?? 1) / 0.85;
    this.setupShadows();
    // haze on everything, including plain three.js objects the user added
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || o === atmos.sky || o === atmos.clouds?.mesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) patchMaterialWithAtmosphere(m, atmos.uniforms);
    });
    this.buildMs = performance.now() - t0;
  }

  private setupShadows(): void {
    const sun = this.atmos.sun;
    const q = this.quality;
    sun.castShadow = q.shadowMapSize > 0;
    sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    const extent = this.options.shadowArea ?? 150;
    const cam = sun.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 1;
    cam.far = 3000;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3;
    this.updateShadowFocus();
  }

  /** Centres the sharp shadow area between the camera and what it looks at. */
  private updateShadowFocus(): void {
    const sun = this.atmos.sun;
    const focus = new THREE.Vector3().copy(this.camera.position).lerp(this.controls?.target ?? this.target, 0.6);
    const extent = this.options.shadowArea ?? 150;
    // snap to texels so shadows do not shimmer as the camera moves
    const texel = (extent * 2) / Math.max(1, this.quality.shadowMapSize);
    focus.x = Math.round(focus.x / texel) * texel;
    focus.z = Math.round(focus.z / texel) * texel;
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(this.atmos.sunDirection, 1200);
    sun.target.updateMatrixWorld();
  }

  private resize(): void {
    if (!this.renderer || !this.container) return;
    const { width, height } = this.measure(this.renderer.domElement);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.pipeline?.setSize(width, height, this.renderer.getPixelRatio());
  }

  /** Puts the world (camera move, sky, water, traffic) at a moment in time. */
  private setTime(time: number, dt: number): void {
    this.time = time;
    if (this.shotFn) this.view(this.shotFn(time));
    else this.controls?.update();
    this.atmos.update(time, this.camera);
    for (const cb of this.frameCallbacks) cb(time, dt);
  }

  /** Renders one frame at a given time in seconds (deterministic, for capture). */
  renderFrame(time: number, dt = 1 / 60): void {
    if (!this.renderer || !this.pipeline) return;
    this.setTime(time, dt);
    this.updateShadowFocus();
    this.updateShafts();
    this.pipeline.render(time, dt);
  }

  /**
   * Renders one finished film frame at a time in seconds: many sub-frames averaged for clean
   * edges, motion blur over the shutter and depth of field from a real aperture.
   *
   *   scene.capture(2.5, { samples: 32, fStop: 4, shutter: 0.5 })
   */
  capture(time: number, options: CinemaOptions = {}): void {
    const renderer = this.renderer;
    if (!renderer || !this.pipeline) return;
    const o: CinemaOptions = { samples: 16, shutter: 0.5, fps: 24, ...this.options.cinema, ...options };
    const frames = subFrames(o);
    const dt = 1 / (o.fps ?? 24);
    this.setTime(time, dt);
    this.updateShadowFocus();
    this.updateShafts();
    const cam = this.camera;
    const basePos = cam.position.clone();
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const moving = (o.shutter ?? 0) > 0;
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const shadowAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    this.pipeline.renderAccumulated(
      renderer,
      frames.length,
      (i) => {
        const f = frames[i];
        // the sun barely moves inside a shutter interval, so the first sub-frame's shadow map is kept
        if (moving && f.dt !== 0) this.setTime(time + f.dt, dt);
        if (!this.shotFn) cam.position.copy(basePos);
        else if (!moving) this.view(this.shotFn(time));
        const focus = o.focus ?? Math.max(0.5, cam.position.distanceTo(this.target));
        const r = apertureRadius(cam.getFocalLength(), o.fStop);
        cam.updateMatrixWorld();
        right.setFromMatrixColumn(cam.matrixWorld, 0);
        up.setFromMatrixColumn(cam.matrixWorld, 1);
        const ox = f.lens[0] * r;
        const oy = f.lens[1] * r;
        cam.position.addScaledVector(right, ox).addScaledVector(up, oy);
        // shift the frustum so the focus plane stays put while the lens point moves (thin lens)
        const fpx = size.y / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
        cam.setViewOffset(size.x, size.y, f.jitter[0] - (ox * fpx) / focus, f.jitter[1] + (oy * fpx) / focus, size.x, size.y);
        cam.updateMatrixWorld();
        if (i === 1) renderer.shadowMap.needsUpdate = false;
      },
      time,
    );
    cam.clearViewOffset();
    if (this.shotFn) this.view(this.shotFn(time));
    else cam.position.copy(basePos);
    this.setTime(time, dt);
    renderer.shadowMap.autoUpdate = shadowAuto;
  }

  /** Places the sun-shaft source where the sun sits on screen and fades it out of view. */
  private updateShafts(): void {
    if (!this.pipeline) return;
    const pass = this.pipeline.shafts;
    const strength = this.options.lens?.shafts ?? 0.35;
    const u = this.atmos.uniforms;
    const dir = this.atmos.sunDirection;
    const p = this.camera.position.clone().addScaledVector(dir, 5000).project(this.camera);
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()).dot(dir) > 0;
    const edge = Math.max(Math.abs(p.x), Math.abs(p.y));
    const day = THREE.MathUtils.smoothstep(dir.y, -0.02, 0.06) * (1 - u.uPxNight.value);
    const vis = ahead ? day * THREE.MathUtils.clamp(1.6 - edge, 0, 1) : 0;
    pass.enabled = strength > 0 && vis > 0.001;
    pass.uniforms.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    pass.uniforms.uVisible.value = vis;
    pass.uniforms.uStrength.value = strength;
    pass.uniforms.uThreshold.value = Math.max(1e-4, u.uPxEmit.value * 1.5);
  }

  start(): this {
    if (this.running || typeof requestAnimationFrame === "undefined") return this;
    this.running = true;
    this.lastFrame = performance.now();
    const loop = () => {
      if (!this.running) return;
      const now = performance.now();
      const dt = (now - this.lastFrame) / 1000;
      this.lastFrame = now;
      this.renderFrame(this.time + dt, dt);
      this.adapt(dt * 1000);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
    return this;
  }

  stop(): this {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    return this;
  }

  private adapt(frameMs: number): void {
    this.fpsEma = this.fpsEma === 0 ? 1000 / frameMs : this.fpsEma * 0.95 + (1000 / frameMs) * 0.05;
    if (!this.controller || !this.renderer || !this.pipeline) return;
    const d = this.controller.update(frameMs);
    if (!d) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    this.resolutionScale = d.scale;
    this.renderer.setPixelRatio(Math.min(dpr, this.quality.maxPixelRatio) * d.scale);
    if (d.tier) {
      const t = QUALITY_TIERS[d.tier];
      this.quality.bloom = t.bloom;
      this.pipeline.applyQuality(this.quality);
      const sun = this.atmos.sun;
      if (sun.shadow.mapSize.x !== t.shadowMapSize) {
        sun.shadow.mapSize.set(t.shadowMapSize, t.shadowMapSize);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    }
    this.resize();
  }

  get stats(): SceneStats {
    const info = this.renderer?.info;
    return {
      fps: Math.round(this.fpsEma),
      frameMs: this.controller?.frameMs ?? 0,
      tier: this.controller?.tier ?? this.quality.tier,
      resolutionScale: this.resolutionScale,
      triangles: info?.render.triangles ?? 0,
      drawCalls: info?.render.calls ?? 0,
      buildMs: Math.round(this.buildMs),
    };
  }

  dispose(): void {
    this.stop();
    this.resizeObserver?.disconnect();
    this.controls?.dispose();
    this.pipeline?.dispose();
    this.atmos.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((x) => x.dispose());
      }
    });
    this.renderer?.dispose();
    this.renderer = null;
  }
}

function hardwareInfo(renderer: THREE.WebGLRenderer): HardwareInfo {
  const gl = renderer.getContext();
  let gpu: string | undefined;
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  return {
    gpu,
    cores: nav?.hardwareConcurrency,
    memoryGB: nav?.deviceMemory,
    maxTextureSize: renderer.capabilities.maxTextureSize,
    mobile: nav ? /Mobi|Android|iPhone|iPad/.test(nav.userAgent) : false,
  };
}
