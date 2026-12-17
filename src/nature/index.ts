import { Terrain, type TerrainOptions } from "./Terrain";
import { Forest, type ForestOptions } from "./Forest";
import { Lake, type LakeOptions } from "./Lake";
import { Rocks, type RocksOptions } from "./Rocks";
import { Grass, type GrassOptions } from "./Grass";

/** Natural environments. Each function returns something you can pass to scene.add(). */
export const Nature = {
  /** Eroded landscape with mountains out to the horizon. */
  terrain: (options?: TerrainOptions) => new Terrain(options),
  /** Procedural conifers placed where trees grow. Needs a terrain in the scene. */
  forest: (options?: ForestOptions) => new Forest(options),
  /** Reflective lake; the terrain carves its basin. */
  lake: (options?: LakeOptions) => new Lake(options),
  /** Weathered boulders. */
  rocks: (options?: RocksOptions) => new Rocks(options),
  /** Real grass blades for the ground near the camera, swaying in the wind. */
  grass: (options: GrassOptions) => new Grass(options),
};

export { Terrain, Forest, Lake, Rocks, Grass };
export type { TerrainOptions, ForestOptions, LakeOptions, RocksOptions, GrassOptions };
