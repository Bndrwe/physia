/**
 * Nature.lake: a still body of water with real planar reflections, Fresnel, sun glitter,
 * depth based colour and soft shorelines. The terrain carves the basin for it.
 */
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import type { BuildContext, Buildable, WaterFeature } from "../core/types";
import { GLSL_NOISE } from "../math/glsl";
import { FOG_PARS } from "../atmosphere/fog";
import type { Terrain } from "./Terrain";

export interface LakeOptions {
  /** Centre of the lake [x, z] in metres. Default [0, 0]. */
  center?: [number, number];
  /** Radius in metres. Default 22% of the terrain size. */
  radius?: number;
  /** Depth at the centre in metres. Default 8. */
  depth?: number;
  /** Mirror reflections. Default true. */
  reflections?: boolean;
  /** 0 murky .. 1 crystal clear. Default 0.6. */
  clarity?: number;
  /** Wind on the surface 0 (glass) .. 1 (choppy). Default 0.25. */
  wind?: number;
  /** Water tint (sRGB). Default a deep green blue. */
  color?: THREE.ColorRepresentation;
}

export const WaterShader = {
  name: "PhysiaWater",
  uniforms: {
    color: { value: new THREE.Color() },
    tDiffuse: { value: null as THREE.Texture | null },
    textureMatrix: { value: new THREE.Matrix4() },
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color(0.004, 0.02, 0.022) },
    uShallow: { value: new THREE.Color(0.03, 0.06, 0.05) },
    uClarity: { value: 0.6 },
    uWind: { value: 0.25 },
    uLevel: { value: 0 },
    uHeight: { value: null as THREE.Texture | null },
    uTerrainSize: { value: 500 },
    uReflect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUvR;
    varying vec3 vWPos;
    void main() {
      vUvR = textureMatrix * vec4(position, 1.0);
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWPos = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D uHeight;
    uniform float uTime, uClarity, uWind, uLevel, uTerrainSize, uReflect;
    uniform vec3 uDeep, uShallow;
    varying vec4 vUvR;
    varying vec3 vWPos;
    ${GLSL_NOISE}
    ${FOG_PARS}
    float waves(vec2 p) {
      float t = uTime;
      float h = 0.0;
      h += px_noise(vec3(p * 0.08 + vec2(t * 0.02, t * 0.013), t * 0.05)) * 0.6;
      h += px_noise(vec3(p * 0.35 + vec2(-t * 0.05, t * 0.04), t * 0.11)) * 0.25;
      h += px_noise(vec3(p * 1.6 + vec2(t * 0.11, -t * 0.08), t * 0.3)) * 0.08;
      h += px_noise(vec3(p * 5.0 + vec2(-t * 0.2, t * 0.17), t * 0.6)) * 0.025;
      return h;
    }
    void main() {
      vec2 p = vWPos.xz;
      float dist = length(vWPos - cameraPosition);
      float e = 0.05 + dist * 0.002;
      float amp = 0.08 + uWind * 0.6;
      float hx = (waves(p + vec2(e, 0.0)) - waves(p - vec2(e, 0.0))) / (2.0 * e);
      float hz = (waves(p + vec2(0.0, e)) - waves(p - vec2(0.0, e))) / (2.0 * e);
      vec3 n = normalize(vec3(-hx * amp, 1.0, -hz * amp));
      vec3 v = normalize(cameraPosition - vWPos);

      // reflection, distorted by the waves
      // waves stretch reflections vertically, the way lights streak across a river at night
      vec2 ruv = vUvR.xy / vUvR.w + vec2(n.x * 0.04, n.z * 0.12) * (0.3 + uWind);
      vec3 refl = texture2D(tDiffuse, ruv).rgb;

      float cosT = max(dot(n, v), 0.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
      fresnel = mix(0.02, fresnel, uReflect);

      // body colour and transparency from the real depth below this point
      vec2 huv = p / uTerrainSize + 0.5;
      float ground = texture2D(uHeight, huv).r;
      float depth = max(uLevel - ground, 0.0);
      float viewDepth = depth / max(cosT, 0.15);
      float absorb = 1.0 - exp(-viewDepth * mix(1.2, 0.18, uClarity));
      vec3 sunLit = uPxSunColor * max(uPxSunDir.y, 0.05);
      vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 6.0, depth)) * mix(0.6 + sunLit * 0.6, vec3(uPxEmit * 1.5), uPxNight);

      // sun glitter
      vec3 hdir = normalize(uPxSunDir + v);
      float spec = pow(max(dot(n, hdir), 0.0), mix(1400.0, 250.0, uWind)) * mix(60.0, 15.0, uWind);
      vec3 sunSpec = uPxSunColor * spec * step(0.0, uPxSunDir.y);

      float a = 1.0 - (1.0 - absorb) * (1.0 - fresnel);
      vec3 col = (body * absorb * (1.0 - fresnel) + refl * fresnel + sunSpec) / max(a, 1e-3);
      // soft shoreline
      a *= smoothstep(0.0, 0.25, depth);
      col = px_applyAtmosphere(col, vWPos);
      gl_FragColor = vec4(col, a);
    }
  `,
};

export class Lake implements Buildable {
  readonly order = 10;
  readonly options: Required<Omit<LakeOptions, "radius" | "color">> & { radius?: number; color?: THREE.ColorRepresentation };
  readonly feature: WaterFeature;
  /** The water surface object once built. */
  object: Reflector | THREE.Mesh | null = null;

  constructor(opts: LakeOptions = {}) {
    this.options = {
      center: opts.center ?? [0, 0],
      radius: opts.radius,
      depth: opts.depth ?? 8,
      reflections: opts.reflections ?? true,
      clarity: opts.clarity ?? 0.6,
      wind: opts.wind ?? 0.25,
      color: opts.color,
    };
    this.feature = { center: this.options.center, radius: opts.radius ?? 110, level: 0, depth: this.options.depth };
  }

  prepare(ctx: BuildContext): void {
    if (this.options.radius === undefined && ctx.ground) this.feature.radius = ctx.ground.halfSize * 0.44;
    ctx.water.push(this.feature);
  }

  build(ctx: BuildContext): THREE.Object3D {
    const terrain = ctx.ground as Terrain | undefined;
    const r = this.feature.radius * 1.8;
    const geo = new THREE.CircleGeometry(r, 96);
    const size = new THREE.Vector2();
    ctx.renderer.getDrawingBufferSize(size);
    const scale = ctx.quality.reflectionScale;
    let mesh: Reflector | THREE.Mesh;
    let uniforms: Record<string, THREE.IUniform>;
    if (this.options.reflections) {
      const reflector = new Reflector(geo, {
        textureWidth: Math.max(256, Math.round(size.x * scale)),
        textureHeight: Math.max(256, Math.round(size.y * scale)),
        clipBias: 0.02,
        shader: WaterShader,
        multisample: 0,
      });
      mesh = reflector;
      uniforms = (reflector.material as THREE.ShaderMaterial).uniforms;
    } else {
      const m = new THREE.ShaderMaterial({ ...WaterShader, uniforms: THREE.UniformsUtils.clone(WaterShader.uniforms) });
      mesh = new THREE.Mesh(geo, m);
      uniforms = m.uniforms;
    }
    const material = mesh.material as THREE.ShaderMaterial;
    material.transparent = true;
    material.depthWrite = true;
    material.extensions = { ...(material.extensions ?? {}) } as THREE.ShaderMaterial["extensions"];
    Object.assign(material.uniforms, ctx.atmosphereUniforms);
    uniforms.uClarity.value = this.options.clarity;
    uniforms.uWind.value = this.options.wind;
    uniforms.uReflect.value = this.options.reflections ? 1 : 0;
    uniforms.uLevel.value = this.feature.level;
    if (this.options.color !== undefined) {
      const c = new THREE.Color(this.options.color);
      uniforms.uDeep.value.copy(c).multiplyScalar(0.12);
      uniforms.uShallow.value.copy(c).multiplyScalar(0.35);
    }
    if (terrain && terrain.hf) {
      const hf = terrain.hf;
      const half = new Uint16Array(hf.heights.length);
      for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(hf.heights[i]);
      const tex = new THREE.DataTexture(half, hf.n, hf.n, THREE.RedFormat, THREE.HalfFloatType);
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      uniforms.uHeight.value = tex;
      uniforms.uTerrainSize.value = hf.size;
    }
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(this.feature.center[0], this.feature.level, this.feature.center[1]);
    mesh.name = "physia.lake";
    mesh.renderOrder = 2;
    ctx.onFrame((t) => {
      uniforms.uTime.value = t;
    });
    this.object = mesh;
    return mesh;
  }

  /** Absolute height of the water surface (after the scene is built). */
  get level(): number {
    return this.feature.level;
  }
}
