/**
 * Buildings: whole cities from a few numbers, single landmark towers from a short
 * description, and rows of buildings along a waterfront or street.
 */
import * as THREE from "three";
import type { BuildContext, Buildable, Vec3 } from "../core/types";
import { Random } from "../math/random";
import { createFacadeMaterial, type FacadeStyle } from "./facade";
import {
  MeshBuilder,
  circleFootprint,
  octagonFootprint,
  rectFootprint,
  triangleFootprint,
  type FacadeInfo,
  type Footprint,
  type Section,
} from "./builder";
import { Land } from "./Land";

const lin = (hex: THREE.ColorRepresentation) => new THREE.Color(hex);

/** Look and feel defaults for each facade style. */
const STYLE: Record<FacadeStyle, { floor: number; bay: number; walls: string[]; glass: string[]; lit: number }> = {
  glass: { floor: 4.0, bay: 1.5, walls: ["#8a9096", "#6f767c", "#b0b4b6"], glass: ["#3f5a66", "#4a5660", "#5c5246", "#3b5552", "#55636f"], lit: 0.45 },
  office: { floor: 3.8, bay: 1.7, walls: ["#b9b4aa", "#a7a49e", "#cfc8bb", "#8d8a85", "#c4b6a0"], glass: ["#34424a", "#3c4448", "#463f38"], lit: 0.4 },
  residential: { floor: 3.0, bay: 3.2, walls: ["#d8d0c0", "#cdb89a", "#e2dccf", "#b7a68e", "#c9c3b8", "#a9988a"], glass: ["#2c3236", "#333a3e"], lit: 0.55 },
  stone: { floor: 4.8, bay: 3.8, walls: ["#b8a284", "#a8977c", "#c4b597", "#9c8d78"], glass: ["#2a2e30"], lit: 0.5 },
  solid: { floor: 4, bay: 4, walls: ["#9a9690"], glass: ["#333333"], lit: 0 },
};

/** Footprints reserved by landmarks so generated cities leave room around them. */
const reservedByCtx = new WeakMap<BuildContext, [number, number, number][]>();
export function reserve(ctx: BuildContext, x: number, z: number, r: number): void {
  const list = reservedByCtx.get(ctx) ?? [];
  list.push([x, z, r]);
  reservedByCtx.set(ctx, list);
}
function reservedAt(ctx: BuildContext, x: number, z: number, pad: number): boolean {
  for (const [rx, rz, r] of reservedByCtx.get(ctx) ?? []) if (Math.hypot(x - rx, z - rz) < r + pad) return true;
  return false;
}

function seaLevel(ctx: BuildContext): number {
  const g = ctx.ground as Land | undefined;
  return g && "seaLevel" in g ? g.seaLevel : -Infinity;
}

function facade(rng: Random, style: FacadeStyle, baseY: number, height: number, opts: { wall?: THREE.ColorRepresentation; glass?: THREE.ColorRepresentation; lit?: number; flood?: number } = {}): FacadeInfo {
  const s = STYLE[style];
  const wall = lin(opts.wall ?? rng.pick(s.walls));
  const glass = lin(opts.glass ?? rng.pick(s.glass));
  wall.multiplyScalar(rng.range(0.88, 1.08));
  return {
    seed: rng.float() * 100,
    style,
    lit: opts.lit ?? THREE.MathUtils.clamp(s.lit * rng.range(0.5, 1.5), 0.05, 0.95),
    floorHeight: s.floor * rng.range(0.95, 1.08),
    bay: s.bay * rng.range(0.9, 1.15),
    wall,
    glass,
    baseY,
    height,
    flood: opts.flood ?? 0,
  };
}

/** Lowest ground under a footprint (buildings sit on it and their base runs into the slope). */
function groundUnder(ctx: BuildContext, x: number, z: number, r: number): { min: number; max: number } {
  const g = ctx.ground;
  if (!g) return { min: 0, max: 0 };
  let min = Infinity, max = -Infinity;
  for (const [dx, dz] of [[0, 0], [r, r], [-r, r], [r, -r], [-r, -r], [r, 0], [-r, 0], [0, r], [0, -r]]) {
    const h = g.heightAt(x + dx, z + dz);
    min = Math.min(min, h);
    max = Math.max(max, h);
  }
  return { min, max };
}

