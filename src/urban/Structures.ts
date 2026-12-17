/**
 * Engineered structures: suspension bridges and broadcast towers. Built from simple
 * solids and curves that follow the real engineering (parabolic main cables, vertical
 * hangers, portal frames), so they read right from a kilometre away.
 */
import * as THREE from "three";
import type { BuildContext, Buildable } from "../core/types";
import { Land } from "./Land";
import { beacon, glowMaterial, reserve } from "./Buildings";

export interface BridgeOptions {
  /** Ends of the bridge [x, z]. */
  from: [number, number];
  to: [number, number];
  /** Road height above sea level in metres. Default 67. */
  deck?: number;
  /** Tower height above sea level. Default 227. */
  towerHeight?: number;
  /** Where the two towers stand, as fractions of the length. Default [0.22, 0.78]. */
  towers?: [number, number];
  /** Deck width in metres. Default 27. */
  width?: number;
  /** Paint colour (sRGB). Default International Orange. */
  color?: THREE.ColorRepresentation;
  /** Cable sag at mid span above the deck, in metres. Default 4. */
  sag?: number;
}

export class Bridge implements Buildable {
  readonly order = 27;
  readonly options: Required<BridgeOptions>;

  constructor(opts: BridgeOptions) {
    this.options = {
      from: opts.from,
      to: opts.to,
      deck: opts.deck ?? 67,
      towerHeight: opts.towerHeight ?? 227,
      towers: opts.towers ?? [0.22, 0.78],
      width: opts.width ?? 27,
      color: opts.color ?? "#c0362c",
      sag: opts.sag ?? 4,
    };
  }

