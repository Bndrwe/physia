/**
 * Cloud layer: a procedural cumulus/stratocumulus deck on a curved shell a few
 * kilometres up. Density comes from warped noise; light is marched toward the sun
 * through the layer so clouds self shadow, glow at the edges facing the sun and
 * pick up warm undersides at sunset. Far clouds dissolve into the horizon haze.
 */
import * as THREE from "three";
import { GLSL_NOISE } from "../math/glsl";
import type { AtmosphereUniforms } from "./fog";

const VERTEX = /* glsl */ `
varying vec3 vCWorld;
void main() {
  vCWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vCWorld, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vCWorld;
uniform float uCoverage;
uniform float uDensity;
uniform float uTime;
uniform float uScale;
uniform float uHeight;
uniform vec2 uWind;
uniform vec3 uPxSunDir;
uniform vec3 uPxSunColor;
uniform samplerCube uPxSkyCube;
uniform float uPxSkyIntensity;
${GLSL_NOISE}

float cloudField(vec2 p, int octaves) {
  vec2 q = (p + uWind * uTime) * uScale;
  vec2 w = vec2(px_noise(vec3(q * 0.35, 1.7)), px_noise(vec3(q * 0.35 + 5.2, 3.1)));
  q += w * 0.9;
  float big = px_fbm(vec3(q * 0.22 + 11.0, 0.5), 2) * 0.5 + 0.5;
  float base = px_fbm(vec3(q, uTime * 0.004), octaves) * 0.55 + 0.5;
  float cov = clamp(uCoverage + (big - 0.5) * 0.7, 0.0, 1.0);
  float d = clamp((base - (1.0 - cov)) * 2.6, 0.0, 1.0);
  // erode the edges with fine detail so clouds break up into wisps and lumps
  if (octaves > 4 && d > 0.0) {
    float detail = px_fbm(vec3(q * 6.0, uTime * 0.01 + 4.0), 3) * 0.5 + 0.5;
    d = clamp(d - (1.0 - d) * detail * 0.9, 0.0, 1.0);
  }
  return d;
}

float hg(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * mu, 1.5);
}

void main() {
  vec3 dir = normalize(vCWorld - cameraPosition);
  if (dir.y <= 0.0) discard;
  // intersection with a spherical shell around the planet
  float R = 6.36e6;
  float r0 = R + cameraPosition.y;
  float r1 = R + uHeight;
  float b = r0 * dir.y;
  float t = -b + sqrt(b * b - r0 * r0 + r1 * r1);
  vec3 hit = cameraPosition + dir * t;
  float d = cloudField(hit.xz, 6);
  if (d <= 0.002) discard;

  // light reaching this point through the layer, marched toward the sun
  vec2 sxz = uPxSunDir.xz / max(length(uPxSunDir.xz), 1e-4);
  float along = 260.0 / max(uPxSunDir.y + 0.12, 0.05);
  float sh = 0.0;
  for (int i = 1; i <= 5; i++) sh += cloudField(hit.xz + sxz * along * float(i) * 0.5, 3);
  float thick = d * uDensity;
  float light = exp(-sh * uDensity * 0.9);
  float powder = 1.0 - exp(-thick * 5.0);

  float mu = dot(dir, uPxSunDir);
  float phase = mix(hg(mu, 0.65), hg(mu, -0.15), 0.35);
  float sunUp = smoothstep(-0.12, 0.02, uPxSunDir.y);
  vec3 sun = uPxSunColor * 0.75 * light * mix(0.55, 1.0, powder) * phase * sunUp;
  // ambient from the sky dome above and the horizon around
  vec3 skyUp = textureCube(uPxSkyCube, vec3(0.0, 1.0, 0.0)).rgb * uPxSkyIntensity;
  vec3 skyHz = textureCube(uPxSkyCube, normalize(vec3(dir.x, 0.08, dir.z))).rgb * uPxSkyIntensity;
  vec3 amb = skyUp * (1.1 - d * 0.5) + skyHz * 0.35;
  vec3 col = sun + amb;

  float alpha = 1.0 - exp(-thick * 7.0);
  // distant clouds dissolve into the haze along the horizon
  vec3 behind = textureCube(uPxSkyCube, dir).rgb * uPxSkyIntensity;
  float haze = 1.0 - exp(-t / 45000.0);
  col = mix(col, behind, haze);
  alpha *= smoothstep(0.0, 0.035, dir.y) * (1.0 - haze * 0.6);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface CloudOptions {
  coverage: number;
  density: number;
  height?: number;
  /** Size of a typical cloud in metres. */
  size?: number;
  wind?: [number, number];
}

export class CloudLayer {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;

  constructor(atmos: AtmosphereUniforms, opts: CloudOptions) {
    this.material = new THREE.ShaderMaterial({
      name: "physia.clouds",
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uCoverage: { value: opts.coverage },
        uDensity: { value: 0.6 + opts.density * 2.4 },
        uTime: { value: 0 },
        uScale: { value: 1 / (opts.size ?? 2600) },
        uHeight: { value: opts.height ?? 2200 },
        uWind: { value: new THREE.Vector2(...(opts.wind ?? [6, 2])) },
        uPxSunDir: atmos.uPxSunDir,
        uPxSunColor: atmos.uPxSunColor,
        uPxSkyCube: atmos.uPxSkyCube,
        uPxSkyIntensity: atmos.uPxSkyIntensity,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), this.material);
    this.mesh.scale.setScalar(19000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = "physia.clouds";
  }

  update(time: number, camera?: THREE.Camera): void {
    this.material.uniforms.uTime.value = time;
    if (camera) this.mesh.position.set(camera.position.x, 0, camera.position.z);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
