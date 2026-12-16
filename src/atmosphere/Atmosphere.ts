/**
 * Sky, sun, image based lighting and aerial perspective, all from a few words:
 * scene.atmosphere({ time: "sunset", fog: 0.2, clouds: true }).
 */
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { sunAzimuth, sunDirection, sunElevation, sunLight, type TimeOfDay } from "./sun";
import { createAtmosphereUniforms, type AtmosphereUniforms } from "./fog";
import { CloudLayer } from "./Clouds";

export interface AtmosphereOptions {
  /** Named time ("sunrise", "noon", "golden", "sunset", ...) or an hour from 0 to 24. Default "afternoon". */
  time?: TimeOfDay;
  /** Override the sun height in degrees above the horizon. */
  sunElevation?: number;
  /** Compass direction of the sun in degrees (0 = +z, 90 = +x). */
  sunAzimuth?: number;
  /** Haze amount, 0 (crystal clear) to 1 (thick fog). Default 0.15. */
  fog?: number;
  /** Height (m) above which the haze thins out by e. Default 70. */
  fogHeight?: number;
  /** true, false or a coverage amount from 0 to 1. Default true (0.35). */
  clouds?: boolean | number;
  /** How dense the clouds look, 0 to 1. Default 0.5. */
  cloudDensity?: number;
  /** Air turbidity (1 clear mountain air, 10 smoggy). Default 2.5. */
  turbidity?: number;
  /** Scales the whole exposure. Default 1. */
  exposure?: number;
  /** Show the sun disc. Default true. */
  sunDisc?: boolean;
}

const DEFAULTS: Required<Omit<AtmosphereOptions, "sunElevation" | "sunAzimuth">> = {
  time: "afternoon",
  fog: 0.15,
  fogHeight: 70,
  clouds: true,
  cloudDensity: 0.5,
  turbidity: 2.5,
  exposure: 1,
  sunDisc: true,
};

export class Atmosphere {
  readonly options: AtmosphereOptions;
  readonly uniforms: AtmosphereUniforms = createAtmosphereUniforms();
  readonly sunDirection = new THREE.Vector3(0, 1, 0);
  readonly sun: THREE.DirectionalLight;
  readonly sky: Sky;
  elevation = 30;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private cubeTarget: THREE.WebGLCubeRenderTarget | null = null;
  private skyScene = new THREE.Scene();
  clouds: CloudLayer | null = null;
  /** Measured luminance of the sky straight up, in renderer units (set by bake). */
  skyZenith = 0;
  /** Camera exposure that suits this light, like a photographer's meter (set by bake). */
  exposure = 1;

  constructor(options: AtmosphereOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.name = "physia.sun";
    this.sky = new Sky();
    this.sky.name = "physia.sky";
    this.sky.scale.setScalar(20000);
    this.sky.frustumCulled = false;
    this.applyOptions();
    const o = { ...DEFAULTS, ...options };
    const coverage = o.clouds === true ? 0.45 : o.clouds === false ? 0 : (o.clouds as number);
    if (coverage > 0) this.clouds = new CloudLayer(this.uniforms, { coverage, density: o.cloudDensity ?? 0.5 });
  }

  /** Recomputes sun position, colours and sky parameters from the options. */
  applyOptions(): void {
    const o = { ...DEFAULTS, ...this.options };
    const time = o.time;
    this.elevation = this.options.sunElevation ?? sunElevation(time);
    const az = this.options.sunAzimuth ?? sunAzimuth(time);
    sunDirection(this.elevation, az, this.sunDirection);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDirection).multiplyScalar(450000);
    u.turbidity.value = o.turbidity;
    u.rayleigh.value = this.elevation < 12 ? 2.2 : 1.4;
    u.mieCoefficient.value = 0.003;
    u.mieDirectionalG.value = 0.88;
    u.cloudCoverage.value = 0; // Physia draws its own cloud layer
    u.showSunDisc.value = o.sunDisc ? 1 : 0;

    const light = sunLight(this.elevation, o.turbidity);
    this.sun.color.copy(light.color);
    this.sun.intensity = 3.2 * light.intensity * o.exposure;

