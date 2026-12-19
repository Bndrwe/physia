import type * as THREE from "three";
import type { QualitySettings } from "./quality";
import type { Random } from "../math/random";
import type { AtmosphereUniforms } from "../atmosphere/fog";

export type Vec3 = [number, number, number];

/** Something on the ground that other objects can stand on. */
export interface Ground {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, target?: THREE.Vector3): THREE.Vector3;
  /** Half size of the ground square in metres. */
  readonly halfSize: number;
}

/** A water body other systems should know about (terrain carves it, trees avoid it). */
export interface WaterFeature {
  center: [number, number];
  radius: number;
  /** Absolute water surface height, resolved once the terrain exists. */
  level: number;
  /** Desired depth in metres at the centre. */
  depth: number;
}

/** Shared state handed to every object while the scene compiles. */
export interface BuildContext {
  quality: QualitySettings;
  random: Random;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Point the opening camera looks at. */
  viewTarget: THREE.Vector3;
  /** Direction towards the sun (unit). */
  sunDirection: THREE.Vector3;
  ground?: Ground;
  water: WaterFeature[];
  /** Registers a callback that runs every frame. */
  onFrame(cb: (time: number, dt: number) => void): void;
  /** Shared uniforms for custom shaders that want the same haze (use FOG_PARS). */
  atmosphereUniforms: AtmosphereUniforms;
  /**
   * True where something solid would clip the camera: within `pad` metres of anywhere
   * the camera goes during its shot, or in the line of sight just in front of it.
   */
  keepClear(x: number, z: number, pad: number): boolean;
  /** Patches a material so it receives Physia's atmosphere (aerial perspective fog). */
  atmospheric<M extends THREE.Material>(material: M): M;
}

/**
 * Anything that can be added to a Scene. Objects compile in two passes: `prepare`
 * lets features register with each other (a lake tells the terrain to carve a basin),
 * then `build` makes the three.js objects.
 */
export interface Buildable {
  /** Lower numbers build first. Terrain 0, water 10, vegetation 20, objects 30. */
  readonly order?: number;
  prepare?(ctx: BuildContext): void;
  build(ctx: BuildContext): THREE.Object3D | null;
}

export function isBuildable(x: unknown): x is Buildable {
  return typeof x === "object" && x !== null && typeof (x as Buildable).build === "function";
}
