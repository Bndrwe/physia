/**
 * Urban.land: the ground a city stands on. Heights come from a function you write (or
 * stay flat), the sea fills everything below sea level with reflective water, and the
 * street grid, pavements, parks and street lights are drawn wherever a city registered
 * itself. Natural ground gets grass, scrub, rock and beaches from slope and height.
 */
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import type { BuildContext, Buildable, Ground } from "../core/types";
import { GLSL_BUMP, GLSL_NOISE } from "../math/glsl";
import { WaterShader } from "../nature/Lake";

export interface StreetGrid {
  /** Distance between street centre lines in metres. Default 110. */
  spacing?: number;
  /** Street width in metres. Default 16. */
  width?: number;
  /** Grid rotation in degrees. Default 0. */
  angle?: number;
}

export interface LandOptions {
  /** Width of the detailed square in metres. Default 4000. */
  size?: number;
  /** Ground height in metres at (x, z). Values below sea level become sea bed. Default flat at 3 m. */
  height?: (x: number, z: number) => number;
  /** Sea level in metres, or false for no water. Default 0. */
  sea?: number | false;
  /** Street grid used by every city on this land. */
  streets?: StreetGrid;
  /** Lights and rooftops spreading to the horizon beyond the cities, 0 to 1. Default 0. */
  sprawl?: number;
  /** 0 green .. 1 golden dry grass. Default 0.5. */
  dryness?: number;
  /** Sea surface: 0 glassy .. 1 choppy. Default 0.3. */
  wind?: number;
  /** Mirror reflections on the water. Default true. */
  reflections?: boolean;
  /**
   * A finely meshed square where the camera stands, so the ground holds up at eye level:
   * centre [x, z], size in metres (default 300) and cell size in metres (default 1).
   */
  detail?: { center: [number, number]; size?: number; cell?: number };
}

type UrbanFn = (x: number, z: number) => number;

const LAND_VERTEX_PARS = /* glsl */ `
varying vec3 vLW;
varying vec3 vLN;
`;
const LAND_VERTEX_MAIN = /* glsl */ `
  vLW = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vLN = normalize(mat3(modelMatrix) * objectNormal);
`;

