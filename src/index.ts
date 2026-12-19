/**
 * Physia: photoreal 3D made entirely in code.
 * Free and open source (MIT). No models, no textures, no API keys.
 */
export { Scene, type SceneOptions, type CameraOptions, type SceneStats } from "./core/Scene";
export { Geometry } from "./geometry/Geometry";
export { noise } from "./math/noise";
export { Shape } from "./geometry/Shape";
export { Material, PhysiaMaterial, type MaterialParams } from "./materials/Material";
export { Nature, Terrain, Forest, Lake, Rocks, Grass } from "./nature/index";
export type { TerrainOptions, ForestOptions, LakeOptions, RocksOptions, GrassOptions } from "./nature/index";
export { type CinemaOptions } from "./render/Cinema";
export { Urban, Land, City, Tower, Row, Bridge, Mast, Promenade, Boat } from "./urban/index";
export type { LandOptions, CityOptions, TowerOptions, RowOptions, BridgeOptions, MastOptions, PromenadeOptions, BoatOptions } from "./urban/index";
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
import { synthesize, toWav } from "./audio/Sound";
export type { SoundOptions } from "./audio/Sound";
/** Stereo sound made from a scene's own motion: wind, water, rain, engines. */
export const Sound = { synthesize, toWav };
/** Path traced stills: physical sky, distance-graded terrain, grown trees, stones, haze and film finish. */
export * as Photo from "./photo/index";
