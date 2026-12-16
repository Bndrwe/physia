/**
 * Physia: photoreal 3D made entirely in code.
 * Free and open source (MIT). No models, no textures, no API keys.
 */
export { Scene, type SceneOptions, type CameraOptions, type SceneStats } from "./core/Scene";
export { Geometry } from "./geometry/Geometry";
export { Shape } from "./geometry/Shape";
export { Material, PhysiaMaterial, type MaterialParams } from "./materials/Material";
export { Nature, Terrain, Forest, Lake, Rocks } from "./nature/index";
export type { TerrainOptions, ForestOptions, LakeOptions, RocksOptions } from "./nature/index";
export { Urban, Land, City, Tower, Row, Bridge, Mast } from "./urban/index";
export type { LandOptions, CityOptions, TowerOptions, RowOptions, BridgeOptions, MastOptions } from "./urban/index";
export type { AtmosphereOptions } from "./atmosphere/Atmosphere";
export type { TimeOfDay } from "./atmosphere/sun";
export {
  QUALITY_TIERS,
  AdaptiveController,
  detectTier,
  type QualityTier,
  type QualityOption,
  type QualitySettings,
} from "./core/quality";
export type { Buildable, BuildContext, Ground } from "./core/types";
export const VERSION = "0.1.0";