function meshFrom(builder: MeshBuilder, ctx: BuildContext, name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(builder.toGeometry(), createFacadeMaterial(ctx.atmosphereUniforms));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}

// ---------------------------------------------------------------------------------------
export interface CityOptions {
  /** Centre of the district [x, z]. Default [0, 0]. */
  center?: [number, number];
  /** Radius in metres. Default 800. */
  radius?: number;
  /** Building heights [lowest, tallest] in metres. Default [12, 160]. */
  height?: [number, number];
  /** Where the tallest buildings cluster [x, z]. Default the centre. */
  downtown?: [number, number];
  /** How quickly heights fall away from downtown, as a share of the radius. Default 0.45. */
  spread?: number;
  /** 0 sparse .. 1 every lot built. Default 0.85. */
  density?: number;
  /** "modern" glass and offices, "residential" apartments and houses, "historic" stone, or "mixed". Default "mixed". */
  style?: "modern" | "residential" | "historic" | "mixed";
  /** Wall colours to choose from (sRGB). */
  colors?: THREE.ColorRepresentation[];
  /** Circles [x, z, r] to keep clear. */
  avoid?: [number, number, number][];
  /** Ground steeper than this height difference (m) across a lot is skipped. Default 14. */
  maxSlope?: number;
  seed?: string | number;
}

export class City implements Buildable {
  readonly order = 30;
  readonly options: Required<Omit<CityOptions, "downtown" | "colors">> & { downtown?: [number, number]; colors?: THREE.ColorRepresentation[] };
  /** Buildings generated, after build. */
  count = 0;

  constructor(opts: CityOptions = {}) {
    this.options = {
      center: opts.center ?? [0, 0],
      radius: opts.radius ?? 800,
      height: opts.height ?? [12, 160],
      downtown: opts.downtown,
      spread: opts.spread ?? 0.45,
      density: opts.density ?? 0.85,
      style: opts.style ?? "mixed",
      colors: opts.colors,
      avoid: opts.avoid ?? [],
      maxSlope: opts.maxSlope ?? 14,
      seed: opts.seed ?? "city",
    };
  }

