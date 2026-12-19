/**
 * Nature.terrain: eroded, physically shaded landscape generated from a few numbers.
 */
import * as THREE from "three";
import type { BuildContext, Buildable, Ground, WaterFeature } from "../core/types";
import { blur, erode, Heightfield, makeLandform, thermal } from "./heightfield";
import { createNoise, fbm2, smoothstep, mix } from "../math/noise";
import { TERRAIN_FRAGMENT_PARS, TERRAIN_VERTEX_MAIN, TERRAIN_VERTEX_PARS } from "./terrainShader";

export interface TerrainOptions {
  /** Width of the detailed area in metres. Default 500. */
  size?: number;
  /** Height of the tallest peaks in metres. Default 80. */
  elevation?: number;
  /** Hydraulic erosion strength 0..1. Default 0.5. */
  erosion?: number;
  /** 0 rolling hills .. 1 jagged peaks. Default 0.6. */
  ruggedness?: number;
  /** How much the centre opens into a valley 0..1. Default 0.7. */
  valley?: number;
  /** Altitude where snow starts, in metres. Default 75% of elevation. */
  snowLine?: number;
  /** Slope (0 flat .. 1 vertical) above which rock shows through. Default 0.42. */
  rockSlope?: number;
  /** 0 lush green .. 1 late summer dry. Default 0.5. */
  dryness?: number;
  /** Mountains around the scene out to the horizon. Default true. */
  horizon?: boolean;
  seed?: string | number;
}

export class Terrain implements Buildable, Ground {
  readonly order = 0;
  readonly options: Required<TerrainOptions>;
  hf!: Heightfield;
  waterLevel = -Infinity;
  /** Forest density texture filled in by Nature.forest. */
  forestMap: THREE.DataTexture | null = null;
  forestData: Uint8Array | null = null;
  material: THREE.MeshStandardMaterial | null = null;
  private landform!: (x: number, z: number, half: number) => number;

  constructor(opts: TerrainOptions = {}) {
    const elevation = opts.elevation ?? 80;
    this.options = {
      size: opts.size ?? 500,
      elevation,
      erosion: opts.erosion ?? 0.5,
      ruggedness: opts.ruggedness ?? 0.6,
      valley: opts.valley ?? 0.7,
      snowLine: opts.snowLine ?? elevation * 1.6,
      rockSlope: opts.rockSlope ?? 0.42,
      dryness: opts.dryness ?? 0.3,
      horizon: opts.horizon ?? true,
      seed: opts.seed ?? "terrain",
    };
  }

  get halfSize(): number {
    return this.options.size / 2;
  }

  heightAt(x: number, z: number): number {
    const h = this.halfSize;
    if (Math.abs(x) <= h && Math.abs(z) <= h) return this.hf.heightAt(x, z);
    return this.farHeight(x, z);
  }

  normalAt(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
    const e = this.hf ? this.hf.cell : 1;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return target.set(-dx, 2 * e, -dz).normalize();
  }

  /** Slope from 0 (flat) to 1 (vertical). */
  slopeAt(x: number, z: number): number {
    return 1 - this.normalAt(x, z).y;
  }

  private farHeight(x: number, z: number): number {
    const h = this.halfSize;
    const d = Math.max(Math.abs(x), Math.abs(z));
    // the local landform fades out and broad, older ranges take over towards the horizon
    const near = this.landform(x, z, h) * (1 - smoothstep(h, h * 4, d) * 0.5);
    const t = smoothstep(h * 1.2, h * 5, d);
    if (t <= 0) return near;
    return mix(near, this.rangeHeight(x, z) + near * 0.35, t);
  }

  private rangeNoise = createNoise("ranges");
  /** Large mountain ranges for the horizon: kilometre scale ridges with soft, eroded flanks. */
  private rangeHeight(x: number, z: number): number {
    const o = this.options;
    const n = this.rangeNoise;
    const f = 1 / (o.size * 2.6);
    const wx = x + fbm2(n, x * f * 0.5 + 9, z * f * 0.5, 3) * o.size * 1.2;
    const wz = z + fbm2(n, x * f * 0.5, z * f * 0.5 - 4, 3) * o.size * 1.2;
    // ridged noise with octaves damped where the slope is already steep gives eroded flanks
    let amp = 1, freq = f, sum = 0, norm = 0, prev = 1;
    for (let i = 0; i < 6; i++) {
      let v = 1 - Math.abs(n.noise2(wx * freq, wz * freq));
      v = v * v;
      sum += v * amp * prev;
      norm += amp;
      prev = Math.min(1, v * 1.6);
      amp *= 0.48;
      freq *= 2.1;
    }
    const ridge = sum / norm;
    const massif = fbm2(n, x * f * 0.35 - 3, z * f * 0.35 + 7, 3) * 0.5 + 0.5;
    return Math.pow(ridge, 1.5) * (0.5 + massif) * o.elevation * 2.2;
  }

