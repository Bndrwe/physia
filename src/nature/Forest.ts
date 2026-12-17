/**
 * Nature.forest: thousands of procedural trees placed where trees actually grow
 * (gentle slopes, above the shoreline, below the tree line, in natural clusters).
 * Near trees get full branch geometry, far trees a lighter version of the same
 * definition, and the split follows the camera every frame.
 */
import * as THREE from "three";
import type { BuildContext, Buildable } from "../core/types";
import { Random } from "../math/random";
import { createNoise, fbm2, smoothstep } from "../math/noise";
import { buildConifer, FAR_DETAIL, NEAR_DETAIL, SPECIES, type ConiferShape, type TreeGeometry } from "./conifer";
import { needleTexture } from "./foliageTexture";
import { GLSL_NOISE } from "../math/glsl";
import type { Terrain } from "./Terrain";

export interface ForestOptions {
  /** "pine", "spruce" or "fir". Default "pine". */
  species?: keyof typeof SPECIES | string;
  /** 0 a few scattered trees .. 1 dense forest. Default 0.6. */
  density?: number;
  /** Average tree height in metres (overrides the species default). */
  height?: number;
  /** Limit planting to a circle: [x, z, radius]. Default the whole terrain. */
  area?: [number, number, number];
  /** Highest altitude trees grow at. Default just below the snow line. */
  treeLine?: number;
  /** Steepest slope trees grow on (0 flat .. 1 vertical). Default 0.4. */
  maxSlope?: number;
  /** Foliage colour (sRGB). */
  color?: THREE.ColorRepresentation;
  seed?: string | number;
}

interface TreeInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  variant: number;
  tint: THREE.Color;
}

const VARIANTS = 4;

export class Forest implements Buildable {
  readonly order = 20;
  readonly options: ForestOptions;
  trees: TreeInstance[] = [];

  constructor(opts: ForestOptions = {}) {
    this.options = opts;
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const terrain = ctx.ground as Terrain | undefined;
    const shape: ConiferShape = { ...(SPECIES[o.species ?? "pine"] ?? SPECIES.pine) };
    if (o.height) shape.height = o.height;
    const group = new THREE.Group();
    group.name = "physia.forest";

    this.trees = this.place(ctx, shape, terrain);

    const leafTex = needleTexture(`${o.seed ?? "forest"}:needles`);
    const foliageMat = makeFoliageMaterial(leafTex, o.color ?? "#2c4a22", ctx);
    const barkMat = makeBarkMaterial(ctx);

    const near: TreeGeometry[] = [];
    const far: TreeGeometry[] = [];
    for (let v = 0; v < VARIANTS; v++) {
      near.push(buildConifer(shape, NEAR_DETAIL, `${o.seed ?? "forest"}:${v}`));
      far.push(buildConifer(shape, FAR_DETAIL, `${o.seed ?? "forest"}:${v}`));
    }

    // one instanced mesh per variant and level of detail
    type Slot = { foliage: THREE.InstancedMesh; trunk: THREE.InstancedMesh };
    const slots: Slot[][] = [[], []];
    const counts = new Array(VARIANTS).fill(0);
    for (const t of this.trees) counts[t.variant]++;
    for (let lod = 0; lod < 2; lod++) {
      for (let v = 0; v < VARIANTS; v++) {
        const g = lod === 0 ? near[v] : far[v];
        const foliage = new THREE.InstancedMesh(g.foliage, foliageMat, Math.max(1, counts[v]));
        const trunk = new THREE.InstancedMesh(g.trunk, barkMat, Math.max(1, counts[v]));
        for (const m of [foliage, trunk]) {
          m.castShadow = true;
          m.receiveShadow = true;
          m.frustumCulled = false;
          m.count = 0;
          group.add(m);
        }
        foliage.name = `physia.forest.foliage.${lod}.${v}`;
        trunk.name = `physia.forest.trunk.${lod}.${v}`;
        slots[lod].push({ foliage, trunk });
      }
    }

    const matrix = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const matrices = this.trees.map((t) => {
      q.setFromAxisAngle(yAxis, t.rot);
      s.setScalar(t.scale);
      p.set(t.x, t.y, t.z);
      return new THREE.Matrix4().compose(p.clone(), q.clone(), s.clone());
    });
    const lodDistance = ctx.quality.vegetationLodDistance;
    const last = new THREE.Vector3(Infinity, 0, 0);
    const assign = (camera: THREE.Camera) => {
      const cam = camera.position;
      if (cam.distanceToSquared(last) < 4) return;
      last.copy(cam);
      for (let lod = 0; lod < 2; lod++) for (const slot of slots[lod]) {
        slot.foliage.count = 0;
        slot.trunk.count = 0;
      }
      for (let i = 0; i < this.trees.length; i++) {
        const t = this.trees[i];
        const dx = t.x - cam.x, dz = t.z - cam.z, dy = t.y - cam.y;
        const lod = dx * dx + dz * dz + dy * dy < lodDistance * lodDistance ? 0 : 1;
        const slot = slots[lod][t.variant];
        const k = slot.foliage.count++;
        slot.trunk.count++;
        matrix.copy(matrices[i]);
        slot.foliage.setMatrixAt(k, matrix);
        slot.trunk.setMatrixAt(k, matrix);
        slot.foliage.setColorAt(k, t.tint);
      }
      for (let lod = 0; lod < 2; lod++) for (const slot of slots[lod]) {
        slot.foliage.instanceMatrix.needsUpdate = true;
        slot.trunk.instanceMatrix.needsUpdate = true;
        if (slot.foliage.instanceColor) slot.foliage.instanceColor.needsUpdate = true;
      }
    };
    assign(ctx.camera);
    ctx.onFrame(() => assign(ctx.camera));
    if (terrain) this.paintForestFloor(terrain);
    return group;
  }

