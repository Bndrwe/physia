/**
 * Urban.promenade: a waterfront walk to stand on. Granite paving that can be rain wet
 * (puddles mirror the skyline and lamps through a real planar reflection, damp stone
 * gives a soft smeared one), a stone parapet over the embankment wall, and iron lamps
 * whose warm pools light the paving at night.
 */
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import type { BuildContext, Buildable } from "../core/types";
import { GLSL_NOISE } from "../math/glsl";
import { Random } from "../math/random";
import { glowMaterial } from "./Buildings";

export interface PromenadeOptions {
  /** The water's edge as points [x, z], in order. */
  path: [number, number][];
  /** Paving width in metres, measured inland from the edge. Default 14. */
  width?: number;
  /** Which side of the path is land: 1 left of the direction of travel, -1 right. Default 1. */
  side?: 1 | -1;
  /** Height of the paving. Default the ground height at the first point. */
  level?: number;
  /** 0 dry .. 1 after heavy rain, with puddles. Default 0. */
  wet?: number;
  /** Distance between lamps in metres, 0 for none. Default 24. */
  lamps?: number;
  /** Parapet height in metres. Default 1.05. */
  wall?: number;
  /** Paving colour (sRGB). Default a warm grey granite. */
  color?: THREE.ColorRepresentation;
  seed?: string | number;
}

const MAX_LAMPS = 64;

/** Walks a polyline and returns evenly spaced points with their direction and land side normal. */
function along(path: [number, number][], side: number, step: number) {
  const out: { x: number; z: number; ux: number; uz: number; nx: number; nz: number }[] = [];
  let carry = step / 2;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let s = carry; s < len; s += step) out.push({ x: ax + ux * s, z: az + uz * s, ux, uz, nx: -uz * side, nz: ux * side });
    carry = step - ((len - carry) % step);
  }
  return out;
}

/** Granite with blocks, joints and mottling, for walls and copings. */
function stoneMaterial(ctx: BuildContext, color: THREE.Color, block: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uBlock = { value: block };
    shader.uniforms.uWaterY = { value: ctx.water[0]?.level ?? 0 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vSW;\nuniform float uBlock, uWaterY;\n${GLSL_NOISE}`)
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec3 sp = vSW / uBlock;
        float run = floor(sp.y * 2.0);
        float u = (sp.x + sp.z) + run * 0.5;
        vec2 cell = vec2(floor(u), run);
        float joint = smoothstep(0.0, 0.03, abs(fract(u) - 0.5) * 2.0 - 0.94) + smoothstep(0.0, 0.05, abs(fract(sp.y * 2.0) - 0.5) * 2.0 - 0.92);
        float tone = 0.85 + 0.3 * px_hash12(cell) + 0.12 * px_noise(vSW * 3.1) + 0.06 * px_noise(vSW * 23.0);
        float grime = smoothstep(0.2, -0.6, vSW.y - uWaterY - 1.5) * 0.35;
        diffuseColor.rgb *= tone * (1.0 - 0.45 * clamp(joint, 0.0, 1.0)) * (1.0 - grime);`,
      );
  };
  m.customProgramCacheKey = () => "physia-stone";
  return m;
}

export class Promenade implements Buildable {
  readonly order = 31;
  constructor(readonly options: PromenadeOptions) {}

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const side = o.side ?? 1;
    const W = o.width ?? 14;
    const wet = o.wet ?? 0;
    const wallH = o.wall ?? 1.05;
    const level = o.level ?? (ctx.ground?.heightAt(o.path[0][0], o.path[0][1]) ?? 0) + 0.05;
    const rnd = new Random(o.seed ?? "promenade");
    const group = new THREE.Group();
    group.name = "physia.promenade";