  prepare(ctx: BuildContext): void {
    const g = ctx.ground;
    if (g instanceof Land) {
      const [cx, cz] = this.options.center;
      const r = this.options.radius;
      g.addUrban((x, z) => 1 - THREE.MathUtils.smoothstep(Math.hypot(x - cx, z - cz), r * 0.92, r * 1.05));
    }
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const rng = new Random(o.seed);
    const land = ctx.ground instanceof Land ? ctx.ground : null;
    const grid = land?.streets ?? { spacing: 110, width: 16, angle: 0 };
    const sea = seaLevel(ctx);
    const [cx, cz] = o.center;
    const [dx, dz] = o.downtown ?? o.center;
    const builder = new MeshBuilder();
    const ca = Math.cos(grid.angle), sa = Math.sin(grid.angle);
    // grid space -> world (inverse of the land shader's rotation)
    const toWorld = (gx: number, gz: number): [number, number] => [gx * ca - gz * sa, gx * sa + gz * ca];
    const toGrid = (x: number, z: number): [number, number] => [x * ca + z * sa, -x * sa + z * ca];
    const [gcx, gcz] = toGrid(cx, cz);
    const S = grid.spacing;
    const block = S - grid.width - 7; // buildable width inside the pavements
    const n = Math.ceil(o.radius / S) + 1;
    const i0 = Math.floor(gcx / S) - n, j0 = Math.floor(gcz / S) - n;
    const maxLots = ctx.quality.tier === "low" ? 1500 : 6000;
    for (let bj = j0; bj <= j0 + 2 * n; bj++) for (let bi = i0; bi <= i0 + 2 * n; bi++) {
      const bgx = (bi + 0.5) * S, bgz = (bj + 0.5) * S;
      const [bx, bz] = toWorld(bgx, bgz);
      const dc = Math.hypot(bx - cx, bz - cz);
      if (dc > o.radius) continue;
      const brng = rng.fork(`${bi},${bj}`);
      if (brng.float() > o.density) continue;
      const dd = Math.hypot(bx - dx, bz - dz) / (o.radius * o.spread);
      const core = Math.exp(-dd * dd);
      // tall blocks hold one tower on a podium, others split into lots
      const tall = core * brng.range(0.4, 1.15);
      const split = tall > 0.55 ? 1 : brng.pick([2, 2, 3, 3, 4]);
      const lot = block / split;
      for (let lj = 0; lj < split; lj++) for (let li = 0; li < split; li++) {
        if (this.count >= maxLots) break;
        const lrng = brng.fork(li * 7 + lj);
        if (split > 1 && lrng.float() > 0.9) continue; // the odd empty lot or courtyard
        const lgx = bgx - block / 2 + (li + 0.5) * lot, lgz = bgz - block / 2 + (lj + 0.5) * lot;
        const [x, z] = toWorld(lgx, lgz);
        if (Math.hypot(x - cx, z - cz) > o.radius) continue;
        const w = lot * lrng.range(0.7, 0.94), d = lot * lrng.range(0.7, 0.94);
        if (reservedAt(ctx, x, z, Math.max(w, d) * 0.7)) continue;
        if (o.avoid.some(([ax, az, ar]) => Math.hypot(x - ax, z - az) < ar)) continue;
        if (ctx.keepClear(x, z, Math.max(w, d) * 0.75 + 3)) continue;
        const gnd = groundUnder(ctx, x, z, Math.max(w, d) * 0.5);
        if (gnd.min < sea + 1.2) continue;
        if (gnd.max - gnd.min > o.maxSlope) continue;
        const t = THREE.MathUtils.clamp(core * Math.pow(lrng.float(), 1.4) * 1.2 + (lrng.float() < 0.04 ? 0.3 : 0), 0, 1);
        let h = THREE.MathUtils.lerp(o.height[0], o.height[1], t) * lrng.range(0.75, 1.1);
        if (split > 1) h = Math.min(h, o.height[0] + (o.height[1] - o.height[0]) * 0.35);
        const style = this.pickStyle(lrng, h);
        const base = gnd.min - 1;
        const top = gnd.max + h;
        const f = facade(lrng, style, gnd.max, h, { wall: o.colors ? lrng.pick(o.colors) : undefined });
        const rot = grid.angle + (lrng.float() < 0.08 ? lrng.range(-0.2, 0.2) : 0);
        if (h > 70 && w > 24) {
          // podium plus a slimmer tower that may set back once or twice
          const pod = facade(lrng, lrng.float() < 0.5 ? "office" : "glass", gnd.max, 18);
          builder.prism(rectFootprint(lot * 0.96, lot * 0.96), base, gnd.max + lrng.range(10, 20), [x, z], rot, pod);
          const tw = Math.min(w, d) * lrng.range(0.55, 0.8);
          const shape = lrng.float();
          const fp: Footprint = shape < 0.55 ? rectFootprint(tw, tw * lrng.range(0.75, 1.3), lrng.float() < 0.3 ? tw * 0.15 : 0) : shape < 0.75 ? circleFootprint(tw * 0.55, 24) : octagonFootprint(tw, 0.2);
          const sections: Section[] = [{ y: base, scale: 1, twist: 0 }];
          const setbacks = lrng.int(0, 2);
          let y = base;
          for (let k = 1; k <= setbacks + 1; k++) {
            const yk = base + (top - base) * (k / (setbacks + 1));
            sections.push({ y: yk, scale: 1 - (k - 1) * 0.12, twist: 0 });
            if (k <= setbacks) sections.push({ y: yk, scale: 1 - k * 0.12, twist: 0 });
            y = yk;
          }
          // lofting through repeated heights makes the setback ledges
          builder.loft(fp, sections, [x, z], rot, f);
          void y;
        } else {
          builder.prism(rectFootprint(w, d), base, top, [x, z], rot, f);
          if (h < 40 && lrng.float() < 0.35) {
            // rooftop structure
            builder.prism(rectFootprint(w * 0.3, d * 0.3), top, top + 3.5, [x + w * 0.15, z], rot, facade(lrng, "solid", top, 3.5));
          }
        }
        this.count++;
      }
    }
    return meshFrom(builder, ctx, "physia.city");
  }