  private place(ctx: BuildContext, shape: ConiferShape, terrain: Terrain | undefined): TreeInstance[] {
    const o = this.options;
    const rnd = new Random(`${o.seed ?? "forest"}:place`);
    const noise = createNoise(`${o.seed ?? "forest"}:clusters`);
    const density = Math.min(1, Math.max(0, o.density ?? 0.6)) * ctx.quality.vegetationDensity;
    const half = terrain ? terrain.halfSize : 100;
    const spacing = 4.2;
    const treeLine = o.treeLine ?? (terrain ? terrain.options.snowLine - 10 : Infinity);
    const maxSlope = o.maxSlope ?? 0.4;
    const water = ctx.water;
    const out: TreeInstance[] = [];
    const baseTint = new THREE.Color(1, 1, 1);
    const cam = ctx.camera.position, aim = ctx.viewTarget;
    const ax = aim.x - cam.x, az = aim.z - cam.z;
    const aimLen = Math.hypot(ax, az) || 1;
    const reach = Math.min(25, aimLen);
    const shotBlocked = (x: number, z: number) => {
      const dx = x - cam.x, dz = z - cam.z;
      if (dx * dx + dz * dz < 49) return true;
      const t = Math.max(0, Math.min(reach, (dx * ax + dz * az) / aimLen));
      const ex = dx - (ax / aimLen) * t, ez = dz - (az / aimLen) * t;
      if (ex * ex + ez * ez < 4.5 * 4.5) return true;
      // a small clearing around a close subject
      return aimLen < 40 && (x - aim.x) ** 2 + (z - aim.z) ** 2 < 36;
    };
    for (let gz = -half; gz < half; gz += spacing) {
      for (let gx = -half; gx < half; gx += spacing) {
        const x = gx + rnd.range(0, spacing);
        const z = gz + rnd.range(0, spacing);
        if (o.area) {
          const [ax, az, ar] = o.area;
          if ((x - ax) ** 2 + (z - az) ** 2 > ar * ar) continue;
        }
        if (Math.abs(x) > half - 2 || Math.abs(z) > half - 2) continue;
        const y = terrain ? terrain.heightAt(x, z) : 0;
        const slope = terrain ? terrain.slopeAt(x, z) : 0;
        let ok = 1;
        ok *= 1 - smoothstep(maxSlope * 0.65, maxSlope, slope);
        ok *= 1 - smoothstep(treeLine - 15, treeLine, y + rnd.range(-6, 6));
        for (const w of water) {
          ok *= smoothstep(w.level + 1.2, w.level + 3.5, y);
        }
        if (terrain) ok *= 1 - smoothstep(0.35, 0.7, terrain.hf.sample(terrain.hf.flow, x, z));
        // clusters and clearings
        const cluster = fbm2(noise, x * 0.012, z * 0.012, 4) * 0.5 + 0.5;
        const p = ok * smoothstep(0.62 - density * 0.55, 0.85 - density * 0.4, cluster) * (0.35 + density * 0.75);
        if (rnd.float() > p) continue;
        const hScale = rnd.range(0.65, 1.25) * (0.75 + 0.25 * cluster);
        const tint = baseTint.clone().setRGB(rnd.range(0.85, 1.12), rnd.range(0.88, 1.1), rnd.range(0.8, 1.05));
        // keep the opening shot clear: nothing on the camera or between it and its subject
        if (shotBlocked(x, z) || ctx.keepClear(x, z, 22 * hScale)) continue;
        out.push({ x, y: y - 0.2, z, scale: hScale, rot: rnd.range(0, Math.PI * 2), variant: rnd.int(0, VARIANTS - 1), tint });
      }
    }
    void shape;
    return out;
  }