    // ---- paving: a ribbon in the reflector's local plane (x, -z) ----
    const pos: number[] = [];
    const idx: number[] = [];
    const n = o.path.length;
    for (let i = 0; i < n; i++) {
      const a = o.path[Math.max(0, i - 1)], b = o.path[Math.min(n - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const nx = (-(b[1] - a[1]) / len) * side, nz = ((b[0] - a[0]) / len) * side;
      const [x, z] = o.path[i];
      pos.push(x, -z, 0, x + nx * W, -(z + nz * W), 0);
      if (i < n - 1) {
        const k = i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const lampSpots = (o.lamps ?? 24) > 0 ? along(o.path, side, o.lamps ?? 24) : [];
    const lampPos = Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3(0, -1e4, 0));
    lampSpots.slice(0, MAX_LAMPS).forEach((p, i) => lampPos[i].set(p.x + p.nx * 0.9, level + 4.4, p.z + p.nz * 0.9));

    const paveColor = new THREE.Color(o.color ?? "#8d877d");
    const material = new THREE.MeshStandardMaterial({ color: paveColor, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
    let paving: THREE.Mesh;
    const uniforms: Record<string, THREE.IUniform> = {
      uWet: { value: wet },
      uLamps: { value: lampPos },
      uLampColor: { value: new THREE.Color(1.0, 0.62, 0.32) },
      uPxNight: ctx.atmosphereUniforms.uPxNight,
      uPxEmit: ctx.atmosphereUniforms.uPxEmit,
      tRefl: { value: null },
      uTexMat: { value: new THREE.Matrix4() },
      uReflect: { value: 0 },
    };
    if (wet > 0 && ctx.quality.reflectionScale > 0) {
      const size = new THREE.Vector2();
      ctx.renderer.getDrawingBufferSize(size);
      const scale = ctx.quality.reflectionScale;
      const r = new Reflector(geo, {
        textureWidth: Math.max(256, Math.round(size.x * scale)),
        textureHeight: Math.max(256, Math.round(size.y * scale)),
        clipBias: 0.01,
        multisample: 0,
      });
      const shaderMat = r.material as THREE.ShaderMaterial;
      uniforms.tRefl.value = r.getRenderTarget().texture;
      uniforms.uTexMat.value = shaderMat.uniforms.textureMatrix.value;
      uniforms.uReflect.value = 1;
      shaderMat.dispose();
      r.material = material;
      paving = r;
    } else {
      paving = new THREE.Mesh(geo, material);
    }
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform mat4 uTexMat;\nvarying vec4 vRUV;\nvarying vec3 vPW;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvRUV = uTexMat * vec4(position, 1.0);\nvPW = (modelMatrix * vec4(position, 1.0)).xyz;",
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec4 vRUV;
          varying vec3 vPW;
          uniform sampler2D tRefl;
          uniform float uWet, uReflect;
          uniform vec3 uLamps[${MAX_LAMPS}];
          uniform vec3 uLampColor;
          #ifndef PX_NIGHT_U
          #define PX_NIGHT_U
          uniform float uPxNight;
          uniform float uPxEmit;
          #endif
          ${GLSL_NOISE}
          float pvPuddle;
          float pvDamp;`,
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          // granite slabs, 1.2 x 0.6 m in a running bond, each a little different
          vec2 g = vPW.xz / vec2(1.2, 0.6);
          g.x += floor(g.y) * 0.5;
          vec2 cell = floor(g), f = fract(g);
          float jw = 0.012 / 0.6;
          float joint = 1.0 - smoothstep(0.0, jw, min(min(f.x, 1.0 - f.x) * 0.5, min(f.y, 1.0 - f.y)));
          float slab = 0.82 + 0.3 * px_hash12(cell) + 0.07 * px_noise(vec3(vPW.xz * 9.0, 1.0)) + 0.05 * px_noise(vec3(vPW.xz * 41.0, 2.0));
          // puddles gather in shallow dips; the joints stay wet longest
          float dip = px_noise(vec3(vPW.xz * 0.23, 3.0)) * 0.6 + px_noise(vec3(vPW.xz * 0.9, 4.0)) * 0.3 + px_noise(vec3(vPW.xz * 3.7, 5.0)) * 0.1;
          pvPuddle = smoothstep(0.62 - uWet * 0.55, 0.7 - uWet * 0.55, dip) * step(0.01, uWet);
          pvDamp = clamp(uWet * 1.3 + joint * uWet, 0.0, 1.0);
          diffuseColor.rgb *= slab * (1.0 - 0.5 * joint);
          diffuseColor.rgb *= mix(1.0, 0.42, pvDamp);
          diffuseColor.rgb *= mix(1.0, 0.6, pvPuddle);`,
        )
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
          // warm pools under the lamps
          vec3 pool = vec3(0.0);
          for (int i = 0; i < ${MAX_LAMPS}; i++) {
            vec3 d = uLamps[i] - vPW;
            float r2 = dot(d, d);
            pool += uLampColor * (d.y / sqrt(r2)) / (r2 + 2.0);
          }
          reflectedLight.directDiffuse += diffuseColor.rgb * pool * 26.0 * uPxEmit * uPxNight;`,
        )
        .replace(
          "#include <opaque_fragment>",
          `{
            vec3 V = normalize(cameraPosition - vPW);
            float fres = 0.02 + 0.98 * pow(1.0 - max(V.y, 0.0), 5.0);
            vec2 ruv = vRUV.xy / vRUV.w;
            // ripples in puddles, a wide soft smear on damp stone
            ruv += vec2(px_noise(vec3(vPW.xz * 6.0, 7.0)), px_noise(vec3(vPW.xz * 6.0, 9.0))) * 0.002 * pvPuddle;
            float blur = mix(0.02, 0.0015, pvPuddle);
            vec3 refl = vec3(0.0);
            for (int i = 0; i < 8; i++) {
              float a = float(i) * 2.39996;
              float rr = sqrt((float(i) + 0.5) / 8.0);
              refl += texture2D(tRefl, ruv + vec2(cos(a) * 0.35, sin(a)) * rr * blur).rgb;
            }
            refl /= 8.0;
            float k = fres * mix(pvDamp * 0.45, 1.0, pvPuddle) * uReflect;
            outgoingLight = outgoingLight * (1.0 - k) + refl * k;
          }
          #include <opaque_fragment>`,
        );
    };
    material.customProgramCacheKey = () => "physia-promenade";
    paving.rotation.x = -Math.PI / 2;
    paving.position.y = level;
    paving.receiveShadow = true;
    paving.name = "physia.promenade.paving";
    group.add(paving);

    // ---- parapet and embankment wall along the edge ----
    const granite = stoneMaterial(ctx, new THREE.Color("#8a8175"), 1.6);
    const capMat = stoneMaterial(ctx, new THREE.Color("#968e82"), 1.1);
    const drop = level - (ctx.water[0]?.level ?? 0) + 3;
    for (let i = 0; i < n - 1; i++) {
      const [ax, az] = o.path[i], [bx, bz] = o.path[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      const nx = -uz * side, nz = ux * side;
      const yaw = Math.atan2(-uz, ux);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(len + 0.6, wallH + drop, 0.6), granite);
      wall.position.set((ax + bx) / 2 + nx * 0.3, level + wallH - (wallH + drop) / 2, (az + bz) / 2 + nz * 0.3);
      wall.rotation.y = yaw;
      wall.castShadow = wall.receiveShadow = true;
      group.add(wall);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(len + 0.7, 0.14, 0.78), capMat);
      cap.position.set((ax + bx) / 2 + nx * 0.3, level + wallH + 0.07, (az + bz) / 2 + nz * 0.3);
      cap.rotation.y = yaw;
      cap.castShadow = cap.receiveShadow = true;
      group.add(cap);
    }

    // ---- lamps: black iron posts with a warm lantern ----
    if (lampSpots.length) {
      const iron = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.45, metalness: 0.6 });
      const post = new THREE.CylinderGeometry(0.06, 0.11, 4.2, 10).translate(0, 2.1, 0);
      const base = new THREE.CylinderGeometry(0.2, 0.24, 0.6, 10).translate(0, 0.3, 0);
      const lantern = new THREE.SphereGeometry(0.24, 14, 10);
      const glow = glowMaterial(ctx, new THREE.Color(0.85, 0.8, 0.7), new THREE.Color(1, 0.64, 0.34), 22, { roughness: 0.3 });
      const posts = new THREE.InstancedMesh(post, iron, lampSpots.length);
      const bases = new THREE.InstancedMesh(base, iron, lampSpots.length);
      const lights = new THREE.InstancedMesh(lantern, glow, lampSpots.length);
      const m4 = new THREE.Matrix4();
      lampSpots.forEach((p, i) => {
        const x = p.x + p.nx * 0.9, z = p.z + p.nz * 0.9;
        const lean = rnd.range(-0.008, 0.008);
        m4.makeRotationZ(lean).setPosition(x, level, z);
        posts.setMatrixAt(i, m4);
        bases.setMatrixAt(i, m4);
        m4.makeTranslation(x, level + 4.4, z);
        lights.setMatrixAt(i, m4);
      });
      posts.castShadow = bases.castShadow = true;
      group.add(posts, bases, lights);
    }
    return group;
  }
}