const LAND_FRAGMENT_PARS = /* glsl */ `
varying vec3 vLW;
varying vec3 vLN;
uniform sampler2D uLUrban;
uniform float uLSize, uLSea, uLSpacing, uLStreet, uLAngle, uLSprawl, uLDry;
#ifndef PX_NIGHT_U
#define PX_NIGHT_U
uniform float uPxNight;
uniform float uPxEmit;
#endif
${GLSL_NOISE}
${GLSL_BUMP}
float lH; float lRough; vec3 lEmit;

float px_urban(vec2 p) {
  vec2 uv = p / uLSize + 0.5;
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float m = texture2D(uLUrban, clamp(uv, 0.0, 1.0)).r * inside;
  float far = uLSprawl * smoothstep(0.1, 0.5, px_noise(vec3(p * 0.0006, 3.0)) * 0.5 + 0.5);
  return max(m, far * (1.0 - inside * 0.0));
}

vec3 landAlbedo() {
  vec3 p = vLW;
  vec3 n = normalize(vLN);
  float slope = 1.0 - n.y;
  float above = p.y - uLSea;
  lH = 0.0;
  lRough = 0.9;
  lEmit = vec3(0.0);
  // natural ground
  float v = px_fbm(p * 0.02, 4) * 0.5 + 0.5;
  float fine = px_noise(p * 0.4);
  vec3 green = vec3(0.045, 0.06, 0.025);
  vec3 golden = vec3(0.21, 0.15, 0.07);
  vec3 grass = mix(green, golden, clamp(uLDry + (v - 0.5) * 0.8, 0.0, 1.0));
  float scrub = smoothstep(0.55, 0.7, px_fbm(p * 0.012 + 7.0, 4) * 0.5 + 0.5 + slope * 0.4);
  vec3 col = mix(grass, vec3(0.025, 0.035, 0.018), scrub);
  col = mix(col, vec3(0.13, 0.115, 0.1) * (0.8 + v * 0.4), smoothstep(0.35, 0.55, slope + fine * 0.05));
  float beach = 1.0 - smoothstep(1.0, 4.0, above + fine * 0.6);
  col = mix(col, vec3(0.32, 0.28, 0.21), beach * (1.0 - smoothstep(0.3, 0.5, slope)));
  // coastal scrub: dark clumps of bushes, thicker in hollows and on shaded slopes
  float bush = smoothstep(0.58, 0.82, px_noise(p * 0.09) * 0.5 + 0.5 + px_noise(p * 0.33) * 0.18 + scrub * 0.15 - n.x * 0.1) * (1.0 - beach) * (1.0 - smoothstep(0.45, 0.6, slope));
  col = mix(col, vec3(0.028, 0.036, 0.02) * (0.75 + fine * 0.5), bush * 0.9);
  col *= 0.85 + fine * 0.1;
  lH = fine * 0.05 + scrub * px_noise(p * 0.8) * 0.3 + bush * (px_noise(p * 0.7) * 0.5 + 0.5) * 0.6;
  if (above < 0.0) col *= 0.4;

  // city ground: lots, pavements, roads and street lights on a rotated grid
  float urban = px_urban(p.xz);
  if (urban > 0.01) {
    float a = radians(uLAngle);
    vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
    vec2 g = q / uLSpacing;
    vec2 f = abs(fract(g) - 0.5) * uLSpacing; // distance from block centre in metres
    float halfS = uLSpacing * 0.5;
    vec2 toStreet = halfS - f;                // distance to the nearest street centre line
    float d = min(toStreet.x, toStreet.y);
    float fw = fwidth(d) + 0.01;
    float road = 1.0 - smoothstep(uLStreet * 0.5 - fw, uLStreet * 0.5 + fw, d);
    float walk = 1.0 - smoothstep(uLStreet * 0.5 + 3.5 - fw, uLStreet * 0.5 + 3.5 + fw, d);
    vec2 bid = floor(g);
    float park = step(0.9, px_hash12(bid * 1.7 + 3.0));
    vec3 lot = mix(vec3(0.09, 0.088, 0.085), vec3(0.04, 0.06, 0.025), park) * (0.8 + px_noise(vec3(q * 0.08, 1.0)) * 0.3);
    vec3 asphalt = vec3(0.03, 0.03, 0.032) * (0.9 + fine * 0.2);
    float lane = step(abs(d - 0.0), 0.15) * step(0.5, fract(max(q.x, q.y) / 6.0));
    asphalt += lane * 0.12 * (1.0 - smoothstep(0.0, 1.0, fw * 4.0));
    vec3 c = mix(lot, vec3(0.16, 0.155, 0.15), walk);
    c = mix(c, asphalt, road);
    col = mix(col, c, urban);
    lRough = mix(lRough, mix(0.85, 0.6, road), urban);

    // street lights along every road and traffic on it
    float along = (toStreet.x < toStreet.y) ? q.y : q.x;
    float lamp = exp(-pow(fract(along / 32.0) - 0.5, 2.0) * 120.0);
    float edge = exp(-pow(d - uLStreet * 0.5, 2.0) * 0.25);
    float pool = lamp * edge;
    float far = clamp(fw * 0.5, 0.0, 1.0);
    pool = mix(pool, 0.12, far);
    vec3 sodium = vec3(1.0, 0.58, 0.25);
    float carCell = floor(along / 9.0);
    float car = step(0.86, px_hash12(vec2(carCell, floor(d * 0.3)) + bid)) * road * (1.0 - far * 0.7);
    vec3 carCol = (fract(carCell * 0.37) > 0.5) ? vec3(1.0, 0.9, 0.75) : vec3(1.0, 0.05, 0.02);
    lEmit = (sodium * pool * 0.9 * (road + walk * 0.6) + carCol * car * 0.8 + sodium * far * (0.1 + 0.5 * step(0.93, px_hash12(floor(q / 14.0))))) * urban * uPxNight * uPxEmit;
  }
  return col;
}
`;

export class Land implements Buildable, Ground {
  readonly order = 0;
  readonly options: Required<Omit<LandOptions, "height" | "streets" | "sea" | "detail">> & {
    sea: number | false;
    streets: Required<StreetGrid>;
    detail?: LandOptions["detail"];
  };
  private fn: (x: number, z: number) => number;
  private urban: UrbanFn[] = [];
  private grid: Float32Array | null = null;
  private n = 0;
  /** The sea surface, once built. */
  water: THREE.Mesh | null = null;

  constructor(opts: LandOptions = {}) {
    this.options = {
      size: opts.size ?? 4000,
      sea: opts.sea === undefined ? 0 : opts.sea,
      streets: { spacing: 110, width: 16, angle: 0, ...(opts.streets ?? {}) },
      sprawl: opts.sprawl ?? 0,
      dryness: opts.dryness ?? 0.5,
      wind: opts.wind ?? 0.3,
      reflections: opts.reflections ?? true,
      detail: opts.detail,
    };
    this.fn = opts.height ?? (() => 3);
  }

  get halfSize(): number {
    return this.options.size / 2;
  }