  private paintForestFloor(terrain: Terrain): void {
    const data = terrain.forestData;
    if (!data) return;
    const hf = terrain.hf;
    const n = hf.n;
    const cell = hf.cell;
    for (const t of this.trees) {
      const r = 3.5 * t.scale;
      const [gi, gj] = hf.toGrid(t.x, t.z);
      const rc = Math.ceil(r / cell);
      for (let j = Math.floor(gj) - rc; j <= Math.ceil(gj) + rc; j++) for (let i = Math.floor(gi) - rc; i <= Math.ceil(gi) + rc; i++) {
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const d = Math.hypot(i - gi, j - gj) * cell;
        const v = Math.max(0, 1 - d / r);
        const id = i + j * n;
        data[id] = Math.min(255, data[id] + v * 200);
      }
    }
    terrain.forestUpdated();
  }
}

function makeFoliageMaterial(tex: THREE.Texture, color: THREE.ColorRepresentation, ctx: BuildContext): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color);
  const m = new THREE.MeshStandardMaterial({
    name: "physia.foliage",
    map: tex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0,
    color: base,
  });
  m.alphaToCoverage = ctx.quality.msaa > 0;
  const uniforms = { uFSun: ctx.atmosphereUniforms.uPxSunDir, uFSunColor: ctx.atmosphereUniforms.uPxSunColor };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform vec3 uFSun;\nuniform vec3 uFSunColor;\n${GLSL_NOISE}`)
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D(map, vMapUv);
          // keep coverage when mip levels average the needles away (distant trees stay full)
          vec2 tdx = dFdx(vMapUv * vec2(1024.0, 512.0));
          vec2 tdy = dFdy(vMapUv * vec2(1024.0, 512.0));
          float mipLevel = max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));
          diffuseColor.a *= sampledDiffuseColor.a * (1.0 + mipLevel * 0.45);
          diffuseColor.rgb *= mix(0.55, 1.35, sampledDiffuseColor.r);
        #endif
        // needles shade each other: break the flat card colour into small dark and light tufts
        diffuseColor.rgb *= 0.62 + 0.45 * smoothstep(-0.5, 0.6, px_noise(vec3(vMapUv * vec2(9.0, 5.0), vColor.g * 31.0)));`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        // a crown is a rough cone, not a stack of flat cards: lean shading normals upward
        normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.45));`,
      )
      .replace(
        "#include <opaque_fragment>",
        `{
          // light passing through thin needles toward the camera
          vec3 vdir = normalize(vViewPosition);
          vec3 sunV = normalize((viewMatrix * vec4(uFSun, 0.0)).xyz);
          float back = pow(max(dot(vdir, sunV), 0.0), 4.0);
          outgoingLight += diffuseColor.rgb * uFSunColor * back * 0.9 * vColor.r;
        }
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => "physia-foliage";
  return ctx.atmospheric(m);
}

function makeBarkMaterial(ctx: BuildContext): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ name: "physia.bark", color: 0xffffff, roughness: 0.95 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBark;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBark = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vBark;\n${GLSL_NOISE}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          float a = atan(vBark.z, vBark.x);
          vec3 q = vec3(cos(a) * 3.0, vBark.y * 1.2, sin(a) * 3.0);
          float plates = px_voronoi(q * vec3(1.0, 0.35, 1.0) * 2.5).x;
          float fissure = smoothstep(0.05, 0.25, plates);
          vec3 c = mix(vec3(0.03, 0.022, 0.018), vec3(0.17, 0.11, 0.075), fissure);
          c *= 0.8 + px_noise(q * 4.0) * 0.25;
          diffuseColor.rgb = c;
        }`,
      );
  };
  m.customProgramCacheKey = () => "physia-bark";
  return ctx.atmospheric(m);
}