  prepare(ctx: BuildContext): void {
    const o = this.options;
    for (const t of [0, 0.05, 0.95, 1]) reserve(ctx, o.from[0] + (o.to[0] - o.from[0]) * t, o.from[1] + (o.to[1] - o.from[1]) * t, 60);
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const group = new THREE.Group();
    group.name = "physia.bridge";
    const [x0, z0] = o.from, [x1, z1] = o.to;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    const nx = -uz, nz = ux;
    const at = (t: number, side: number, y: number) => new THREE.Vector3(x0 + ux * len * t + nx * side, y, z0 + uz * len * t + nz * side);
    const yaw = Math.atan2(-uz, ux);
    const sea = ctx.ground instanceof Land ? Math.max(ctx.ground.seaLevel, -1e3) : 0;
    const base = (t: number) => {
      const p = at(t, 0, 0);
      return Math.min(ctx.ground?.heightAt(p.x, p.z) ?? 0, sea) - 4;
    };

    const paint = new THREE.Color(o.color);
    const steel = new THREE.MeshStandardMaterial({ color: paint, roughness: 0.75, metalness: 0, name: "physia.bridge.paint" });
    const towerMat = glowMaterial(ctx, paint, new THREE.Color(1, 0.45, 0.25), 0.9, { roughness: 0.75, metalness: 0 });
    const road = new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.85 });
    const flute = new THREE.MeshStandardMaterial({ color: paint.clone().multiplyScalar(0.42), roughness: 0.8, name: "physia.bridge.flute" });
    const concrete = new THREE.MeshStandardMaterial({ color: 0x8e8a83, roughness: 0.9 });
    const W = o.width;
    const deckY = sea + o.deck;
    const topY = sea + o.towerHeight;

    // deck: a stiffening truss under the roadway
    const deckGeo = new THREE.BoxGeometry(len, 7.6, W);
    const deck = new THREE.Mesh(deckGeo, steel);
    deck.position.copy(at(0.5, 0, deckY - 3.8));
    deck.rotation.y = yaw;
    deck.castShadow = deck.receiveShadow = true;
    group.add(deck);
    const roadway = new THREE.Mesh(new THREE.BoxGeometry(len, 0.4, W - 2), road);
    roadway.position.copy(at(0.5, 0, deckY + 0.2));
    roadway.rotation.y = yaw;
    group.add(roadway);
    // truss bays: dark verticals that read as the open lattice from a distance
    const bays = Math.floor(len / 7.6);
    const bayGeo = new THREE.BoxGeometry(0.5, 7.2, W + 0.2);
    const bayMat = new THREE.MeshStandardMaterial({ color: paint.clone().multiplyScalar(0.45), roughness: 0.7 });
    const bayMesh = new THREE.InstancedMesh(bayGeo, bayMat, bays);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < bays; i++) bayMesh.setMatrixAt(i, m4.compose(at((i + 0.5) / bays, 0, deckY - 3.8), q, one));
    group.add(bayMesh);

    // towers: two legs stepping in with height, joined by portal struts
    for (const t of o.towers) {
      const b = base(t);
      const pier = new THREE.Mesh(new THREE.BoxGeometry(48, Math.max(8, sea - b + 10), W + 26), concrete);
      pier.position.copy(at(t, 0, (b + sea + 10) / 2));
      pier.rotation.y = yaw;
      group.add(pier);
      const legH = topY - (sea + 10);
      for (const side of [-1, 1]) {
        let y = sea + 10;
        const steps = 4;
        for (let k = 0; k < steps; k++) {
          const h = legH / steps;
          const s = 1 - k * 0.12;
          const leg = new THREE.Mesh(new THREE.BoxGeometry(16 * s, h, 10 * s), towerMat);
          leg.position.copy(at(t, side * (W / 2 + 4), y + h / 2));
          leg.rotation.y = yaw;
          leg.castShadow = leg.receiveShadow = true;
          group.add(leg);
          // recessed vertical fluting on every face, the towers' strongest detail up close
          for (const off of [-0.27, 0.27]) {
            const f = new THREE.Mesh(new THREE.BoxGeometry(16 * s + 0.3, h * 0.9, 0.9 * s), flute);
            f.position.copy(at(t, side * (W / 2 + 4) + off * 10 * s, y + h / 2));
            f.rotation.y = yaw;
            group.add(f);
          }
          for (const off of [-0.3, 0, 0.3]) {
            const f = new THREE.Mesh(new THREE.BoxGeometry(1.1 * s, h * 0.9, 10 * s + 0.3), flute);
            f.position.copy(at(t + (off * 16 * s) / len, side * (W / 2 + 4), y + h / 2));
            f.rotation.y = yaw;
            group.add(f);
          }
          y += h;
        }
        group.add(beacon(ctx, at(t, side * (W / 2 + 4), topY + 2).x, topY + 2, at(t, side * (W / 2 + 4), 0).z, 1.4));
      }
      const struts = [deckY - 12, deckY + (topY - deckY) * 0.36, deckY + (topY - deckY) * 0.62, deckY + (topY - deckY) * 0.84, topY - 4];
      for (const sy of struts) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(8, 9, W + 6), towerMat);
        strut.position.copy(at(t, 0, sy));
        strut.rotation.y = yaw;
        strut.castShadow = true;
        group.add(strut);
      }
    }

    // anchorages at both ends
    for (const t of [0, 1]) {
      const b = Math.max(base(t), sea);
      const a = new THREE.Mesh(new THREE.BoxGeometry(60, deckY - b + 8, W + 30), concrete);
      a.position.copy(at(t, 0, (deckY + b) / 2 - 2));
      a.rotation.y = yaw;
      a.receiveShadow = true;
      group.add(a);
    }

    // main cables: parabolas between the towers, straight backstays to the anchorages
    const [ta, tb] = o.towers;
    const cableY = (t: number) => {
      if (t < ta) return THREE.MathUtils.lerp(deckY + 2, topY, Math.pow(t / ta, 1.15));
      if (t > tb) return THREE.MathUtils.lerp(deckY + 2, topY, Math.pow((1 - t) / (1 - tb), 1.15));
      const s = (t - ta) / (tb - ta) - 0.5;
      return deckY + o.sag + (topY - deckY - o.sag) * 4 * s * s;
    };
    const hangerPts: number[] = [];
    for (const side of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 160; i++) {
        const t = i / 160;
        pts.push(at(t, side * (W / 2 + 4), cableY(t)));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 400, 1.1, 6, false), steel);
      cable.castShadow = true;
      group.add(cable);
      // vertical hangers every 15 m
      const nH = Math.floor(len / 15);
      for (let i = 1; i < nH; i++) {
        const t = i / nH;
        const top = cableY(t);
        if (top - deckY < 1.5) continue;
        if (Math.abs(t - ta) < 0.006 || Math.abs(t - tb) < 0.006) continue;
        const p0 = at(t, side * (W / 2 + 4), top), p1 = at(t, side * (W / 2 + 4), deckY);
        hangerPts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      }
    }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute("position", new THREE.Float32BufferAttribute(hangerPts, 3));
    const hangers = new THREE.LineSegments(hg, new THREE.LineBasicMaterial({ color: paint.clone().multiplyScalar(0.55), transparent: true, opacity: 0.7 }));
    group.add(hangers);

    // road lights along the deck (lit after dusk)
    const lampMat = glowMaterial(ctx, new THREE.Color(0.05, 0.05, 0.05), new THREE.Color(1, 0.62, 0.3), 14);
    const nL = Math.floor(len / 30);
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.7, 6, 4), lampMat, nL * 2);
    let k = 0;
    for (let i = 0; i < nL; i++) for (const side of [-1, 1]) lamps.setMatrixAt(k++, m4.compose(at((i + 0.5) / nL, side * (W / 2 - 1), deckY + 9), q, one));
    group.add(lamps);
    return group;
  }
}

