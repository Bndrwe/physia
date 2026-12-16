import { Land, type LandOptions } from "./Land";
import { City, Tower, Row, type CityOptions, type TowerOptions, type RowOptions } from "./Buildings";
import { Bridge, Mast, type BridgeOptions, type MastOptions } from "./Structures";

/** Cities and structures. Each function returns something you can pass to scene.add(). */
export const Urban = {
  /** Ground for cities: your own height function, sea, street grid and street lights. */
  land: (options?: LandOptions) => new Land(options),
  /** A whole district of generated buildings on the street grid. */
  city: (options?: CityOptions) => new City(options),
  /** One landmark tower: tapered, twisted, tiered, with a spire or an open crown. */
  tower: (options?: TowerOptions) => new Tower(options),
  /** A row of buildings along a line, such as a waterfront. */
  row: (options: RowOptions) => new Row(options),
  /** A suspension bridge between two points. */
  bridge: (options: BridgeOptions) => new Bridge(options),
  /** A broadcast tower with observation spheres. */
  mast: (options?: MastOptions) => new Mast(options),
};

export { Land, City, Tower, Row, Bridge, Mast };
export type { LandOptions, CityOptions, TowerOptions, RowOptions, BridgeOptions, MastOptions };
