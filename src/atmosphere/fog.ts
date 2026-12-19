/**
 * Aerial perspective: height dependent haze whose colour comes from the actual sky in
 * the view direction, plus a forward scattering glow around the sun. Distant hills melt
 * into the sky behind them, which is most of what makes landscapes read as real.
 */
import * as THREE from "three";

export interface AtmosphereUniforms {
  uPxFogDensity: { value: number };
  uPxFogFalloff: { value: number };
  uPxFogBase: { value: number };
  uPxSunDir: { value: THREE.Vector3 };
  uPxSunColor: { value: THREE.Color };
  uPxSkyCube: { value: THREE.Texture | null };
  uPxSkyIntensity: { value: number };
  uPxFogEnabled: { value: number };
  /** Clear air extinction per metre near the ground (thins out over about a kilometre). */
  uPxAirDensity: { value: number };
  /** 0 in daylight, rising to 1 once the sun is well below the horizon (city lights). */
  uPxNight: { value: number };
  /** Radiance the camera exposes like a sunlit white wall; artificial lights scale from it. */
  uPxEmit: { value: number };
}

export function createAtmosphereUniforms(): AtmosphereUniforms {
  return {
    uPxFogDensity: { value: 0.0008 },
    uPxFogFalloff: { value: 1 / 70 },
    uPxFogBase: { value: 0 },
    uPxSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uPxSunColor: { value: new THREE.Color(1, 1, 1) },
    uPxSkyCube: { value: null },
    uPxSkyIntensity: { value: 1 },
    uPxFogEnabled: { value: 0 },
    uPxAirDensity: { value: 0.00012 },
    uPxNight: { value: 0 },
    uPxEmit: { value: 1 },
  };
}

export const FOG_PARS = /* glsl */ `
uniform float uPxFogDensity;
uniform float uPxFogFalloff;
uniform float uPxFogBase;
uniform vec3 uPxSunDir;
uniform vec3 uPxSunColor;
uniform samplerCube uPxSkyCube;
uniform float uPxSkyIntensity;
uniform float uPxFogEnabled;
uniform float uPxAirDensity;
#ifndef PX_NIGHT_U
#define PX_NIGHT_U
uniform float uPxNight;
uniform float uPxEmit;
#endif

vec3 px_applyAtmosphere(vec3 color, vec3 worldPos) {
  if (uPxFogEnabled < 0.5) return color;
  vec3 ray = worldPos - cameraPosition;
  float dist = length(ray);
  vec3 dir = ray / max(dist, 1e-4);
  float b = uPxFogFalloff;
  float h0 = cameraPosition.y - uPxFogBase;
  float h1 = worldPos.y - uPxFogBase;
  float dh = h1 - h0;
  // Integral of a * exp(-b h) along the ray.
  float odFog = uPxFogDensity * exp(-b * h0) * dist * (abs(dh) > 0.01 ? (1.0 - exp(-b * dh)) / (b * dh) : 1.0);
  // thin, deep layer of ordinary air: what turns distant ranges blue and soft
  float hAvg = max(0.5 * (h0 + h1), 0.0);
  float odAir = uPxAirDensity * dist * exp(-hAvg / 1200.0);
  vec3 extAir = exp(-odAir * vec3(0.85, 1.0, 1.25));
  // ground fog drifts in banks rather than lying as one even sheet
  vec2 fp = mix(cameraPosition.xz, worldPos.xz, 0.7);
  odFog *= 0.65 + 0.35 * sin(fp.x * 0.0031 + sin(fp.y * 0.0023) * 2.0) + 0.25 * sin(fp.y * 0.0047 + sin(fp.x * 0.0017) * 1.7) + 0.1 * sin((fp.x + fp.y) * 0.011);
  float extFog = exp(-max(odFog, 0.0));
  // Sky colour just above the horizon in this direction.
  vec3 skyDir = normalize(vec3(dir.x, max(dir.y, 0.0) * 0.6 + 0.04, dir.z));
  // blurred sky colour; the sun's own halo is handled by the phase term below, not the lookup
  vec3 sky = textureCubeLodEXT(uPxSkyCube, skyDir, 4.0).rgb;
  vec3 skyZenith = textureCubeLodEXT(uPxSkyCube, vec3(0.0, 1.0, 0.0), 4.0).rgb;
  float lumSky = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  float lumCap = dot(skyZenith, vec3(0.2126, 0.7152, 0.0722)) * 2.5 + 1e-4;
  sky *= min(1.0, lumCap / max(lumSky, 1e-4)) * uPxSkyIntensity;
  float mu = dot(dir, uPxSunDir);
  float g = 0.8;
  float mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.0796;
  float day = smoothstep(-0.1, 0.05, uPxSunDir.y);
  vec3 inscatter = sky + uPxSunColor * mie * 0.14 * day;
  // ground fog is a cloud: white, lit from above by the sun as well as by the sky
  vec3 fogLight = sky * 0.7 + uPxSunColor * (0.75 * clamp(uPxSunDir.y * 3.0 + 0.1, 0.0, 1.0) + mie * 0.3) * day;
  color = mix(fogLight, color, extFog);
  return color * extAir + inscatter * (1.0 - extAir);
}
`;

const VERTEX_DECL = /* glsl */ `varying vec3 vPxWorld;\n`;
const VERTEX_BODY = /* glsl */ `
  {
    vec4 pxw = vec4(transformed, 1.0);
    #ifdef USE_BATCHING
      pxw = batchingMatrix * pxw;
    #endif
    #ifdef USE_INSTANCING
      pxw = instanceMatrix * pxw;
    #endif
    vPxWorld = (modelMatrix * pxw).xyz;
  }
`;

/**
 * Patches a built in three.js material (MeshStandardMaterial and friends) in place.
 * Chains any onBeforeCompile already set.
 */
export function patchMaterialWithAtmosphere(material: THREE.Material, uniforms: AtmosphereUniforms): void {
  const m = material as THREE.Material & { __pxAtmos?: boolean };
  if (m.__pxAtmos || (material as THREE.ShaderMaterial).isShaderMaterial) return;
  m.__pxAtmos = true;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_DECL}`)
      .replace("#include <project_vertex>", `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vPxWorld;\n${FOG_PARS}`)
      .replace("#include <fog_fragment>", `#include <fog_fragment>\n gl_FragColor.rgb = px_applyAtmosphere(gl_FragColor.rgb, vPxWorld);`);
  };
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${prevKey.call(material)}|pxatmos`;
  material.needsUpdate = true;
}
