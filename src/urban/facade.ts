/**
 * The building facade shader. One material draws every building in a city: curtain wall
 * glass, office bands, apartment walls and old stone fronts, chosen per vertex. Windows,
 * floors and lights come from position, so nothing is modelled or textured. At dusk a
 * random share of rooms switch their lights on, each with its own colour temperature.
 */
import * as THREE from "three";
import { GLSL_BUMP, GLSL_NOISE } from "../math/glsl";
import type { AtmosphereUniforms } from "../atmosphere/fog";

/** Facade styles, stored per vertex. */
export const FACADE = { glass: 0, office: 1, residential: 2, stone: 3, solid: 4, roof: 5 } as const;
export type FacadeStyle = Exclude<keyof typeof FACADE, "roof">;

const VERTEX_PARS = /* glsl */ `
attribute float aU;
attribute vec4 aBld;   // seed, style, lit share, floor height
attribute vec4 aSpan;  // base y, building height, bay width, floodlight
attribute vec3 aWall;  // wall colour (linear)
attribute vec3 aGlass; // glass tint (linear)
varying float vFU;
varying vec4 vFBld;
varying vec4 vFSpan;
varying vec3 vFWall;
varying vec3 vFGlass;
varying vec3 vFWorld;
varying vec3 vFNormal;
`;

const VERTEX_MAIN = /* glsl */ `
  vFU = aU;
  vFBld = aBld;
  vFSpan = aSpan;
  vFWall = aWall;
  vFGlass = aGlass;
  vFWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vFNormal = normalize(mat3(modelMatrix) * objectNormal);
`;