  /** Sea level, or -Infinity without a sea. */
  get seaLevel(): number {
    return this.options.sea === false ? -Infinity : this.options.sea;
  }

  heightAt(x: number, z: number): number {
    if (this.inDetail(x, z)) return this.fn(x, z);
    const g = this.grid;
    const h = this.halfSize;
    if (!g || Math.abs(x) > h || Math.abs(z) > h) return this.fn(x, z);
    const n = this.n;
    const fx = ((x + h) / this.options.size) * (n - 1);
    const fz = ((z + h) / this.options.size) * (n - 1);
    const i = Math.min(n - 2, Math.floor(fx)), j = Math.min(n - 2, Math.floor(fz));
    const tx = fx - i, tz = fz - j;
    const a = g[i + j * n], b = g[i + 1 + j * n], c = g[i + (j + 1) * n], d = g[i + 1 + (j + 1) * n];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }

  private inDetail(x: number, z: number): boolean {
    const d = this.options.detail;
    if (!d) return false;
    const h = (d.size ?? 300) / 2;
    return Math.abs(x - d.center[0]) < h && Math.abs(z - d.center[1]) < h;
  }

  normalAt(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
    const e = this.inDetail(x, z) ? 0.5 : 2;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return target.set(-dx, 2 * e, -dz).normalize();
  }

  /** Cities call this so the ground under them gets streets and lights. */
  addUrban(fn: UrbanFn): void {
    this.urban.push(fn);
  }

  /** Street centre spacing, width and angle (radians) for cities that build on this land. */
  get streets() {
    const s = this.options.streets;
    return { spacing: s.spacing, width: s.width, angle: THREE.MathUtils.degToRad(s.angle) };
  }

  prepare(ctx: BuildContext): void {
    ctx.ground = this;
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const group = new THREE.Group();
    group.name = "physia.land";
    const res = ctx.quality.terrainResolution;
    const n = res + 1;
    this.n = n;
    const grid = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      grid[i + j * n] = this.fn((i / res - 0.5) * o.size, (j / res - 0.5) * o.size);
    }
    this.grid = grid;

    const um = 512;
    const urbanData = new Uint8Array(um * um);
    if (this.urban.length) {
      for (let j = 0; j < um; j++) for (let i = 0; i < um; i++) {
        const x = ((i + 0.5) / um - 0.5) * o.size, z = ((j + 0.5) / um - 0.5) * o.size;
        let m = 0;
        for (const f of this.urban) m = Math.max(m, f(x, z));
        if (this.heightAt(x, z) < this.seaLevel + 0.5) m = 0;
        urbanData[i + j * um] = Math.round(Math.min(1, m) * 255);
      }
    }
    const urbanTex = new THREE.DataTexture(urbanData, um, um, THREE.RedFormat, THREE.UnsignedByteType);
    urbanTex.magFilter = THREE.LinearFilter;
    urbanTex.minFilter = THREE.LinearFilter;
    urbanTex.needsUpdate = true;