export interface MastOptions {
  /** Where it stands [x, z]. */
  position?: [number, number];
  /** Total height including the antenna. Default 468. */
  height?: number;
  /** Spheres along the shaft: height (fraction) and radius in metres. */
  pods?: { at: number; radius: number }[];
  /** Number of splayed legs. Default 3. */
  legs?: number;
  /** Pod colour (sRGB). Default a deep rose. */
  color?: THREE.ColorRepresentation;
  /** Colour the pods glow at night (sRGB). */
  glow?: THREE.ColorRepresentation;
}

/** A broadcast tower: a shaft on splayed legs carrying observation spheres. */
export class Mast implements Buildable {
  readonly order = 28;
  readonly options: Required<MastOptions>;

  constructor(opts: MastOptions = {}) {
    this.options = {
      position: opts.position ?? [0, 0],
      height: opts.height ?? 468,
      pods: opts.pods ?? [{ at: 0.2, radius: 25 }, { at: 0.56, radius: 22 }, { at: 0.75, radius: 8 }],
      legs: opts.legs ?? 3,
      color: opts.color ?? "#b5426a",
      glow: opts.glow ?? "#ff4fa0",
    };
  }

  prepare(ctx: BuildContext): void {
    reserve(ctx, this.options.position[0], this.options.position[1], 70);
  }

  build(ctx: BuildContext): THREE.Object3D {
    const o = this.options;
    const [x, z] = o.position;
    const g0 = ctx.ground?.heightAt(x, z) ?? 0;
    const H = o.height;
    const group = new THREE.Group();
    group.name = "physia.mast";
    const concrete = new THREE.MeshStandardMaterial({ color: 0xc9c4bc, roughness: 0.75 });
    const shaftGlow = glowMaterial(ctx, new THREE.Color(0xc9c4bc), new THREE.Color(0.7, 0.55, 1.0), 0.35, { roughness: 0.75, bands: 0.45 });
    const podMat = glowMaterial(ctx, new THREE.Color(o.color), new THREE.Color(o.glow), 1.4, { metalness: 0.55, roughness: 0.28 });
    const topPod = o.pods.reduce((a, b) => (b.at > a.at ? b : a), o.pods[0]);
    const shaftTop = topPod.at * H;
    // three columns rising to the upper sphere
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, shaftTop, 20), shaftGlow);
      col.position.set(x + Math.cos(a) * 7, g0 + shaftTop / 2, z + Math.sin(a) * 7);
      col.castShadow = true;
      group.add(col);
    }
    // splayed legs
    const lowPod = o.pods.reduce((a, b) => (b.at < a.at ? b : a), o.pods[0]);
    for (let i = 0; i < o.legs; i++) {
      const a = (i / o.legs) * Math.PI * 2 + Math.PI / 6;
      const foot = new THREE.Vector3(x + Math.cos(a) * 55, g0, z + Math.sin(a) * 55);
      const head = new THREE.Vector3(x + Math.cos(a) * 9, g0 + lowPod.at * H, z + Math.sin(a) * 9);
      const len = foot.distanceTo(head);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.5, len, 16), concrete);
      leg.position.copy(foot).add(head).multiplyScalar(0.5);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), head.clone().sub(foot).normalize());
      leg.castShadow = true;
      group.add(leg);
    }
    for (const p of o.pods) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 48, 32), podMat);
      s.position.set(x, g0 + p.at * H, z);
      s.castShadow = true;
      group.add(s);
    }
    // a string of small spheres between the big ones
    for (let i = 1; i <= 5; i++) {
      const y = THREE.MathUtils.lerp(lowPod.at * H + lowPod.radius + 18, shaftTop - topPod.radius - 18, i / 6);
      const s = new THREE.Mesh(new THREE.SphereGeometry(5.5, 24, 16), podMat);
      s.position.set(x + (i % 2 ? 9 : -9), g0 + y, z);
      group.add(s);
    }
    // upper shaft and antenna
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(3, 5, H * 0.17, 16), concrete);
    upper.position.set(x, g0 + shaftTop + H * 0.085, z);
    group.add(upper);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 2.2, H - shaftTop - H * 0.17, 8), new THREE.MeshStandardMaterial({ color: 0xb0b0b0, metalness: 0.8, roughness: 0.4 }));
    ant.position.set(x, g0 + shaftTop + H * 0.17 + (H - shaftTop - H * 0.17) / 2, z);
    group.add(ant);
    group.add(beacon(ctx, x, g0 + H, z, 1.8));
    return group;
  }
}
