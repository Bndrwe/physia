/**
 * Physically based procedural materials.
 *
 *   Material.copper().oxidize(0.4).scratch(0.2)
 *   Material.granite().dirt(0.3)
 *   Material.oak().wet(0.5)
 *
 * Every call returns the same builder, so chains read like a description of the surface.
 */
import * as THREE from "three";
import {
  MATERIAL_FRAGMENT_COLOR,
  MATERIAL_FRAGMENT_METAL,
  MATERIAL_FRAGMENT_NORMAL,
  MATERIAL_FRAGMENT_PARS,
  MATERIAL_FRAGMENT_ROUGH,
  MATERIAL_VERTEX_MAIN,
  MATERIAL_VERTEX_PARS,
} from "./shader";

export type MaterialKind = "metal" | "stone" | "concrete" | "wood" | "fabric" | "plastic" | "glass";
type ColorLike = THREE.ColorRepresentation;

export interface MaterialParams {
  kind: MaterialKind;
  name: string;
  /** Linear albedo (or F0 for metals). */
  base: THREE.Color;
  /** Secondary colour: veins, rings, speckles. */
  base2: THREE.Color;
  /** Corrosion colours for metals. */
  patina: THREE.Color;
  patina2: THREE.Color;
  roughness: number;
  metalness: number;
  /** Pattern size multiplier (bigger = finer detail). */
  scale: number;
  oxidation: number;
  scratches: number;
  dirt: number;
  wetness: number;
  wear: number;
  bump: number;
  stoneType: number;
  clearcoat: number;
  transmission: number;
  ior: number;
  thickness: number;
  sheen: number;
  seed: number;
}

const lin = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
const srgb = (hex: ColorLike) => new THREE.Color(hex);

let materialSeed = 1;

export class PhysiaMaterial {
  readonly params: MaterialParams;
  private cached: THREE.MeshPhysicalMaterial | null = null;

  constructor(params: Partial<MaterialParams> & Pick<MaterialParams, "kind" | "name">) {
    this.params = {
      base: lin(0.5, 0.5, 0.5),
      base2: lin(0.3, 0.3, 0.3),
      patina: lin(0.12, 0.38, 0.3),
      patina2: lin(0.2, 0.5, 0.42),
      roughness: 0.5,
      metalness: 0,
      scale: 1,
      oxidation: 0,
      scratches: 0,
      dirt: 0,
      wetness: 0,
      wear: 0,
      bump: 1,
      stoneType: 0,
      clearcoat: 0,
      transmission: 0,
      ior: 1.5,
      thickness: 0.5,
      sheen: 0,
      seed: (materialSeed++ * 0.6180339) % 1,
      ...params,
    };
  }

  private set<K extends keyof MaterialParams>(key: K, value: MaterialParams[K]): this {
    this.params[key] = value;
    this.cached = null;
    return this;
  }

  /** Corrosion from 0 (fresh) to 1 (fully crusted). Copper turns green, iron rusts, silver tarnishes. */
  oxidize(amount = 0.5): this { return this.set("oxidation", clamp01(amount)); }
  /** Alias of oxidize for iron and steel. */
  rust(amount = 0.5): this { return this.oxidize(amount); }
  /** Fine scratches from handling, 0 to 1. */
  scratch(amount = 0.3): this { return this.set("scratches", clamp01(amount)); }
  /** Grime in crevices, lichen on stone, 0 to 1. */
  dirt(amount = 0.3): this { return this.set("dirt", clamp01(amount)); }
  /** Rain soaked look, 0 to 1. */
  wet(amount = 0.5): this { return this.set("wetness", clamp01(amount)); }
  /** Polished, worn edges, 0 to 1. */
  wear(amount = 0.5): this { return this.set("wear", clamp01(amount)); }
  /** Base roughness, 0 (mirror) to 1 (chalk). */
  rough(value: number): this { return this.set("roughness", clamp01(value)); }
  /** Shorthand for a low roughness. */
  polish(amount = 0.8): this { return this.set("roughness", clamp01(this.params.roughness * (1 - amount))); }
  /** Replaces the base colour (sRGB, like CSS). */
  color(value: ColorLike): this { return this.set("base", srgb(value)); }
  /** Pattern scale, bigger numbers give finer detail. */
  scale(value: number): this { return this.set("scale", value); }
  /** Surface relief strength multiplier. */
  bump(value: number): this { return this.set("bump", value); }
  /** Clear lacquer on top (varnish, car paint). */
  varnish(amount = 1): this { return this.set("clearcoat", clamp01(amount)); }
  /** Different random variation of the same material. */
  seed(value: number): this { return this.set("seed", value); }