    const mat = this.material(ctx, urbanTex);
    const inner = new THREE.Mesh(this.gridGeometry(res, o.size, 0), mat);
    inner.receiveShadow = true;
    inner.name = "physia.land.detail";
    group.add(inner);
    if (o.detail) {
      // the fine patch sits on top; the coarse mesh under it drops away so it cannot poke through
      const d = o.detail;
      const size = d.size ?? 300;
      const r = Math.max(8, Math.round(size / (d.cell ?? 1)));
      const geo = this.gridGeometry(r, size, 0, d.center);
      const patch = new THREE.Mesh(geo, mat);
      patch.receiveShadow = true;
      patch.name = "physia.land.near";
      group.add(patch);
      const p = inner.geometry.getAttribute("position") as THREE.BufferAttribute;
      const h = size / 2 - o.size / res;
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getX(i) - d.center[0]) < h && Math.abs(p.getZ(i) - d.center[1]) < h) p.setY(i, p.getY(i) - 6);
      }
      p.needsUpdate = true;
    }
    const far = new THREE.Mesh(this.gridGeometry(128, o.size * 30, o.size), mat);
    far.name = "physia.land.far";
    group.add(far);
    if (o.sea !== false) group.add(this.buildSea(ctx));
    return group;
  }

  private material(ctx: BuildContext, urbanTex: THREE.Texture): THREE.MeshStandardMaterial {
    const o = this.options;
    const uniforms = {
      uLUrban: { value: urbanTex },
      uLSize: { value: o.size },
      uLSea: { value: o.sea === false ? -1e4 : o.sea },
      uLSpacing: { value: o.streets.spacing },
      uLStreet: { value: o.streets.width },
      uLAngle: { value: o.streets.angle },
      uLSprawl: { value: o.sprawl },
      uLDry: { value: o.dryness },
      uPxNight: ctx.atmosphereUniforms.uPxNight,
      uPxEmit: ctx.atmosphereUniforms.uPxEmit,
    };
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, name: "physia.land" });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${LAND_VERTEX_PARS}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${LAND_VERTEX_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${LAND_FRAGMENT_PARS}`)
        .replace("#include <color_fragment>", `#include <color_fragment>\n diffuseColor.rgb = landAlbedo();`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n roughnessFactor = lRough;`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n normal = px_perturbNormal(-vViewPosition, normal, lH, 1.0, faceDirection);`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n totalEmissiveRadiance += lEmit;`);
    };
    m.customProgramCacheKey = () => "physia-land";
    return ctx.atmospheric(m);
  }

  /** Square grid of `res` cells over `extent`, with a hole of `hole` metres in the middle. */
  private gridGeometry(res: number, extent: number, hole: number, center: [number, number] = [0, 0]): THREE.BufferGeometry {
    const n = res + 1;
    const pos = new Float32Array(n * n * 3);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let x = (i / res - 0.5) * extent + center[0], z = (j / res - 0.5) * extent + center[1];
      if (hole > 0) {
        // pack the inner ring of the far grid onto the detailed square's edge so they meet
        const h = hole / 2;
        if (Math.abs(x) < h && Math.abs(z) < h) {
          const s = h / Math.max(Math.abs(x), Math.abs(z), 1e-6);
          x *= s;
          z *= s;
        }
      }
      const k = (i + j * n) * 3;
      pos[k] = x;
      pos[k + 1] = this.heightAt(x, z) - (hole > 0 ? 0.3 : 0);
      pos[k + 2] = z;
    }
    const idx: number[] = [];
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      if (hole > 0) {
        const cx = ((i + 0.5) / res - 0.5) * extent, cz = ((j + 0.5) / res - 0.5) * extent;
        if (Math.abs(cx) < hole / 2 - extent / res && Math.abs(cz) < hole / 2 - extent / res) continue;
      }
      const a = i + j * n, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    const nrm = new Float32Array(n * n * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < n * n; i++) {
      this.normalAt(pos[i * 3], pos[i * 3 + 2], v);
      nrm.set([v.x, v.y, v.z], i * 3);
    }
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.computeBoundingSphere();
    return g;
  }

  private buildSea(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const level = o.sea as number;
    const geo = new THREE.PlaneGeometry(o.size * 30, o.size * 30);
    let mesh: THREE.Mesh;
    let uniforms: Record<string, THREE.IUniform>;
    if (o.reflections) {
      const size = new THREE.Vector2();
      ctx.renderer.getDrawingBufferSize(size);
      const scale = ctx.quality.reflectionScale;
      const r = new Reflector(geo, {
        textureWidth: Math.max(256, Math.round(size.x * scale)),
        textureHeight: Math.max(256, Math.round(size.y * scale)),
        clipBias: 0.02,
        shader: WaterShader,
        multisample: 0,
      });
      mesh = r;
      uniforms = (r.material as THREE.ShaderMaterial).uniforms;
    } else {
      const m = new THREE.ShaderMaterial({ ...WaterShader, uniforms: THREE.UniformsUtils.clone(WaterShader.uniforms) });
      mesh = new THREE.Mesh(geo, m);
      uniforms = m.uniforms;
    }
    const material = mesh.material as THREE.ShaderMaterial;
    material.transparent = true;
    Object.assign(material.uniforms, ctx.atmosphereUniforms);
    uniforms.uClarity.value = 0.25;
    uniforms.uWind.value = o.wind;
    uniforms.uReflect.value = o.reflections ? 1 : 0;
    uniforms.uLevel.value = level;
    uniforms.uDeep.value = new THREE.Color(0.006, 0.016, 0.02);
    uniforms.uShallow.value = new THREE.Color(0.025, 0.04, 0.035);
    const g = this.grid!;
    const half = new Uint16Array(g.length);
    for (let i = 0; i < g.length; i++) half[i] = THREE.DataUtils.toHalfFloat(g[i]);
    const tex = new THREE.DataTexture(half, this.n, this.n, THREE.RedFormat, THREE.HalfFloatType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    uniforms.uHeight.value = tex;
    uniforms.uTerrainSize.value = o.size;
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = level;
    mesh.renderOrder = 2;
    mesh.name = "physia.sea";
    ctx.onFrame((t) => (uniforms.uTime.value = t));
    this.water = mesh;
    return mesh;
  }
}