const FRAGMENT_PARS = /* glsl */ `
varying float vFU;
varying vec4 vFBld;
varying vec4 vFSpan;
varying vec3 vFWall;
varying vec3 vFGlass;
varying vec3 vFWorld;
varying vec3 vFNormal;
#ifndef PX_NIGHT_U
#define PX_NIGHT_U
uniform float uPxNight;
uniform float uPxEmit;
#endif
${GLSL_NOISE}
${GLSL_BUMP}

struct PxFacade { vec3 albedo; float rough; float metal; float height; vec3 emit; };

// fraction of a [a, b] window band covered when the pattern is too small to resolve
float px_band(float f, float a, float b, float w) {
  return smoothstep(a - w, a + w, f) - smoothstep(b - w, b + w, f);
}

PxFacade px_facade() {
  PxFacade s;
  float seed = vFBld.x;
  int style = int(vFBld.y + 0.5);
  float litShare = vFBld.z;
  float fh = vFBld.w;
  float baseY = vFSpan.x;
  float bh = vFSpan.y;
  float bay = vFSpan.z;
  float flood = vFSpan.w;
  vec3 n = normalize(vFNormal);
  float v = vFWorld.y - baseY;
  s.albedo = vFWall;
  s.rough = 0.7;
  s.metal = 0.0;
  s.height = 0.0;
  s.emit = vec3(0.0);
  float night = uPxNight;

  if (style == 5 || n.y > 0.7) {
    // flat roofs: gravel, membranes and plant boxes
    vec2 q = vFWorld.xz;
    float g = px_noise(vec3(q * 0.35, seed * 9.0)) * 0.5 + 0.5;
    float box = step(0.82, px_hash12(floor(q / 6.0) + seed * 31.0));
    s.albedo = mix(vec3(0.07, 0.07, 0.068), vec3(0.16, 0.155, 0.15), g) * mix(1.0, 1.5, box);
    s.rough = 0.92;
    s.height = px_noise(vec3(q * 3.0, 1.0)) * 0.01 + box * 0.4;
    s.emit = vec3(1.0, 0.1, 0.05) * night * uPxEmit * 4.0 * step(0.995, px_hash12(floor(q / 3.0) + seed));
    return s;
  }

  vec2 cell = vec2(vFU / bay, v / fh);
  vec2 id = floor(cell);
  vec2 f = fract(cell);
  float r1 = px_hash12(id + seed * 17.0);
  float r2 = px_hash12(id.yx * 1.37 + seed * 3.1);
  // how many cells one pixel covers: fade detail into its average before it shimmers
  vec2 fw = fwidth(cell);
  float blur = clamp(max(fw.x, fw.y) * 1.6 - 0.9, 0.0, 1.0);
  float wx = clamp(fw.x, 0.004, 0.5);
  float wy = clamp(fw.y, 0.004, 0.5);
  bool ground = v < fh * 1.35;

  // window opening per style (glass fraction of the cell)
  float win, avg;
  vec3 frame = vFWall;
  float frameRough = 0.55;
  float frameMetal = 0.0;
  if (style == 0) {
    // unitised curtain wall: tall glass, thin mullions, a slim spandrel at each slab
    win = px_band(f.x, 0.035, 0.965, wx) * px_band(f.y, 0.09, 0.985, wy);
    avg = 0.86;
    frame = vFWall * 0.6;
    frameRough = 0.35;
    frameMetal = 0.8;
  } else if (style == 1) {
    // ribbon windows between precast bands
    win = px_band(f.x, 0.05, 0.95, wx) * px_band(f.y, 0.34, 0.92, wy);
    avg = 0.52;
  } else if (style == 2) {
    // punched windows in a rendered wall, some balconies
    win = px_band(f.x, 0.22, 0.78, wx) * px_band(f.y, 0.28, 0.82, wy);
    avg = 0.3;
    float plaster = px_noise(vec3(vFU * 0.7, v * 0.7, seed)) * 0.06;
    frame = vFWall * (0.95 + plaster) * mix(1.0, 0.82, smoothstep(0.0, 18.0, v) * 0.0 + px_noise(vec3(vFU * 0.05, v * 0.12, seed)) * 0.15 + 0.15);
    frameRough = 0.85;
  } else if (style == 3) {
    // old stone: tall windows, cornice lines, rustication at the base
    win = px_band(f.x, 0.3, 0.7, wx) * px_band(f.y, 0.18, 0.86, wy);
    avg = 0.22;
    float course = smoothstep(0.92, 0.97, fract(v / 0.6)) * (ground ? 1.0 : 0.25);
    frame = vFWall * (0.9 + px_noise(vec3(vFU * 1.3, v * 1.3, seed)) * 0.08 - course * 0.25);
    frameRough = 0.8;
    s.height += course * 0.01 + px_noise(vec3(vFU, v, seed) * 6.0) * 0.002;
  } else {
    win = 0.0;
    avg = 0.0;
    frameRough = 0.6;
  }
  if (ground && style != 4) {
    // shopfronts and lobbies: one tall glazed storey
    float gf = px_band(fract(vFU / max(bay * 2.0, 4.0)), 0.06, 0.94, wx * 0.5) * step(0.35, v) * step(v, fh * 1.25);
    win = max(win * step(fh * 1.35, v), gf);
  }
  win = mix(win, avg, blur);

  // glass: dark, glossy, each pane tilted a hair so reflections break up like real glazing
  vec3 glass = vFGlass * (0.55 + r2 * 0.25);
  float tilt = (f.x - 0.5) * (r1 - 0.5) * 0.08 + (f.y - 0.5) * (r2 - 0.5) * 0.05;
  // rooms behind the glass: some blinds, some lights
  float blinds = step(0.72, r2) * (1.0 - blur);
  // lights: offices light whole floors (cleaners, late teams), homes light a unit at a time
  float on = litShare * (0.25 + 0.75 * night);
  float floorR = mix(px_hash12(vec2(id.y, seed * 13.1)), px_hash12(vec2(floor(id.y / 4.0), seed * 5.3)), 0.6);
  float unitR = px_hash12(vec2(floor(id.x / 3.0), id.y) + seed * 7.7);
  float office = style < 2 ? 1.0 : 0.0;
  float floorOn = step(floorR, on * 0.75);
  float lit = office > 0.5
    ? max(floorOn * step(0.12, r1), step(r1, on * 0.12))
    : step(mix(r1, unitR, 0.7), on * 0.55);
  if (ground) lit = step(0.15, r1);
  float warm = office > 0.5 ? px_hash12(vec2(id.y * 2.3, seed)) : px_hash12(id * 2.3 + seed);
  vec3 lamp = mix(vec3(1.0, 0.6, 0.3), vec3(1.0, 0.8, 0.58), warm);
  if (office > 0.5 && warm > 0.35) lamp = mix(vec3(1.0, 0.9, 0.76), vec3(0.85, 0.92, 1.0), floorR); // office LEDs
  // ceiling fixtures: brighter under the slab, falling off towards the sill
  float room = lit * (0.45 + 0.55 * px_hash12(id + 5.7)) * (0.55 + 0.45 * smoothstep(0.1, 0.95, f.y));
  // averages for when windows (then floors) shrink below a pixel: floors stay as stripes first
  float floorAvg = office > 0.5 ? floorOn * 0.8 + (1.0 - floorOn) * on * 0.1 : step(unitR, on * 0.55) * 0.5;
  float floorBlur = clamp(fw.y * 1.6 - 0.9, 0.0, 1.0);
  float avgLit = mix(floorAvg, on * (office > 0.5 ? 0.75 : 0.35), floorBlur) * 0.6;
  room = mix(room, avgLit, blur);
  vec3 interior = lamp * room * uPxEmit * night * mix(2.6, 1.1, blinds);

  s.albedo = mix(frame, mix(glass, vec3(0.55, 0.52, 0.48), blinds * 0.6), win);
  s.rough = mix(frameRough, mix(0.04 + r2 * 0.04, 0.45, blinds * 0.5), win);
  s.metal = mix(frameMetal, 0.0, win);
  s.height += tilt * win * (1.0 - blur) * bay;
  s.emit = interior * win;

  // floodlit historic fronts: warm light washing up the wall from below
  if (flood > 0.0) {
    // one lamp per bay at the foot of the wall, its beam fanning out as it climbs
    float bx = fract(vFU / bay) - 0.5;
    float spread = 0.12 + v / max(bh, 1.0) * 0.5;
    float beam = exp(-bx * bx / (spread * spread)) * mix(1.0, 0.55, blur);
    float wash = exp(-v / max(bh * 0.7, 1.0)) * beam + 0.15;
    s.emit += vFWall * vec3(1.0, 0.7, 0.38) * wash * flood * night * uPxEmit * 3.5 * (1.0 - win * 0.6);
  }
  // red aircraft lights at the very top of tall buildings
  if (bh > 120.0 && v > bh - 1.5) s.emit += vec3(1.0, 0.05, 0.02) * night * uPxEmit * 12.0 * step(0.8, fract(vFU / 12.0));
  return s;
}
PxFacade pxF;
`;

export function createFacadeMaterial(atmosphere: AtmosphereUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0, name: "physia.facade" });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uPxNight = atmosphere.uPxNight;
    shader.uniforms.uPxEmit = atmosphere.uPxEmit;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_PARS}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAGMENT_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n pxF = px_facade();\n diffuseColor.rgb = pxF.albedo;`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n roughnessFactor = pxF.rough;`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>\n metalnessFactor = pxF.metal;`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n normal = px_perturbNormal(-vViewPosition, normal, pxF.height, 1.0, faceDirection);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n totalEmissiveRadiance += pxF.emit;`);
  };
  m.customProgramCacheKey = () => "physia-facade";
  return m;
}
