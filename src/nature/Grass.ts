/**
 * Nature.grass: real blades for the ground near the camera. Each blade is a tapered,
 * curved strip that sways in gusts, glows when the sun is behind it, and darkens toward
 * its base where the clump shades itself. Density is highest where the camera stands and
 * thins with distance, where the ground shader takes over.
 */
import * as THREE from "three";
import { noise } from "../math/noise";
import type { BuildContext, Buildable } from "../core/types";
import { Random } from "../math/random";

export type GrassKind = "dry" | "green" | "meadow";

export interface GrassOptions {
  /** Circle [x, z, radius] in metres to cover. */
  area: [number, number, number];
  /** Blades per square metre where the camera stands. Default 260. */
  density?: number;
  /** Typical blade height in metres. Default 0.45. */
  height?: number;
  /** Colouring: summer-dry California grass, green lawn grass, or a mixed meadow. Default "dry". */
  kind?: GrassKind;
  /** 0 still air, 1 strong wind. Default 0.4. */
  wind?: number;
  /** Where the camera stands, so blades crowd there. Default: the area centre. */
  focus?: [number, number];
  /** Return true where no grass grows (paths, water, rock). */
  avoid?: (x: number, z: number) => boolean;
  /** Most blades to place, before quality scaling. Default 320000. */
  max?: number;
  seed?: string | number;
}

const PALETTES: Record<GrassKind, { base: number[][]; tip: number[] }> = {
  dry: {
    base: [
      [0.42, 0.33, 0.18],
      [0.5, 0.4, 0.22],
      [0.36, 0.31, 0.17],
      [0.29, 0.28, 0.14],
      [0.55, 0.46, 0.27],
    ],
    tip: [0.78, 0.68, 0.47],
  },
  green: {
    base: [
      [0.11, 0.2, 0.05],
      [0.14, 0.24, 0.06],
      [0.09, 0.17, 0.05],
      [0.17, 0.25, 0.08],
    ],
    tip: [0.36, 0.45, 0.18],
  },
  meadow: {
    base: [
      [0.16, 0.22, 0.07],
      [0.3, 0.3, 0.12],
      [0.42, 0.36, 0.18],
      [0.12, 0.19, 0.06],
    ],
    tip: [0.6, 0.58, 0.32],
  },
};

