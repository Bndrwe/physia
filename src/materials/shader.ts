/**
 * The procedural surface shader that every Physia material shares. Patterns are computed
 * from object space position, so they stick to the object, need no UVs and never tile.
 * The mesher's cavity and edge attributes let wear, dirt and patina land where they would
 * in reality: patina in crevices and on top faces, bright worn metal on edges.
 */
import { GLSL_BUMP, GLSL_NOISE } from "../math/glsl";

export const MATERIAL_VERTEX_PARS = /* glsl */ `
attribute float pxCavity;
attribute float pxEdge;
varying vec3 vPxObj;
varying vec3 vPxObjN;
varying vec3 vPxWorldN;
varying float vPxCavity;
varying float vPxEdge;
`;

export const MATERIAL_VERTEX_MAIN = /* glsl */ `
  vPxObj = position;
  vPxObjN = normal;
  {
    mat3 pxm = mat3(modelMatrix);
    #ifdef USE_INSTANCING
      pxm = pxm * mat3(instanceMatrix);
    #endif
    vPxWorldN = normalize(pxm * normal);
  }
  vPxCavity = pxCavity;
  vPxEdge = pxEdge;
`;

export const MATERIAL_FRAGMENT_PARS = /* glsl */ `
varying vec3 vPxObj;
varying vec3 vPxObjN;
varying vec3 vPxWorldN;
varying float vPxCavity;
varying float vPxEdge;
uniform vec3 uPxBase;
uniform vec3 uPxBase2;
uniform vec3 uPxPatina;
uniform vec3 uPxPatina2;
uniform float uPxScale;
uniform float uPxRough;
uniform float uPxMetal;
uniform float uPxOxid;
uniform float uPxScratch;
uniform float uPxDirt;
uniform float uPxWet;
uniform float uPxWear;
uniform float uPxBump;
uniform float uPxSeed;
${GLSL_NOISE}
${GLSL_BUMP}

struct PxSurface { vec3 albedo; float rough; float metal; float height; };

float px_streaks(vec3 p, float density) {
  // thin random scratches in three directions
  float s = 0.0;
  for (int i = 0; i < 3; i++) {
    float a = float(i) * 2.1 + uPxSeed;
    vec3 q = vec3(cos(a) * p.x + sin(a) * p.z, p.y, -sin(a) * p.x + cos(a) * p.z);
    float lines = px_noise(vec3(q.x * 1.5, q.y * 1.5, q.z * 260.0) + float(i) * 13.0);
    float mask = smoothstep(0.35, 0.8, px_noise(q * 2.3 + float(i) * 7.0) * 0.5 + 0.5 + density * 0.5 - 0.4);
    s = max(s, smoothstep(0.82, 0.97, abs(lines)) * mask);
  }
  return s;
}

PxSurface px_surface() {
  vec3 p = vPxObj * uPxScale + uPxSeed * 7.31;
  vec3 up = normalize(vPxWorldN);
  float cav = clamp(vPxCavity, 0.0, 1.0);
  float edg = clamp(vPxEdge, 0.0, 1.0);
  PxSurface s;
  s.albedo = uPxBase;
  s.rough = uPxRough;
  s.metal = uPxMetal;
  s.height = 0.0;

#if defined(PX_METAL)
  float smudge = px_fbm(p * 1.3, 4);
  s.rough = clamp(uPxRough + smudge * 0.12 + px_noise(p * 40.0) * 0.03, 0.04, 1.0);
  s.albedo *= 1.0 + smudge * 0.06;
  s.height = px_noise(p * 60.0) * 0.00025 + smudge * 0.0015;
  // tarnish: the metal darkens unevenly before it turns
  float tarnish = clamp(uPxOxid * 1.8 * (0.6 + 0.6 * px_fbm(p * 0.9 + 3.0, 4)) + cav * uPxOxid, 0.0, 1.0);
  s.albedo = mix(s.albedo, s.albedo * vec3(0.42, 0.24, 0.15), tarnish * 0.9);
  s.rough = mix(s.rough, 0.46, tarnish * 0.8);
  // patina or rust: crusty, non metallic, collects in crevices and on surfaces facing up
  float crust = px_fbm(p * 2.2 + 11.0, 5) * 0.5 + 0.5;
  float grow = uPxOxid * (0.9 + 0.5 * max(up.y, 0.0)) + cav * 0.8 * uPxOxid - edg * 0.6;
  float patina = smoothstep(0.62, 0.78, crust * 0.55 + grow * 0.75);
  vec3 pcol = mix(uPxPatina, uPxPatina2, smoothstep(0.3, 0.8, px_fbm(p * 4.0 - 5.0, 3) * 0.5 + 0.5));
  // streaks running down from the crust, the way runoff stains metal
  float runs = smoothstep(0.55, 0.9, px_noise(vec3(p.x * 9.0, p.y * 0.6, p.z * 9.0)) * 0.5 + 0.5) * uPxOxid * 0.5;
  patina = max(patina, runs * (1.0 - edg));
  s.albedo = mix(s.albedo, pcol * (0.85 + 0.3 * crust), patina);
  s.metal = mix(s.metal, 0.0, patina);
  s.rough = mix(s.rough, 0.82, patina);
  s.height += patina * 0.02 + px_noise(p * 30.0) * patina * 0.006;
  // worn edges polish back to bare metal
  float wear = smoothstep(0.25, 0.7, edg) * (0.4 + uPxWear);
  s.albedo = mix(s.albedo, uPxBase * 1.08, wear * (1.0 - patina * 0.7));
  s.rough = mix(s.rough, max(uPxRough - 0.1, 0.05), wear * (1.0 - patina));
#elif defined(PX_STONE)
  // PX_STONE_TYPE 0 granite, 1 marble, 2 sandstone, 3 slate, 4 basalt
  float macro = px_fbm(p * 0.35, 4);
  #if PX_STONE_TYPE == 0
    // feldspar and quartz crystals a few millimetres across, with dark mica flecks
    vec3 v = px_voronoi(p * 38.0 + px_noise(p * 12.0) * 0.4);
    float grain = px_hash12(vec2(v.z, 3.1));
    vec3 c = mix(uPxBase, uPxBase2, smoothstep(0.45, 0.65, grain));
    vec3 v2 = px_voronoi(p * 95.0);
    float fleck = step(0.8, px_hash12(vec2(v2.z, 7.7)));
    c = mix(c, vec3(0.05, 0.048, 0.045), fleck * 0.85);
    c = mix(c, vec3(0.7, 0.68, 0.64), step(0.93, grain) * 0.6);
    s.albedo = c * (0.9 + macro * 0.15);
    s.height = px_fbm(p * 6.0, 4) * 0.002 + (v.y - v.x) * 0.0004;
    s.rough = uPxRough + (grain - 0.5) * 0.15;
  #elif PX_STONE_TYPE == 1
    float t = px_fbm(p * 1.1, 6);
    float vein = 1.0 - smoothstep(0.0, 0.06, abs(sin((p.x + p.y * 0.6 + t * 4.0) * 2.4)));
    float vein2 = 1.0 - smoothstep(0.0, 0.025, abs(sin((p.z - p.y * 0.3 + t * 6.0) * 5.3)));
    s.albedo = mix(uPxBase * (0.96 + macro * 0.06), uPxBase2, clamp(vein * 0.8 + vein2 * 0.5, 0.0, 1.0));
    s.height = px_noise(p * 30.0) * 0.0006;
    s.rough = uPxRough + vein * 0.08;
  #elif PX_STONE_TYPE == 2
    float strata = px_fbm(vec3(p.x * 0.3, p.y * 6.0 + px_noise(p * 0.8) * 1.5, p.z * 0.3), 4);
    s.albedo = mix(uPxBase, uPxBase2, smoothstep(-0.3, 0.4, strata)) * (0.92 + px_noise(p * 25.0) * 0.08);
    s.height = strata * 0.01 + px_fbm(p * 14.0, 3) * 0.004;
  #elif PX_STONE_TYPE == 3
    float layers = px_noise(vec3(p.x * 0.4, p.y * 14.0, p.z * 0.4));
    s.albedo = mix(uPxBase, uPxBase2, smoothstep(-0.4, 0.6, layers + macro)) ;
    s.height = layers * 0.006 + px_fbm(p * 8.0, 3) * 0.003;
  #else
    vec3 v = px_voronoi(p * 3.0);
    s.albedo = mix(uPxBase, uPxBase2, px_hash12(vec2(v.z, 1.0)) * 0.5 + macro * 0.3);
    s.height = px_fbm(p * 5.0, 4) * 0.006 - smoothstep(0.05, 0.0, v.y - v.x) * 0.004;
  #endif
  // lichen and moss on stone that faces up (only when dirty or weathered)
  float lichen = smoothstep(0.55, 0.75, px_fbm(p * 1.6 + 4.0, 5) * 0.5 + 0.5 + max(up.y, 0.0) * 0.35 * uPxDirt - (1.0 - uPxDirt) * 0.6);
  s.albedo = mix(s.albedo, vec3(0.22, 0.26, 0.12) * (0.8 + 0.4 * px_noise(p * 20.0)), lichen * 0.85);
  s.rough = clamp(s.rough + lichen * 0.1, 0.05, 1.0);
  s.albedo *= 1.0 - cav * 0.35;
#elif defined(PX_CONCRETE)
  float blot = px_fbm(p * 0.6, 5);
  vec3 v = px_voronoi(p * 22.0);
  float pores = smoothstep(0.12, 0.0, v.x) * step(0.82, px_hash12(vec2(v.z, 9.0)));
  float agg = step(0.9, px_hash12(vec2(v.z, 4.0)));
  s.albedo = uPxBase * (0.86 + blot * 0.22) * (1.0 - pores * 0.5);
  s.albedo = mix(s.albedo, uPxBase2, agg * 0.5);
  float stain = smoothstep(0.5, 0.9, px_noise(vec3(p.x * 3.0, p.y * 0.25, p.z * 3.0)) * 0.5 + 0.5);
  s.albedo *= 1.0 - stain * 0.18;
  s.rough = clamp(uPxRough + blot * 0.08, 0.3, 1.0);
  s.height = px_fbm(p * 9.0, 4) * 0.003 - pores * 0.004;
#elif defined(PX_WOOD)
  vec3 q = p + vec3(px_fbm(p * vec3(0.4, 0.05, 0.4), 3) * 0.6);
  float r = length(q.xz) * 9.0 + px_noise(q * vec3(1.0, 0.08, 1.0)) * 1.5;
  float ring = fract(r);
  float late = smoothstep(0.55, 0.95, ring) * (1.0 - smoothstep(0.95, 1.0, ring));
  float fibre = px_noise(vec3(q.x * 90.0, q.y * 3.0, q.z * 90.0));
  s.albedo = mix(uPxBase, uPxBase2, late * 0.8 + fibre * 0.08);
  s.albedo *= 0.92 + px_noise(vec3(p.x * 2.0, p.y * 0.2, p.z * 2.0)) * 0.1;
  s.rough = uPxRough + late * 0.08 + fibre * 0.04;
  s.height = (late * 0.002 + fibre * 0.0008);
#elif defined(PX_FABRIC)
  float warp = sin(p.x * 420.0) * sin(p.y * 420.0 + sin(p.z * 420.0));
  s.albedo = uPxBase * (0.9 + warp * 0.08 + px_fbm(p * 3.0, 3) * 0.06);
  s.height = warp * 0.0006;
#else
  // plastic, rubber, ceramic, paint
  float v = px_fbm(p * 1.5, 3);
  s.albedo = uPxBase * (0.98 + v * 0.04);
  s.rough = clamp(uPxRough + v * 0.05, 0.02, 1.0);
  s.height = px_noise(p * 80.0) * 0.0004;
#endif

  // scratches
  if (uPxScratch > 0.0) {
    float sc = px_streaks(p, uPxScratch) * uPxScratch;
    s.albedo = mix(s.albedo, s.albedo * (s.metal > 0.5 ? 1.25 : 1.15), sc);
    s.rough = mix(s.rough, s.metal > 0.5 ? s.rough + 0.18 : s.rough + 0.1, sc);
    s.height -= sc * 0.002;
  }
  // grime collects in crevices and low down
  if (uPxDirt > 0.0) {
    float g = clamp(cav * 1.2 + (px_fbm(p * 1.7 + 21.0, 4) * 0.5 + 0.2) * 0.6 - edg * 0.4, 0.0, 1.0) * uPxDirt;
    s.albedo = mix(s.albedo, s.albedo * vec3(0.42, 0.38, 0.33), g);
    s.rough = mix(s.rough, 0.9, g * 0.7);
    s.metal *= 1.0 - g * 0.6;
  }
  // wetness darkens porous surfaces and makes everything glossy
  if (uPxWet > 0.0) {
    float porous = 1.0 - s.metal;
    s.albedo *= mix(1.0, 0.55, uPxWet * porous);
    s.rough = mix(s.rough, 0.06, uPxWet * 0.85);
  }
  s.rough = clamp(s.rough, 0.03, 1.0);
  s.metal = clamp(s.metal, 0.0, 1.0);
  return s;
}
PxSurface pxS;
`;

export const MATERIAL_FRAGMENT_COLOR = /* glsl */ `
  pxS = px_surface();
  diffuseColor.rgb = pxS.albedo;
`;
export const MATERIAL_FRAGMENT_ROUGH = /* glsl */ `
  roughnessFactor = pxS.rough;
`;
export const MATERIAL_FRAGMENT_METAL = /* glsl */ `
  metalnessFactor = pxS.metal;
`;
export const MATERIAL_FRAGMENT_NORMAL = /* glsl */ `
  normal = px_perturbNormal(-vViewPosition, normal, pxS.height, uPxBump, faceDirection);
`;
