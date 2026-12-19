/** Terrain surface shader: grass, forest floor, soil, rock, scree, snow and shoreline, blended by physics. */
import { GLSL_BUMP, GLSL_NOISE } from "../math/glsl";

export const TERRAIN_VERTEX_PARS = /* glsl */ `
attribute float pxFlow;
attribute float pxDeposit;
varying float vTFlow;
varying float vTDeposit;
varying vec3 vTWorld;
varying vec3 vTWorldN;
`;
export const TERRAIN_VERTEX_MAIN = /* glsl */ `
  vTFlow = pxFlow;
  vTDeposit = pxDeposit;
  vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vTWorldN = normalize(mat3(modelMatrix) * objectNormal);
`;

export const TERRAIN_FRAGMENT_PARS = /* glsl */ `
varying float vTFlow;
varying float vTDeposit;
varying vec3 vTWorld;
varying vec3 vTWorldN;
uniform float uTWater;
uniform float uTSnow;
uniform float uTRockSlope;
uniform sampler2D uTForest;
uniform float uTSize;
uniform float uTHasForest;
uniform float uTGrass;
${GLSL_NOISE}
${GLSL_BUMP}
float tH;
float tRough;
vec3 terrainAlbedo() {
  vec3 p = vTWorld;
  vec3 n = normalize(vTWorldN);
  float dist = length(p - cameraPosition);
  float fade = 1.0 - smoothstep(60.0, 400.0, dist);       // fine detail only near the camera
  float slope = 1.0 - n.y;
  float m1 = px_fbm(p * 0.0045, 4);                         // landform scale variation
  float m2 = px_fbm(p * 0.03 + 7.0, 4);                     // meadow patches
  float m3 = px_noise(p * 0.25) * fade;                     // clumps
  float m4 = px_noise(p * 2.7) * (1.0 - smoothstep(10.0, 60.0, dist)); // tufts

  // grass: green with dry, yellowed and dark patches
  vec3 lush = vec3(0.05, 0.09, 0.022);
  vec3 dryG = vec3(0.17, 0.15, 0.065);
  vec3 dark = vec3(0.035, 0.05, 0.02);
  vec3 grass = mix(lush, dryG, smoothstep(-0.2, 0.55, m1 + m2 * 0.6) * uTGrass);
  grass = mix(grass, dark, smoothstep(0.1, 0.6, -m2) * 0.6);
  // scrub, heather and bare patches at the 5 to 30 m scale break up the hillsides
  float scrubN = px_fbm(p * 0.07 + 31.0, 4);
  float scrub = smoothstep(0.05, 0.35, scrubN + m3 * 0.15);
  grass = mix(grass, vec3(0.03, 0.045, 0.02), scrub * 0.75);
  float bare = smoothstep(0.25, 0.5, px_fbm(p * 0.05 - 17.0, 3) - scrubN * 0.3);
  grass = mix(grass, vec3(0.11, 0.09, 0.06), bare * 0.4);
  grass *= 0.8 + m3 * 0.25 + m4 * 0.12;
  float grassH = m4 * 0.006 + m3 * 0.02;

  // forest floor
  vec2 fuv = p.xz / uTSize + 0.5;
  float forest = uTHasForest > 0.5 ? texture2D(uTForest, fuv).r : 0.0;
  vec3 floorC = mix(vec3(0.05, 0.035, 0.02), vec3(0.04, 0.055, 0.02), smoothstep(-0.3, 0.4, m2));
  floorC *= 0.8 + m3 * 0.2;

  // soil where water runs
  vec3 soil = vec3(0.09, 0.065, 0.045) * (0.85 + m3 * 0.2);

  // rock, with strata and lichen
  float strata = px_noise(vec3(p.x * 0.05, p.y * 0.45 + px_fbm(p * 0.03, 3) * 5.0, p.z * 0.05)) * (0.4 + 0.6 * smoothstep(-0.2, 0.5, m1));
  float crack = px_ridged(p * vec3(0.18, 0.35, 0.18), 5);
  vec3 rock = mix(vec3(0.16, 0.15, 0.135), vec3(0.3, 0.285, 0.26), smoothstep(-0.5, 0.6, strata + m1 * 0.6));
  rock *= 0.75 + crack * 0.45;
  rock = mix(rock, vec3(0.2, 0.2, 0.12), smoothstep(0.55, 0.8, px_fbm(p * 0.6 + 3.0, 4) * 0.5 + 0.5) * 0.4);
  float rockH = crack * 0.35 + strata * 0.12 + px_fbm(p * 1.3, 4) * 0.08 * fade;

  // scree and gravel below cliffs
  vec3 scree = vec3(0.24, 0.23, 0.21) * (0.8 + px_noise(p * 3.0) * 0.25 * fade);

  // snow
  vec3 snowC = vec3(0.82, 0.85, 0.9) * (0.96 + m3 * 0.05);

  // shore: wet sand and mud, then lake bed
  float above = p.y - uTWater;
  vec3 mud = vec3(0.1, 0.085, 0.06) * (0.9 + m3 * 0.1);
  vec3 sand = vec3(0.2, 0.17, 0.12) * (0.85 + m3 * 0.2);

  // weights
  float rockW = smoothstep(uTRockSlope - 0.06, uTRockSlope + 0.08, slope + m3 * 0.06 + m1 * 0.05);
  float screeW = clamp(vTDeposit * 1.3, 0.0, 1.0) * smoothstep(0.08, 0.3, slope) * (1.0 - rockW);
  float soilW = smoothstep(0.25, 0.8, vTFlow + m2 * 0.15) * (1.0 - rockW);
  float snowW = smoothstep(uTSnow - 6.0, uTSnow + 6.0, p.y + m1 * 25.0 + m3 * 3.0) * (1.0 - smoothstep(0.5, 0.75, slope));
  float shoreW = 1.0 - smoothstep(0.2, 1.2 + m2 * 0.6, above + m3 * 0.5);

  vec3 c = grass;
  float h = grassH;
  tRough = 0.92;
  c = mix(c, floorC, smoothstep(0.1, 0.6, forest));
  c = mix(c, soil, soilW * 0.8);
  c = mix(c, scree, screeW);
  h = mix(h, px_noise(p * 4.0) * 0.04, screeW);
  c = mix(c, rock, rockW);
  h = mix(h, rockH, rockW);
  tRough = mix(tRough, 0.78, rockW);
  c = mix(c, mix(sand, mud, smoothstep(0.0, 1.0, -above + 0.6)), shoreW);
  tRough = mix(tRough, 0.45, shoreW * smoothstep(1.2, -0.2, above));
  c = mix(c, snowC, snowW);
  h = mix(h, px_fbm(p * 0.4, 3) * 0.05, snowW);
  tRough = mix(tRough, 0.55, snowW);
  // lake bed darkens and greens with depth
  float depth = max(-above, 0.0);
  c *= mix(vec3(1.0), vec3(0.35, 0.45, 0.4), smoothstep(0.0, 4.0, depth));
  tH = h * (0.4 + fade * 0.6);
  return c;
}
`;
