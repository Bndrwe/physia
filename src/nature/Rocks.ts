/** Nature.rocks: weathered boulders scattered over the ground, half buried like real ones. */
import * as THREE from "three";
import type { BuildContext, Buildable } from "../core/types";
import { Geometry } from "../geometry/Geometry";
import { toBufferGeometry } from "../geometry/Shape";
import { Material, type PhysiaMaterial } from "../materials/Material";
import { Random } from "../math/random";
import { smoothstep } from "../math/noise";
import type { Terrain } from "./Terrain";

export interface RocksOptions {
  /** How many boulders. Default 120. */
  count?: number;
  /** Typical size in metres. Default 2. */
  size?: number;
  /** Limit to a circle [x, z, radius]. */
  area?: [number, number, number];
  material?: PhysiaMaterial;
  seed?: string | number;
}

export class Rocks implements Buildable {
  readonly order = 25;
  constructor(readonly options: RocksOptions = {}) {}

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const rnd = new Random(`${o.seed ?? "rocks"}`);
    const terrain = ctx.ground as Terrain | undefined;
    const size = o.size ?? 2;
    const count = Math.round((o.count ?? 120) * Math.max(0.4, ctx.quality.vegetationDensity));
    const variants = 5;
    const material = ctx.atmospheric((o.material ?? Material.granite().dirt(0.6).scale(0.5)).toThree(ctx.quality.materialOctaves));
    const res = Math.max(24, Math.round(ctx.quality.sdfResolution * 0.5));
    const meshes: THREE.InstancedMesh[] = [];
    const group = new THREE.Group();
    group.name = "physia.rocks";
    for (let v = 0; v < variants; v++) {
      const shape = Geometry.rock(1, `${o.seed ?? "rocks"}:${v}`).weather(0.5);
      const geo = toBufferGeometry(shape.mesh(res));
      const m = new THREE.InstancedMesh(geo, material, count);
      m.count = 0;
      m.castShadow = true;
      m.receiveShadow = true;
      meshes.push(m);
      group.add(m);
    }
    const half = terrain ? terrain.halfSize - 4 : 50;
    const water = ctx.water;
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    let placed = 0;
    for (let tries = 0; placed < count && tries < count * 40; tries++) {
      let x: number, z: number;
      if (o.area) {
        const a = rnd.range(0, Math.PI * 2);
        const r = Math.sqrt(rnd.float()) * o.area[2];
        x = o.area[0] + Math.cos(a) * r;
        z = o.area[1] + Math.sin(a) * r;
      } else {
        x = rnd.range(-half, half);
        z = rnd.range(-half, half);
      }
      const y = terrain ? terrain.heightAt(x, z) : 0;
      const slope = terrain ? terrain.slopeAt(x, z) : 0;
      // boulders gather below steep ground and along shores
      let p = 0.25 + smoothstep(0.15, 0.45, slope) * 0.6;
      for (const w of water) if (y < w.level - 0.8) p = 0;
      if (rnd.float() > p) continue;
      const s = size * Math.pow(rnd.range(0.25, 1), 1.6) * 1.6;
      if (ctx.keepClear(x, z, s + 1.2)) continue;
      e.set(rnd.range(-0.4, 0.4), rnd.range(0, Math.PI * 2), rnd.range(-0.4, 0.4));
      q.setFromEuler(e);
      mtx.compose(new THREE.Vector3(x, y - s * 0.22, z), q, new THREE.Vector3(s, s * rnd.range(0.7, 1), s));
      const m = meshes[rnd.int(0, variants - 1)];
      m.setMatrixAt(m.count++, mtx);
      placed++;
    }
    for (const m of meshes) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    }
    return group;
  }
}