  /** Returns a copy so one definition can be varied without touching the original. */
  clone(): PhysiaMaterial {
    const p = this.params;
    return new PhysiaMaterial({ ...p, base: p.base.clone(), base2: p.base2.clone(), patina: p.patina.clone(), patina2: p.patina2.clone() });
  }

  /** Compiles to a three.js MeshPhysicalMaterial (cached until the description changes). */
  toThree(octaves = 5): THREE.MeshPhysicalMaterial {
    if (this.cached) return this.cached;
    const p = this.params;
    const m = new THREE.MeshPhysicalMaterial({
      name: `physia.${p.name}`,
      color: 0xffffff,
      roughness: p.roughness,
      metalness: p.metalness,
      clearcoat: p.clearcoat,
      clearcoatRoughness: 0.08,
      transmission: p.transmission,
      ior: p.ior,
      thickness: p.thickness,
      sheen: p.sheen,
      sheenRoughness: 0.6,
      sheenColor: p.base.clone(),
      transparent: false,
    });
    if (p.metalness > 0.5) m.envMapIntensity = 1;
    const uniforms = {
      uPxBase: { value: p.base },
      uPxBase2: { value: p.base2 },
      uPxPatina: { value: p.patina },
      uPxPatina2: { value: p.patina2 },
      uPxScale: { value: p.scale },
      uPxRough: { value: p.roughness },
      uPxMetal: { value: p.metalness },
      uPxOxid: { value: p.oxidation },
      uPxScratch: { value: p.scratches },
      uPxDirt: { value: p.dirt },
      uPxWet: { value: p.wetness },
      uPxWear: { value: p.wear },
      uPxBump: { value: p.bump },
      uPxSeed: { value: p.seed },
    };
    const define = `PX_${p.kind.toUpperCase()}`;
    m.defines = { ...(m.defines ?? {}), [define]: "", PX_STONE_TYPE: String(p.stoneType), PX_OCTAVES: String(octaves) };
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${MATERIAL_VERTEX_PARS}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${MATERIAL_VERTEX_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${MATERIAL_FRAGMENT_PARS}`)
        .replace("#include <color_fragment>", `#include <color_fragment>\n${MATERIAL_FRAGMENT_COLOR}`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${MATERIAL_FRAGMENT_ROUGH}`)
        .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>\n${MATERIAL_FRAGMENT_METAL}`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${MATERIAL_FRAGMENT_NORMAL}`);
    };
    m.customProgramCacheKey = () => `physia-material-${define}-${p.stoneType}`;
    this.cached = m;
    return m;
  }
}

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}

const metal = (name: string, base: THREE.Color, roughness: number, patina: THREE.Color, patina2: THREE.Color) =>
  new PhysiaMaterial({ kind: "metal", name, base, metalness: 1, roughness, patina, patina2 });

const stone = (name: string, type: number, base: THREE.Color, base2: THREE.Color, roughness: number, scale = 1) =>
  new PhysiaMaterial({ kind: "stone", name, stoneType: type, base, base2, roughness, scale });