/** One blade, one metre tall and one metre wide at the base, curving toward +z. */
function bladeGeometry(segments = 5): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const h = i / segments;
    const w = 0.5 * Math.pow(1 - h, 0.75);
    const z = 0.35 * h * h;
    if (i < segments) {
      pos.push(-w, h, z, w, h, z);
      uv.push(0, h, 1, h);
    } else {
      pos.push(0, h, z);
      uv.push(0.5, h);
    }
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    if (i < segments - 1) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    else idx.push(a, a + 1, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function tipRatio(p: { base: number[][]; tip: number[] }): THREE.Vector3 {
  const avg = [0, 1, 2].map((i) => p.base.reduce((a, b) => a + b[i], 0) / p.base.length);
  return new THREE.Vector3(p.tip[0] / avg[0], p.tip[1] / avg[1], p.tip[2] / avg[2]);
}

export class Grass implements Buildable {
  readonly order = 22;
  constructor(readonly options: GrassOptions) {}

  build(ctx: BuildContext): THREE.Object3D | null {
    const o = this.options;
    const ground = ctx.ground;
    if (!ground) return null;
    const rnd = new Random(`${o.seed ?? "grass"}`);
    const [cx, cz, radius] = o.area;
    const [fx, fz] = o.focus ?? [cx, cz];
    const height = o.height ?? 0.45;
    const density = (o.density ?? 260) * Math.max(0.3, ctx.quality.vegetationDensity);
    const palette = PALETTES[o.kind ?? "dry"];
    const max = Math.round((o.max ?? 320000) * Math.max(0.3, ctx.quality.vegetationDensity));
    const water = ctx.water;

    // place blades by rejection: probability falls with distance from where the camera stands
    const near = 9;
    const positions: number[] = [];
    const area = Math.PI * radius * radius;
    const tries = Math.min(max * 6, Math.round(area * density));
    const mesh = new THREE.InstancedMesh(bladeGeometry(), undefined as unknown as THREE.Material, Math.min(max, tries));
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const nrm = new THREE.Vector3();
    const tilt = new THREE.Quaternion();
    const yaw = new THREE.Quaternion();
    const color = new THREE.Color();
    const tip = new THREE.Color(...(palette.tip as [number, number, number]));
    // patches a few metres across: greyer, greener or warmer stands, as on a real hillside
    const field = noise(`${o.seed ?? "grass"}-patches`);
    const grey = new THREE.Color(0.3, 0.3, 0.22);
    const green = new THREE.Color(0.2, 0.26, 0.1);
    let count = 0;
    for (let i = 0; i < tries && count < max; i++) {
      const a = rnd.range(0, Math.PI * 2);
      const r = Math.sqrt(rnd.float()) * radius;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const d = Math.hypot(x - fx, z - fz);
      const keep = 1 / (1 + Math.pow(d / near, 1.6));
      if (rnd.float() > keep) continue;
      if (o.avoid?.(x, z)) continue;
      const y = ground.heightAt(x, z);
      let wet = false;
      for (const w of water) if (y < w.level + 0.15) wet = true;
      if (wet) continue;
      ground.normalAt(x, z, nrm);
      if (nrm.y < 0.6) continue;
      // clumps: blades cluster, with bare-ish gaps between tussocks
      const clump = 0.5 + 0.5 * Math.sin(x * 1.7 + Math.sin(z * 1.3) * 2.0) * Math.sin(z * 1.9 + Math.sin(x * 0.9) * 1.6);
      if (rnd.float() > 0.55 + 0.45 * clump) continue;
      // farther blades are wider so the thinner crowd still covers the ground
      const grow = 1 + d / 10;
      // a third of the blades are short, flattened thatch that hides the soil between tussocks
      const thatch = rnd.float() < 0.35;
      // a few seed stalks stand above the rest
      const stalk = !thatch && rnd.float() < 0.05;
      const h = stalk ? height * rnd.range(1.3, 1.9) : thatch ? height * rnd.range(0.12, 0.3) : height * (0.35 + 0.75 * Math.pow(rnd.float(), 1.4)) * (0.7 + 0.6 * clump);
      const w = (stalk ? 0.005 : thatch ? 0.03 + rnd.float() * 0.03 : 0.012 + rnd.float() * 0.012) * grow;
      yaw.setFromAxisAngle(up, rnd.range(0, Math.PI * 2));
      tilt.setFromUnitVectors(up, nrm.clone().lerp(up, 0.6).normalize());
      q.copy(tilt).multiply(yaw);
      // a random lean so blades do not stand like a brush
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), thatch ? rnd.range(0.6, 1.2) : rnd.range(-0.25, 0.5)));
      m4.compose(new THREE.Vector3(x, y - 0.02, z), q, new THREE.Vector3(w, h, h * rnd.range(0.4, 1.3)));
      mesh.setMatrixAt(count, m4);
      const b = palette.base[rnd.int(0, palette.base.length - 1)];
      const v = rnd.range(0.8, 1.15);
      color.setRGB(b[0] * v, b[1] * v, b[2] * v);
      // a few blades are older and paler, a few still green at the base of a clump
      const pg = field.fbm(x / 7, z / 7, 3), pw = field.fbm(x / 4 + 40, z / 4, 2);
      color.lerp(grey, THREE.MathUtils.smoothstep(pg, 0.05, 0.4) * 0.55);
      color.lerp(green, THREE.MathUtils.smoothstep(pw, 0.2, 0.5) * 0.35);
      if (thatch) color.multiplyScalar(0.55);
      else if (stalk) color.lerp(tip, 0.7);
      else if (rnd.float() < 0.12) color.lerp(tip, 0.5);
      mesh.setColorAt(count, color);
      positions.push(x, z);
      count++;
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.name = "physia.grass";

    const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    const uniforms = {
      uGrassTime: { value: 0 },
      uWind: { value: o.wind ?? 0.4 },
      // tips pale relative to each blade's own colour, so dark blades stay dark
      uTip: { value: tipRatio(palette) },
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float uGrassTime, uWind;
          varying float vBladeH;
          varying vec3 vGrassWorld;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vBladeH = uv.y;
          #ifdef USE_INSTANCING
          vec3 gBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          // travelling gusts plus a quick flutter, both growing with height along the blade
          float gust = 0.55 + 0.45 * sin(dot(gBase.xz, vec2(0.11, 0.07)) - uGrassTime * 1.3);
          float flutter = sin(uGrassTime * 6.0 + dot(gBase.xz, vec2(3.1, 2.3))) * 0.25;
          float bend = uWind * uv.y * uv.y * (gust * 0.9 + flutter);
          vec3 worldDisp = vec3(0.8, 0.0, 0.45) * bend * 0.35;
          worldDisp.y = -length(worldDisp.xz) * 0.4;
          transformed += inverse(mat3(instanceMatrix)) * worldDisp;
          #endif`,
        )
        .replace(
          "#include <worldpos_vertex>",
          `#include <worldpos_vertex>
          vGrassWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform vec3 uTip;
          varying float vBladeH;
          varying vec3 vGrassWorld;`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          // the tip dries and pales first; the base sits in the clump's own shade
          diffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb * uTip, vec3(0.9)), smoothstep(0.5, 1.0, vBladeH) * 0.6);
          diffuseColor.rgb *= mix(0.22, 1.0, smoothstep(0.0, 0.75, vBladeH));`,
        )
        .replace(
          "#include <normal_fragment_begin>",
          `#include <normal_fragment_begin>
          // blades scatter light like the turf they form: lean the normal toward the sky
          vec3 gUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(mix(normal, gUp, 0.8));`,
        )
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
          // light through the blade when the sun is behind it
          vec3 gView = normalize(vGrassWorld - cameraPosition);
          float back = pow(max(dot(gView, uPxSunDir), 0.0), 3.0) * smoothstep(0.2, 1.0, vBladeH);
          reflectedLight.directDiffuse += diffuseColor.rgb * uPxSunColor * back * 0.9 * max(uPxSunDir.y + 0.05, 0.0) * 4.0;
          // thin blades pass light: the shaded side still glows a little with the sun's colour
          reflectedLight.directDiffuse += diffuseColor.rgb * uPxSunColor * 0.18 * max(uPxSunDir.y + 0.03, 0.0) * 3.0;
          // a dry blade is matte: no mirror-like sky sheen on its grazing faces
          reflectedLight.indirectSpecular *= 0.2;
          reflectedLight.directSpecular *= 0.5;`,
        );
    };
    material.customProgramCacheKey = () => "physia-grass";
    mesh.material = ctx.atmospheric(material);
    ctx.onFrame((t) => (uniforms.uGrassTime.value = t));
    return mesh;
  }
}
