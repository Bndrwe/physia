/**
 * Procedural conifer (pine, spruce, fir). The trunk is a tapered tube; the crown is built
 * from whorls of drooping branches, each carrying crossed foliage sprays. Normals are bent
 * outward from the trunk so the crown shades like a soft volume, and an ambient occlusion
 * term in the vertex colour darkens the inside and the underside.
 */
import * as THREE from "three";
import { Random } from "../math/random";

export interface ConiferShape {
  height: number;
  /** Crown radius at its widest, relative to height. */
  spread: number;
  /** Fraction of the trunk without branches. */
  bareTrunk: number;
  /** How much branches hang down 0..1. */
  droop: number;
  /** Crown profile exponent: 1 cone, <1 rounder, >1 narrower top. */
  profile: number;
}

export const SPECIES: Record<string, ConiferShape> = {
  pine: { height: 18, spread: 0.2, bareTrunk: 0.14, droop: 0.45, profile: 0.9 },
  spruce: { height: 22, spread: 0.17, bareTrunk: 0.06, droop: 0.65, profile: 1.0 },
  fir: { height: 20, spread: 0.15, bareTrunk: 0.08, droop: 0.3, profile: 1.15 },
};

export interface TreeGeometry {
  trunk: THREE.BufferGeometry;
  foliage: THREE.BufferGeometry;
  /** Approximate crown radius at the base of the crown. */
  radius: number;
  height: number;
}

export interface TreeDetail {
  whorls: number;
  branchesPerWhorl: [number, number];
  cardsPerBranch: number;
  trunkSegments: number;
}

export const NEAR_DETAIL: TreeDetail = { whorls: 20, branchesPerWhorl: [6, 8], cardsPerBranch: 3, trunkSegments: 8 };
export const FAR_DETAIL: TreeDetail = { whorls: 11, branchesPerWhorl: [5, 6], cardsPerBranch: 2, trunkSegments: 5 };

export function buildConifer(shape: ConiferShape, detail: TreeDetail, seed: string | number): TreeGeometry {
  const rnd = new Random(seed);
  const H = shape.height;
  const R = H * shape.spread;
  const trunkR = H * 0.017;
  const crownBase = H * shape.bareTrunk;

  // --- trunk -------------------------------------------------------------
  const trunk = new THREE.CylinderGeometry(trunkR * 0.12, trunkR, H, detail.trunkSegments, 6, false);
  trunk.translate(0, H / 2, 0);
  // root flare and a slight lean
  const tp = trunk.getAttribute("position") as THREE.BufferAttribute;
  const lean = rnd.range(-0.015, 0.015);
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const flare = 1 + Math.max(0, 1 - y / (H * 0.05)) * 0.6;
    tp.setX(i, tp.getX(i) * flare + lean * y);
    tp.setZ(i, tp.getZ(i) * flare);
  }
  trunk.computeVertexNormals();
  trunk.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(tp.count * 3).fill(1), 3));

  // --- foliage ----------------------------------------------------------
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const nUp = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  const pushCard = (base: THREE.Vector3, d: THREE.Vector3, len: number, width: number, roll: number, droop: number, t: number) => {
    // card plane spanned by the branch direction and a side vector rolled around it
    side.crossVectors(d, up).normalize();
    nUp.crossVectors(side, d).normalize();
    const s = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(nUp, Math.sin(roll));
    const start = pos.length / 3;
    const steps = 3;
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      // branches sag along their length and lift slightly at the tip
      const sag = droop * len * (f * f * 0.6 - f * f * f * 0.25);
      const cx = base.x + d.x * len * f;
      const cy = base.y + d.y * len * f - sag;
      const cz = base.z + d.z * len * f;
      for (const v of [0, 1]) {
        const o = (v - 0.5) * width * (0.55 + 0.45 * Math.sin(Math.min(1, f * 1.2 + 0.1) * Math.PI));
        const px = cx + s.x * o, py = cy + s.y * o, pz = cz + s.z * o;
        pos.push(px, py, pz);
        uv.push(f, v);
        // volumetric normal: away from the trunk axis, tilted up
        tmp.set(px, 0, pz);
        const radial = tmp.length();
        tmp.normalize().multiplyScalar(0.85);
        tmp.y = 0.55 + (py / H - 0.5) * 0.4;
        tmp.normalize();
        nrm.push(tmp.x, tmp.y, tmp.z);
        const crownR = Math.max(R * Math.pow(Math.max(0, 1 - (py - crownBase) / (H - crownBase)), shape.profile), 0.3);
        const inner = Math.min(1, radial / crownR);
        const ao = (0.28 + 0.72 * Math.pow(inner, 0.8)) * (0.7 + 0.3 * t);
        col.push(ao, ao, ao);
      }
    }
    for (let k = 0; k < steps; k++) {
      const a = start + k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };

  const whorls = detail.whorls;
  for (let w = 0; w < whorls; w++) {
    const t = (w + rnd.range(0.1, 0.9)) / whorls; // 0 at crown base, 1 at top
    const y = crownBase + (H * 0.97 - crownBase) * t;
    const lenMax = R * Math.pow(1 - t, shape.profile) + 0.25;
    const count = rnd.int(detail.branchesPerWhorl[0], detail.branchesPerWhorl[1]);
    const phase = rnd.range(0, Math.PI * 2);
    for (let b = 0; b < count; b++) {
      const az = phase + (b / count) * Math.PI * 2 + rnd.range(-0.3, 0.3);
      const len = lenMax * rnd.range(0.8, 1.15);
      const pitch = -(0.08 + shape.droop * 0.35 * (1 - t)) + rnd.range(-0.08, 0.08);
      dir.set(Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch)).normalize();
      const base = new THREE.Vector3(0, y, 0).addScaledVector(dir, trunkR * (1 - t) * 0.8);
      const width = Math.max(0.5, len * 0.75) * (detail.cardsPerBranch < 3 ? 1.3 : 1);
      for (let c = 0; c < detail.cardsPerBranch; c++) {
        const roll = (c / detail.cardsPerBranch) * Math.PI + rnd.range(-0.25, 0.25);
        pushCard(base, dir, len, width, roll, shape.droop * 0.8, t);
      }
    }
  }
  // leader
  for (let c = 0; c < 2; c++) {
    const base = new THREE.Vector3(0, H * 0.9, 0);
    pushCard(base, new THREE.Vector3(0.02, 1, 0).normalize(), H * 0.1 + 0.6, 0.7, (c * Math.PI) / 2, 0, 1);
  }

  const foliage = new THREE.BufferGeometry();
  foliage.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  foliage.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  foliage.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  foliage.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  foliage.setIndex(idx);
  foliage.computeBoundingSphere();
  return { trunk, foliage, radius: R, height: H };
}