  private pickStyle(rng: Random, h: number): FacadeStyle {
    const s = this.options.style;
    if (s === "historic") return rng.float() < 0.8 ? "stone" : "residential";
    if (s === "residential") return h > 45 && rng.float() < 0.5 ? "office" : "residential";
    if (s === "modern") return h > 60 ? (rng.float() < 0.65 ? "glass" : "office") : rng.pick(["office", "glass", "residential"] as const);
    if (h > 90) return rng.float() < 0.6 ? "glass" : "office";
    if (h > 35) return rng.pick(["office", "office", "glass", "residential"] as const);
    return rng.pick(["residential", "residential", "office", "stone"] as const);
  }
}

// ---------------------------------------------------------------------------------------
export interface TowerOptions {
  /** Where it stands [x, z]. */
  position?: [number, number];
  /** Height to the roof in metres. Default 200. */
  height?: number;
  /** Footprint width in metres. Default 50. */
  width?: number;
  /** Footprint depth (box shapes). Default width. */
  depth?: number;
  /** "box", "rounded", "circle", "triangle" or "octagon". Default "box". */
  shape?: "box" | "rounded" | "circle" | "triangle" | "octagon";
  /** Width at the top as a share of the base. Default 1. */
  taper?: number;
  /** Total twist from base to top in degrees. Default 0. */
  twist?: number;
  /** Number of stepped tiers (pagoda style). Default 1. */
  tiers?: number;
  /** "flat", "spire" or "opening" (a hole through the top). Default "flat". */
  crown?: "flat" | "spire" | "opening";
  /** Spire height in metres when crown is "spire". Default 15% of height. */
  spire?: number;
  style?: FacadeStyle;
  /** Glass tint and wall colour (sRGB). */
  glass?: THREE.ColorRepresentation;
  color?: THREE.ColorRepresentation;
  /** Share of rooms lit at night. */
  lit?: number;
  /** Warm floodlighting washing up the facade at night, 0 to 1. */
  floodlit?: number;
  /** Rotation in degrees. */
  rotation?: number;
  seed?: string | number;
}

export class Tower implements Buildable {
  readonly order = 28;
  readonly options: Required<Omit<TowerOptions, "glass" | "color" | "lit" | "spire" | "depth" | "floodlit">> & Pick<TowerOptions, "glass" | "color" | "lit" | "spire" | "depth" | "floodlit">;

  constructor(opts: TowerOptions = {}) {
    this.options = {
      position: opts.position ?? [0, 0],
      height: opts.height ?? 200,
      width: opts.width ?? 50,
      depth: opts.depth,
      shape: opts.shape ?? "box",
      taper: opts.taper ?? 1,
      twist: opts.twist ?? 0,
      tiers: opts.tiers ?? 1,
      crown: opts.crown ?? "flat",
      spire: opts.spire,
      style: opts.style ?? "glass",
      glass: opts.glass,
      color: opts.color,
      lit: opts.lit,
      floodlit: opts.floodlit,
      rotation: opts.rotation ?? 0,
      seed: opts.seed ?? `tower${opts.position?.join(",") ?? ""}`,
    };
  }