/** Material factory. Every function returns a fresh, chainable PhysiaMaterial. */
export const Material = {
  // Metals: base colours are measured F0 reflectance (linear).
  copper: () => metal("copper", lin(0.955, 0.638, 0.538), 0.24, lin(0.1, 0.34, 0.27), lin(0.25, 0.55, 0.47)),
  brass: () => metal("brass", lin(0.91, 0.78, 0.42), 0.3, lin(0.13, 0.33, 0.26), lin(0.3, 0.48, 0.35)),
  bronze: () => metal("bronze", lin(0.8, 0.55, 0.36), 0.34, lin(0.09, 0.3, 0.24), lin(0.22, 0.45, 0.38)),
  gold: () => metal("gold", lin(1.0, 0.766, 0.336), 0.18, lin(0.45, 0.32, 0.12), lin(0.55, 0.42, 0.2)),
  silver: () => metal("silver", lin(0.972, 0.96, 0.915), 0.15, lin(0.08, 0.07, 0.06), lin(0.2, 0.17, 0.13)),
  steel: () => metal("steel", lin(0.56, 0.57, 0.58), 0.32, lin(0.28, 0.1, 0.03), lin(0.45, 0.2, 0.07)),
  iron: () => metal("iron", lin(0.53, 0.51, 0.49), 0.5, lin(0.26, 0.09, 0.03), lin(0.42, 0.18, 0.06)),
  aluminum: () => metal("aluminum", lin(0.913, 0.922, 0.924), 0.35, lin(0.6, 0.6, 0.58), lin(0.75, 0.75, 0.72)),
  chrome: () => metal("chrome", lin(0.55, 0.556, 0.554), 0.05, lin(0.3, 0.12, 0.04), lin(0.45, 0.2, 0.07)),

  // Stone and masonry: base colours are linear albedo.
  granite: () => stone("granite", 0, lin(0.36, 0.33, 0.31), lin(0.55, 0.47, 0.42), 0.62),
  marble: () => stone("marble", 1, lin(0.82, 0.8, 0.76), lin(0.28, 0.28, 0.3), 0.18),
  sandstone: () => stone("sandstone", 2, lin(0.55, 0.38, 0.22), lin(0.42, 0.26, 0.14), 0.85),
  slate: () => stone("slate", 3, lin(0.09, 0.1, 0.11), lin(0.16, 0.17, 0.18), 0.7),
  basalt: () => stone("basalt", 4, lin(0.07, 0.07, 0.075), lin(0.12, 0.11, 0.1), 0.8),
  rock: () => stone("rock", 4, lin(0.2, 0.19, 0.17), lin(0.32, 0.3, 0.27), 0.82).scale(0.6),
  concrete: () => new PhysiaMaterial({ kind: "concrete", name: "concrete", base: lin(0.42, 0.41, 0.39), base2: lin(0.55, 0.52, 0.48), roughness: 0.88 }),

  // Wood
  oak: () => new PhysiaMaterial({ kind: "wood", name: "oak", base: lin(0.42, 0.26, 0.13), base2: lin(0.24, 0.13, 0.06), roughness: 0.55 }),
  walnut: () => new PhysiaMaterial({ kind: "wood", name: "walnut", base: lin(0.2, 0.11, 0.06), base2: lin(0.09, 0.05, 0.03), roughness: 0.5 }),
  pine: () => new PhysiaMaterial({ kind: "wood", name: "pine", base: lin(0.62, 0.44, 0.24), base2: lin(0.45, 0.27, 0.12), roughness: 0.6 }),

  // Everyday surfaces
  plastic: (color: ColorLike = "#d8d8d8") => new PhysiaMaterial({ kind: "plastic", name: "plastic", base: srgb(color), roughness: 0.38 }),
  rubber: (color: ColorLike = "#1c1c1c") => new PhysiaMaterial({ kind: "plastic", name: "rubber", base: srgb(color), roughness: 0.92 }),
  ceramic: (color: ColorLike = "#efece6") => new PhysiaMaterial({ kind: "plastic", name: "ceramic", base: srgb(color), roughness: 0.25, clearcoat: 1 }),
  paint: (color: ColorLike = "#8a1d1d") => new PhysiaMaterial({ kind: "plastic", name: "paint", base: srgb(color), roughness: 0.4, clearcoat: 0.6 }),
  fabric: (color: ColorLike = "#5a6b7a") => new PhysiaMaterial({ kind: "fabric", name: "fabric", base: srgb(color), roughness: 0.9, sheen: 1 }),
  glass: (tint: ColorLike = "#ffffff") =>
    new PhysiaMaterial({ kind: "glass", name: "glass", base: srgb(tint), roughness: 0.02, transmission: 1, ior: 1.5, thickness: 0.4 }),
};

export type MaterialFactory = typeof Material;
