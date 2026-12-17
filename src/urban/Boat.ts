/**
 * Urban.boat: a river cruise boat that travels a path through scene time, with a lit
 * cabin deck, running lights and a wake. Its position comes from the time alone, so a
 * capture renders the same boat in the same place every run.
 */
import * as THREE from "three";
import type { BuildContext, Buildable } from "../core/types";
import { glowMaterial } from "./Buildings";

export interface BoatOptions {
  /** Route as points [x, z]; the boat loops along it. */
  path: [number, number][];
  /** Speed in metres per second. Default 4. */
  speed?: number;
  /** Hull length in metres. Default 42. */
  length?: number;
  /** Where along the route it starts, in metres. Default 0. */
  offset?: number;
  /** Hull colour (sRGB). Default white. */
  color?: THREE.ColorRepresentation;
  /** Cabin light colour at night (sRGB). Default warm white. */
  lights?: THREE.ColorRepresentation;
}

export class Boat implements Buildable {
  readonly order = 32;
  constructor(readonly options: BoatOptions) {}

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const L = o.length ?? 42;
    const B = L * 0.22;
    const level = ctx.water[0]?.level ?? 0;
    const boat = new THREE.Group();
    boat.name = "physia.boat";

    // hull: a box whose bow is drawn to a point, sitting 1.6 m into the water
    const hullShape = new THREE.Shape();
    hullShape.moveTo(-L / 2, -B / 2);
    hullShape.lineTo(L / 2 - B * 0.9, -B / 2);
    hullShape.quadraticCurveTo(L / 2, -B * 0.3, L / 2, 0);
    hullShape.quadraticCurveTo(L / 2, B * 0.3, L / 2 - B * 0.9, B / 2);
    hullShape.lineTo(-L / 2, B / 2);
    hullShape.lineTo(-L / 2, -B / 2);
    const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 3.4, bevelEnabled: true, bevelSize: 0.25, bevelThickness: 0.25, bevelSegments: 2, curveSegments: 10 });
    hullGeo.rotateX(-Math.PI / 2).translate(0, -1.6, 0);
    const paint = new THREE.MeshStandardMaterial({ color: new THREE.Color(o.color ?? "#e8e4dc"), roughness: 0.45 });
    const hull = new THREE.Mesh(hullGeo, paint);
    hull.castShadow = hull.receiveShadow = true;
    boat.add(hull);

    // two cabin decks with window bands that glow after dusk
    const glass = glowMaterial(ctx, new THREE.Color(0.08, 0.09, 0.1), new THREE.Color(o.lights ?? "#ffd9a8"), 6, { roughness: 0.15, bands: 3.2 });
    for (const [w, h, y, x] of [
      [L * 0.68, 2.6, 1.8 + 1.3, -L * 0.06],
      [L * 0.46, 2.4, 1.8 + 2.6 + 1.2, -L * 0.1],
    ]) {
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(w, h, B * 0.84), glass);
      cabin.position.set(x, y, 0);
      boat.add(cabin);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.25, B * 0.9), paint);
      roof.position.set(x, y + h / 2 + 0.12, 0);
      roof.castShadow = true;
      boat.add(roof);
    }
    // masthead and side lights
    const nav = (c: number[], x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), glowMaterial(ctx, new THREE.Color(0.05, 0.05, 0.05), new THREE.Color(...c), 40));
      m.position.set(x, y, z);
      boat.add(m);
    };
    nav([1, 0.95, 0.85], L * 0.1, 9.2, 0);
    nav([1, 0.05, 0.02], L * 0.2, 4.2, B / 2);
    nav([0.05, 1, 0.2], L * 0.2, 4.2, -B / 2);

    // route by arc length
    const pts = o.path.map(([x, z]) => new THREE.Vector2(x, z));
    const lens = [0];
    for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = lens[lens.length - 1];
    const at = (s: number) => {
      s = ((s % total) + total) % total;
      let i = 1;
      while (i < lens.length - 1 && lens[i] < s) i++;
      const t = (s - lens[i - 1]) / (lens[i] - lens[i - 1]);
      return { p: pts[i - 1].clone().lerp(pts[i], t), d: pts[i].clone().sub(pts[i - 1]).normalize() };
    };
    const speed = o.speed ?? 4;
    ctx.onFrame((time) => {
      const { p, d } = at((o.offset ?? 0) + time * speed);
      boat.position.set(p.x, level + Math.sin(time * 0.9) * 0.05, p.y);
      boat.rotation.set(Math.sin(time * 0.7) * 0.006, Math.atan2(-d.y, d.x), Math.sin(time * 0.5) * 0.008);
    });
    return boat;
  }
}