  prepare(ctx: BuildContext): void {
    const [x, z] = this.options.position;
    reserve(ctx, x, z, this.options.width * 0.9);
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const rng = new Random(o.seed);
    const [x, z] = o.position;
    const w = o.width, d = o.depth ?? o.width;
    const gnd = groundUnder(ctx, x, z, w * 0.5);
    const base = gnd.min - 1, y0 = gnd.max, top = y0 + o.height;
    const f = facade(rng, o.style, y0, o.height, { wall: o.color, glass: o.glass, lit: o.lit, flood: o.floodlit });
    const fp: Footprint =
      o.shape === "circle" ? circleFootprint(w / 2, 48)
      : o.shape === "triangle" ? triangleFootprint(w / 2, 0.3, 10)
      : o.shape === "octagon" ? octagonFootprint(w, 0.22)
      : o.shape === "rounded" ? rectFootprint(w, d, Math.min(w, d) * 0.22, 6)
      : rectFootprint(w, d);
    const rot = THREE.MathUtils.degToRad(o.rotation);
    const twist = THREE.MathUtils.degToRad(o.twist);
    const builder = new MeshBuilder();
    const group = new THREE.Group();
    group.name = "physia.tower";
    const bodyTop = o.crown === "opening" ? top - o.height * 0.12 : top;
    if (o.tiers > 1) {
      // pagoda: each tier shorter and narrower than the one below
      let y = base;
      let total = 0;
      for (let k = 0; k < o.tiers; k++) total += Math.pow(0.86, k);
      for (let k = 0; k < o.tiers; k++) {
        const hk = ((bodyTop - base) * Math.pow(0.86, k)) / total;
        const s0 = 1 - (k / o.tiers) * (1 - o.taper);
        const s1 = s0 - 0.25 / o.tiers;
        builder.loft(fp, [{ y, scale: s0, twist: 0 }, { y: y + hk * 0.82, scale: s0, twist: 0 }, { y: y + hk, scale: s1, twist: 0 }], [x, z], rot, f);
        y += hk;
      }
    } else {
      const steps = Math.max(2, Math.round(o.height / 12));
      const sections: Section[] = [];
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        // gentle curve on the taper, as tall towers narrow faster near the top
        const s = 1 - (1 - o.taper) * Math.pow(t, 1.15);
        sections.push({ y: base + (bodyTop - base) * t, scale: s, twist: twist * t });
      }
      builder.loft(fp, sections, [x, z], rot, f);
    }
    if (o.crown === "opening") {
      // two shoulders and a bridge leave a hole through the crown
      const s = o.taper;
      const tw = w * s, td = d * s;
      const leg = tw * 0.28;
      const hgt = top - bodyTop;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      for (const side of [-1, 1]) {
        const ox = side * (tw / 2 - leg / 2);
        builder.prism(rectFootprint(leg, td), bodyTop, top - hgt * 0.22, [x + ox * cr, z + ox * sr], rot, f);
      }
      builder.prism(rectFootprint(tw, td), top - hgt * 0.22, top, [x, z], rot, f);
    }
    group.add(meshFrom(builder, ctx, "physia.tower.body"));
    if (o.crown === "spire") {
      const h = o.spire ?? o.height * 0.15;
      const mat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.9, roughness: 0.35 });
      const spire = new THREE.Mesh(new THREE.ConeGeometry(Math.max(1.2, w * o.taper * 0.08), h, 12), mat);
      spire.position.set(x, top + h / 2, z);
      spire.castShadow = true;
      group.add(spire);
      group.add(beacon(ctx, x, top + h, z));
    }
    return group;
  }
}

/** A small red aircraft light that only shows after dark. */
export function beacon(ctx: BuildContext, x: number, y: number, z: number, size = 1.6): THREE.Mesh {
  const mat = glowMaterial(ctx, new THREE.Color(0.02, 0.0, 0.0), new THREE.Color(1, 0.06, 0.02), 30);
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), mat);
  m.position.set(x, y, z);
  return m;
}

/**
 * A standard material whose emission switches on at dusk, scaled to the camera's exposure.
 * `bands` > 0 makes horizontal light rings instead of an even glow.
 */