    this.uniforms.uPxSunDir.value.copy(this.sunDirection);
    this.uniforms.uPxSunColor.value.copy(light.color).multiplyScalar(light.intensity * 1.2);
    this.uniforms.uPxFogDensity.value = Math.pow(o.fog, 1.5) * 0.012;
    this.uniforms.uPxAirDensity.value = 0.00012 + o.fog * 0.001;
    this.uniforms.uPxFogFalloff.value = 1 / o.fogHeight;
    this.uniforms.uPxFogEnabled.value = o.fog > 0 ? 1 : 0;
  }

  /** Adds sky and sun to the scene and builds the environment lighting. */
  install(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    scene.add(this.sky);
    scene.add(this.sun);
    scene.add(this.sun.target);
    if (this.clouds) scene.add(this.clouds.mesh);
    this.bake(renderer);
    scene.environment = this.envTarget!.texture;
    scene.environmentIntensity = 1;
  }

  /** Renders the sky into the image based lighting map and the haze lookup. */
  bake(renderer: THREE.WebGLRenderer): void {
    const parent = this.sky.parent;
    this.skyScene.add(this.sky);
    if (!this.cubeTarget) {
      this.cubeTarget = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    }
    const cubeCamera = new THREE.CubeCamera(1, 30000, this.cubeTarget);
    cubeCamera.update(renderer, this.skyScene);
    this.uniforms.uPxSkyCube.value = this.cubeTarget.texture;
    this.skyZenith = readLuminance(renderer, this.cubeTarget, 2);
    this.balanceLight();
    // image based lighting sees the clouds too (they read the clear sky cube for their own ambient)
    const cloudParent = this.clouds?.mesh.parent;
    if (this.clouds) {
      this.clouds.mesh.position.set(0, 0, 0);
      this.skyScene.add(this.clouds.mesh);
    }
    // the world below the horizon is dark ground, not more sky: metals and glass must reflect it
    const groundLight = this.sun.intensity * Math.max(this.sunDirection.y, 0) / Math.PI + this.skyZenith * 1.2;
    const groundMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.075, 0.08, 0.05).multiplyScalar(groundLight), side: THREE.DoubleSide });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(25000, 32).rotateX(-Math.PI / 2), groundMat);
    ground.position.y = -40;
    this.skyScene.add(ground);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget?.dispose();
    this.envTarget = pmrem.fromScene(this.skyScene, 0, 1, 30000);
    pmrem.dispose();
    this.skyScene.remove(ground);
    ground.geometry.dispose();
    groundMat.dispose();
    if (this.clouds) {
      this.skyScene.remove(this.clouds.mesh);
      cloudParent?.add(this.clouds.mesh);
    }
    this.skyScene.remove(this.sky);
    parent?.add(this.sky);
  }

  /**
   * Ties the sun's strength to the measured sky so their ratio stays physical (a sunlit
   * white surface is about six times brighter than the zenith sky), then meters exposure.
   */
  private balanceLight(): void {
    if (this.skyZenith <= 0) return;
    const o = { ...DEFAULTS, ...this.options };
    const light = sunLight(this.elevation, o.turbidity);
    const horizon = THREE.MathUtils.smoothstep(this.elevation, -1.5, 4);
    const intensity = Math.PI * this.skyZenith * 6 * horizon;
    this.sun.color.copy(light.color);
    this.sun.intensity = intensity;
    this.uniforms.uPxSunColor.value.copy(light.color).multiplyScalar(intensity * 0.375);
    // meter for a sunlit white surface, adapting only partly so sunsets stay moody
    const white = Math.max(intensity / Math.PI, this.skyZenith * 1.5, 1e-4);
    this.exposure = THREE.MathUtils.clamp(0.85 * Math.pow(0.455 / white, 0.85), 0.15, 8) * o.exposure;
  }

  /** Sky radiance scale relative to direct light, so haze matches the sky behind it. */
  get environment(): THREE.Texture | null {
    return this.envTarget?.texture ?? null;
  }

  update(time: number, camera?: THREE.Camera): void {
    this.sky.material.uniforms.time.value = time;
    this.clouds?.update(time, camera);
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.cubeTarget?.dispose();
    this.clouds?.dispose();
  }
}

function readLuminance(renderer: THREE.WebGLRenderer, target: THREE.WebGLCubeRenderTarget, face: number): number {
  const size = target.width;
  const n = 4;
  const buf = new Uint16Array(n * n * 4);
  try {
    renderer.readRenderTargetPixels(target, size / 2 - n / 2, size / 2 - n / 2, n, n, buf, face);
  } catch {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < n * n; i++) {
    const r = THREE.DataUtils.fromHalfFloat(buf[i * 4]);
    const g = THREE.DataUtils.fromHalfFloat(buf[i * 4 + 1]);
    const b = THREE.DataUtils.fromHalfFloat(buf[i * 4 + 2]);
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return sum / (n * n);
}