  prepare(ctx: BuildContext): void {
    ctx.ground = this;
  }

  /** Generates heights, carves lakes and runs erosion. Called during build. */
  generate(ctx: BuildContext): void {
    const o = this.options;
    const n = ctx.quality.erosionResolution;
    const hf = new Heightfield(n, o.size);
    this.landform = makeLandform({
      elevation: o.elevation,
      seed: o.seed,
      ruggedness: o.ruggedness,
      featureScale: o.size * 0.6,
      valley: o.valley,
    });
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const [x, z] = hf.toWorld(i, j);
      hf.heights[i + j * n] = this.landform(x, z, this.halfSize);
    }
    this.carveLakes(hf, ctx.water);
    erode(hf, { amount: o.erosion, seed: o.seed });
    thermal(hf, Math.round(4 + o.erosion * 8));
    blur(hf.flow, n, 1);
    blur(hf.deposit, n, 2);
    // keep lakes full after erosion moved sediment around
    for (const w of ctx.water) this.waterLevel = Math.max(this.waterLevel, w.level);
    this.hf = hf;
  }

  private carveLakes(hf: Heightfield, lakes: WaterFeature[]): void {
    const n = hf.n;
    const noise = createNoise(`${this.options.seed}:shore`);
    for (const lake of lakes) {
      const [cx, cz] = lake.center;
      const R = lake.radius;
      // water level: just below the lowest point of the rim so it does not spill
      let rim = Infinity;
      for (let a = 0; a < 64; a++) {
        const t = (a / 64) * Math.PI * 2;
        rim = Math.min(rim, hf.heightAt(cx + Math.cos(t) * R * 1.15, cz + Math.sin(t) * R * 1.15));
      }
      const centre = hf.heightAt(cx, cz);
      lake.level = Math.min(rim, centre + lake.depth * 0.6) - 0.6;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const [x, z] = hf.toWorld(i, j);
        const dx = x - cx, dz = z - cz;
        const ang = Math.atan2(dz, dx);
        const wob = 1 + fbm2(noise, Math.cos(ang) * 2.2 + 5, Math.sin(ang) * 2.2 - 3, 3) * 0.35;
        const d = Math.sqrt(dx * dx + dz * dz) / (R * wob);
        if (d > 1.6) continue;
        const bed = lake.level - lake.depth * Math.pow(Math.max(0, 1 - d * d), 0.6) + smoothstep(0.85, 1.6, d) * 6;
        const k = 1 - smoothstep(0.9, 1.6, d);
        const id = i + j * n;
        hf.heights[id] = mix(hf.heights[id], Math.min(hf.heights[id], bed), k);
      }
    }
  }

  build(ctx: BuildContext): THREE.Object3D {
    this.generate(ctx);
    const group = new THREE.Group();
    group.name = "physia.terrain";
    const mat = this.makeMaterial(ctx);
    const inner = this.buildInner(ctx.quality.terrainResolution);
    const innerMesh = new THREE.Mesh(inner, mat);
    innerMesh.receiveShadow = true;
    innerMesh.castShadow = true;
    innerMesh.name = "physia.terrain.detail";
    group.add(innerMesh);
    if (this.options.horizon) {
      const far = new THREE.Mesh(this.buildBackdrop(), mat);
      far.receiveShadow = false;
      far.name = "physia.terrain.horizon";
      group.add(far);
    }
    return group;
  }

  private makeMaterial(ctx: BuildContext): THREE.MeshStandardMaterial {
    const o = this.options;
    const n = this.hf.n;
    this.forestData = new Uint8Array(n * n);
    this.forestMap = new THREE.DataTexture(this.forestData, n, n, THREE.RedFormat, THREE.UnsignedByteType);
    this.forestMap.magFilter = THREE.LinearFilter;
    this.forestMap.minFilter = THREE.LinearFilter;
    this.forestMap.needsUpdate = true;
    const uniforms = {
      uTWater: { value: isFinite(this.waterLevel) ? this.waterLevel : -1e4 },
      uTSnow: { value: o.snowLine },
      uTRockSlope: { value: o.rockSlope },
      uTForest: { value: this.forestMap },
      uTSize: { value: o.size },
      uTHasForest: { value: 0 },
      uTGrass: { value: 0.4 + o.dryness * 0.9 },
    };
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, name: "physia.terrain" });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${TERRAIN_VERTEX_PARS}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${TERRAIN_VERTEX_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${TERRAIN_FRAGMENT_PARS}`)
        .replace("#include <color_fragment>", `#include <color_fragment>\n diffuseColor.rgb = terrainAlbedo();`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n roughnessFactor = tRough;`)
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>\n normal = px_perturbNormal(-vViewPosition, normal, tH, 1.0, faceDirection);`,
        );
    };
    m.customProgramCacheKey = () => "physia-terrain";
    (m.userData as { pxUniforms?: typeof uniforms }).pxUniforms = uniforms;
    this.material = m;
    return ctx.atmospheric(m);
  }

  /** Marks the forest texture as filled. */
  forestUpdated(): void {
    if (!this.forestMap || !this.material) return;
    this.forestMap.needsUpdate = true;
    (this.material.userData as { pxUniforms: { uTHasForest: { value: number } } }).pxUniforms.uTHasForest.value = 1;
  }

  private buildInner(res: number): THREE.BufferGeometry {
    const size = this.options.size;
    const half = size / 2;
    const n = res + 1;
    // grid plus a skirt ring that hides cracks against the backdrop
    const pos: number[] = [];
    const flow: number[] = [];
    const dep: number[] = [];
    const hf = this.hf;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = (i / res) * size - half;
      const z = (j / res) * size - half;
      pos.push(x, hf.heightAt(x, z), z);
      flow.push(hf.sample(hf.flow, x, z));
      dep.push(hf.sample(hf.deposit, x, z));
    }
    const idx: number[] = [];
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      const a = i + j * n, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    // skirt
    const edge: number[] = [];
    for (let i = 0; i < res; i++) edge.push(i);
    for (let j = 0; j < res; j++) edge.push(res + j * n);
    for (let i = res; i > 0; i--) edge.push(i + res * n);
    for (let j = res; j > 0; j--) edge.push(j * n);
    const base = pos.length / 3;
    for (const e of edge) {
      pos.push(pos[e * 3], pos[e * 3 + 1] - 4, pos[e * 3 + 2]);
      flow.push(0);
      dep.push(0);
    }
    for (let k = 0; k < edge.length; k++) {
      const a = edge[k], b = edge[(k + 1) % edge.length];
      const sa = base + k, sb = base + ((k + 1) % edge.length);
      idx.push(a, b, sa, b, sb, sa);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("pxFlow", new THREE.Float32BufferAttribute(flow, 1));
    g.setAttribute("pxDeposit", new THREE.Float32BufferAttribute(dep, 1));
    g.setIndex(idx);
    this.computeNormals(g);
    g.computeBoundingSphere();
    return g;
  }

  private buildBackdrop(): THREE.BufferGeometry {
    const size = this.options.size;
    const half = size / 2;
    const cell = size / 24;
    const cellsPerSide = 24 * 13; // extends 6 sizes beyond the detailed area on each side
    const ext = cell * cellsPerSide;
    const n = cellsPerSide + 1;
    const pos: number[] = [];
    const flow: number[] = [];
    const noise = createNoise(`${this.options.seed}:far`);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = -ext / 2 + i * cell;
      const z = -ext / 2 + j * cell;
      const inside = Math.abs(x) <= half + 1e-3 && Math.abs(z) <= half + 1e-3;
      let y: number;
      if (inside) y = this.hf.heightAt(x, z);
      else {
        // blend from the simulated edge into the far landform over ~2 cells
        const d = Math.max(Math.abs(x), Math.abs(z)) - half;
        const edgeX = Math.max(-half, Math.min(half, x));
        const edgeZ = Math.max(-half, Math.min(half, z));
        const t = smoothstep(0, cell * 3, d);
        y = mix(this.hf.heightAt(edgeX, edgeZ), this.farHeight(x, z), t) + fbm2(noise, x * 0.004, z * 0.004, 3) * 6 * t;
      }
      pos.push(x, y, z);
      flow.push(0);
    }
    const idx: number[] = [];
    for (let j = 0; j < cellsPerSide; j++) for (let i = 0; i < cellsPerSide; i++) {
      const x0 = -ext / 2 + i * cell, z0 = -ext / 2 + j * cell;
      const cx = x0 + cell / 2, cz = z0 + cell / 2;
      if (Math.abs(cx) < half && Math.abs(cz) < half) continue; // hole for the detailed mesh
      const a = i + j * n, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("pxFlow", new THREE.Float32BufferAttribute(flow, 1));
    g.setAttribute("pxDeposit", new THREE.Float32BufferAttribute(flow, 1));
    g.setIndex(idx);
    this.computeNormals(g);
    g.computeBoundingSphere();
    return g;
  }

  /** Normals from the height function, smoother than face averaged normals. */
  private computeNormals(g: THREE.BufferGeometry): void {
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const normals = new Float32Array(p.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      this.normalAt(p.getX(i), p.getZ(i), v);
      normals[i * 3] = v.x;
      normals[i * 3 + 1] = v.y;
      normals[i * 3 + 2] = v.z;
    }
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  }
}