export function glowMaterial(
  ctx: BuildContext,
  color: THREE.Color,
  glow: THREE.Color,
  strength: number,
  opts: { metalness?: number; roughness?: number; bands?: number; day?: number } = {},
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, metalness: opts.metalness ?? 0, roughness: opts.roughness ?? 0.6 });
  const uniforms = { uPxNight: ctx.atmosphereUniforms.uPxNight, uPxEmit: ctx.atmosphereUniforms.uPxEmit, uGlow: { value: glow }, uStrength: { value: strength }, uBands: { value: opts.bands ?? 0 }, uDay: { value: opts.day ?? 0 } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGW;\n#ifndef PX_NIGHT_U\n#define PX_NIGHT_U\nuniform float uPxNight;\nuniform float uPxEmit;\n#endif\nuniform float uStrength, uBands, uDay;\nuniform vec3 uGlow;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float band = uBands > 0.0 ? smoothstep(0.55, 0.95, sin(vGW.y * uBands) * 0.5 + 0.5) : 1.0;
        totalEmissiveRadiance += uGlow * uStrength * uPxEmit * max(uPxNight, uDay) * band;`,
      );
  };
  m.customProgramCacheKey = () => `physia-glow-${opts.bands ? 1 : 0}`;
  return m;
}

// ---------------------------------------------------------------------------------------
export interface RowOptions {
  /** Start and end of the row [x, z]. */
  from: [number, number];
  to: [number, number];
  /** Building depth in metres. Default 30. */
  depth?: number;
  /** Heights [lowest, tallest]. Default [20, 40]. */
  height?: [number, number];
  /** Average frontage per building in metres. Default 35. */
  width?: number;
  style?: FacadeStyle;
  colors?: THREE.ColorRepresentation[];
  /** Warm floodlighting on the fronts at night, 0 to 1. Default 0. */
  floodlit?: number;
  /** Which side of the line the buildings extend to, 1 or -1. Default 1. */
  side?: 1 | -1;
  seed?: string | number;
}

export class Row implements Buildable {
  readonly order = 29;
  constructor(readonly options: RowOptions) {}

  prepare(ctx: BuildContext): void {
    const o = this.options;
    const len = Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]);
    const steps = Math.ceil(len / 40);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      reserve(ctx, o.from[0] + (o.to[0] - o.from[0]) * t, o.from[1] + (o.to[1] - o.from[1]) * t, (o.depth ?? 30) * 0.8);
    }
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const rng = new Random(o.seed ?? "row");
    const [x0, z0] = o.from, [x1, z1] = o.to;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    const side = o.side ?? 1;
    const nx = -uz * side, nz = ux * side;
    const depth = o.depth ?? 30;
    const [hmin, hmax] = o.height ?? [20, 40];
    const rot = Math.atan2(uz, ux);
    const builder = new MeshBuilder();
    let s = 0;
    while (s < len) {
      const w = (o.width ?? 35) * rng.range(0.6, 1.4);
      const mid = s + w / 2;
      const d = depth * rng.range(0.8, 1.1);
      const x = x0 + ux * mid + nx * d / 2, z = z0 + uz * mid + nz * d / 2;
      const gnd = groundUnder(ctx, x, z, Math.min(w, d) * 0.5);
      const h = rng.range(hmin, hmax);
      const f = facade(rng, o.style ?? "stone", gnd.max, h, { wall: o.colors ? rng.pick(o.colors) : undefined, flood: o.floodlit ?? 0 });
      builder.prism(rectFootprint(w - 1, d), gnd.min - 1, gnd.max + h, [x, z], rot, f);
      if (rng.float() < 0.25) {
        // a clock tower or dome drum on some of the grander fronts
        builder.prism(rectFootprint(w * 0.25, w * 0.25), gnd.max + h, gnd.max + h + rng.range(8, 22), [x - nx * d * 0.3, z - nz * d * 0.3], rot, f);
      }
      s += w;
    }
    return meshFrom(builder, ctx, "physia.row");
  }
}

export type { Vec3 };
