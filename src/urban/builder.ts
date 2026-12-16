/**
 * Geometry for buildings: footprints lofted upward with taper, twist and setbacks,
 * written into one merged buffer with the per vertex facade attributes.
 */
import * as THREE from "three";
import { FACADE, type FacadeStyle } from "./facade";

export type Footprint = [number, number][];

/** Rectangle with optionally rounded corners, counter clockwise seen from above. */
export function rectFootprint(w: number, d: number, radius = 0, seg = 4): Footprint {
  const hw = w / 2, hd = d / 2;
  const r = Math.min(radius, hw * 0.99, hd * 0.99);
  if (r <= 0) return [[-hw, -hd], [-hw, hd], [hw, hd], [hw, -hd]];
  const out: Footprint = [];
  const corners: [number, number, number][] = [[-hw + r, -hd + r, Math.PI], [-hw + r, hd - r, Math.PI / 2], [hw - r, hd - r, 0], [hw - r, -hd + r, -Math.PI / 2]];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 - (i / seg) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  return out;
}

export function circleFootprint(r: number, seg = 32): Footprint {
  const out: Footprint = [];
  for (let i = 0; i < seg; i++) {
    const a = -(i / seg) * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

/** Equilateral triangle with rounded corners (circumradius r). */
export function triangleFootprint(r: number, round = 0.35, seg = 8): Footprint {
  const out: Footprint = [];
  const rc = r * round;
  for (let k = 0; k < 3; k++) {
    const a = -(k / 3) * Math.PI * 2 + Math.PI / 2;
    const cx = Math.cos(a) * (r - rc * 2), cz = Math.sin(a) * (r - rc * 2);
    for (let i = 0; i <= seg; i++) {
      const t = a + Math.PI / 3 - (i / seg) * ((Math.PI * 2) / 3);
      out.push([cx + Math.cos(t) * rc, cz + Math.sin(t) * rc]);
    }
  }
  return out;
}

/** Square with cut corners. */
export function octagonFootprint(w: number, cut = 0.25): Footprint {
  const h = w / 2, c = w * cut;
  return [[-h, -h + c], [-h, h - c], [-h + c, h], [h - c, h], [h, h - c], [h, -h + c], [h - c, -h], [-h + c, -h]];
}

export interface FacadeInfo {
  seed: number;
  style: FacadeStyle;
  /** Share of rooms with lights on at night. */
  lit: number;
  floorHeight: number;
  bay: number;
  wall: THREE.Color;
  glass: THREE.Color;
  baseY: number;
  height: number;
  flood?: number;
}

export interface Section {
  y: number;
  scale: number;
  /** Rotation in radians. */
  twist: number;
}

export class MeshBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  u: number[] = [];
  bld: number[] = [];
  span: number[] = [];
  wall: number[] = [];
  glass: number[] = [];
  idx: number[] = [];

  private vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, f: FacadeInfo, roof = false): number {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.u.push(u);
    this.bld.push(f.seed, roof ? FACADE.roof : FACADE[f.style], f.lit, f.floorHeight);
    this.span.push(f.baseY, f.height, f.bay, f.flood ?? 0);
    this.wall.push(f.wall.r, f.wall.g, f.wall.b);
    this.glass.push(f.glass.r, f.glass.g, f.glass.b);
    return this.pos.length / 3 - 1;
  }

  /**
   * Lofts a footprint through sections. `at` is the world position of the footprint centre
   * and `rot` its rotation about y. Corners sharper than ~35 degrees get split normals.
   */
  loft(fp: Footprint, sections: Section[], at: [number, number], rot: number, f: FacadeInfo, cap = true): void {
    const m = fp.length;
    // per corner normals: smooth on curves, split on sharp corners
    const edgeN: [number, number][] = [];
    for (let i = 0; i < m; i++) {
      const [x0, z0] = fp[i], [x1, z1] = fp[(i + 1) % m];
      const dx = x1 - x0, dz = z1 - z0;
      const l = Math.hypot(dx, dz) || 1;
      edgeN.push([dz / l, -dx / l]);
    }
    // make normals point outward whatever the winding
    let area = 0;
    for (let i = 0; i < m; i++) area += fp[i][0] * fp[(i + 1) % m][1] - fp[(i + 1) % m][0] * fp[i][1];
    const flip = area > 0 ? 1 : -1;
    for (const e of edgeN) { e[0] *= flip; e[1] *= flip; }

    const cr = Math.cos(rot), sr = Math.sin(rot);
    const place = (x: number, z: number, s: Section): [number, number] => {
      const ct = Math.cos(s.twist), st = Math.sin(s.twist);
      const px = (x * ct - z * st) * s.scale, pz = (x * st + z * ct) * s.scale;
      return [at[0] + px * cr - pz * sr, at[1] + px * sr + pz * cr];
    };
    const turn = (nx: number, nz: number, s: Section): [number, number] => {
      const a = s.twist + rot;
      return [nx * Math.cos(a) - nz * Math.sin(a), nx * Math.sin(a) + nz * Math.cos(a)];
    };

    for (let k = 0; k < sections.length - 1; k++) {
      const s0 = sections[k], s1 = sections[k + 1];
      let u0 = 0, u1 = 0;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const len0 = Math.hypot(fp[j][0] - fp[i][0], fp[j][1] - fp[i][1]) * s0.scale;
        const len1 = Math.hypot(fp[j][0] - fp[i][0], fp[j][1] - fp[i][1]) * s1.scale;
        // normals at both ends of this edge: averaged with the neighbour unless the corner is sharp
        const nPrev = edgeN[(i - 1 + m) % m], nCur = edgeN[i], nNext = edgeN[j];
        const smooth = (a: [number, number], b: [number, number]) => {
          const d = a[0] * b[0] + a[1] * b[1];
          if (d < 0.82) return b;
          const x = a[0] + b[0], z = a[1] + b[1];
          const l = Math.hypot(x, z) || 1;
          return [x / l, z / l] as [number, number];
        };
        const na = smooth(nPrev, nCur), nb = smooth(nNext, nCur);
        const p00 = place(fp[i][0], fp[i][1], s0), p10 = place(fp[j][0], fp[j][1], s0);
        const p01 = place(fp[i][0], fp[i][1], s1), p11 = place(fp[j][0], fp[j][1], s1);
        const na0 = turn(na[0], na[1], s0), nb0 = turn(nb[0], nb[1], s0);
        const na1 = turn(na[0], na[1], s1), nb1 = turn(nb[0], nb[1], s1);
        const a = this.vert(p00[0], s0.y, p00[1], na0[0], 0, na0[1], u0, f);
        const b = this.vert(p10[0], s0.y, p10[1], nb0[0], 0, nb0[1], u0 + len0, f);
        const c = this.vert(p01[0], s1.y, p01[1], na1[0], 0, na1[1], u1, f);
        const d = this.vert(p11[0], s1.y, p11[1], nb1[0], 0, nb1[1], u1 + len1, f);
        this.quad(a, b, c, d, [nCur[0], nCur[1]], p00, p10, s0.y, s1.y);
        u0 += len0;
        u1 += len1;
      }
    }
    if (cap) this.cap(fp, sections[sections.length - 1], place, f);
  }

  private quad(a: number, b: number, c: number, d: number, _n: [number, number], p0: [number, number], p1: [number, number], y0: number, y1: number): void {
    // choose the winding whose face normal points the same way as the stored normal
    const ex = p1[0] - p0[0], ez = p1[1] - p0[1];
    const nx = this.nrm[a * 3], nz = this.nrm[a * 3 + 2];
    // (b - a) x (c - a) with c straight above a gives (ez*dy, 0, -ex*dy)
    const fx = ez * (y1 - y0), fz = -ex * (y1 - y0);
    if (fx * nx + fz * nz >= 0) this.idx.push(a, c, b, b, c, d);
    else this.idx.push(a, b, c, b, d, c);
  }

  private cap(fp: Footprint, s: Section, place: (x: number, z: number, s: Section) => [number, number], f: FacadeInfo): void {
    let cx = 0, cz = 0;
    for (const p of fp) { cx += p[0]; cz += p[1]; }
    cx /= fp.length; cz /= fp.length;
    const c = place(cx, cz, s);
    const ci = this.vert(c[0], s.y, c[1], 0, 1, 0, 0, f, true);
    const ring = fp.map((p) => {
      const q = place(p[0], p[1], s);
      return this.vert(q[0], s.y, q[1], 0, 1, 0, 0, f, true);
    });
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      // upward facing: (a - c) x (b - c) must have positive y
      const ax = this.pos[a * 3] - c[0], az = this.pos[a * 3 + 2] - c[1];
      const bx = this.pos[b * 3] - c[0], bz = this.pos[b * 3 + 2] - c[1];
      const y = az * bx - ax * bz;
      if (y >= 0) this.idx.push(ci, a, b);
      else this.idx.push(ci, b, a);
    }
  }

  /** Straight prism shortcut. */
  prism(fp: Footprint, y0: number, y1: number, at: [number, number], rot: number, f: FacadeInfo): void {
    this.loft(fp, [{ y: y0, scale: 1, twist: 0 }, { y: y1, scale: 1, twist: 0 }], at, rot, f);
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute("aU", new THREE.Float32BufferAttribute(this.u, 1));
    g.setAttribute("aBld", new THREE.Float32BufferAttribute(this.bld, 4));
    g.setAttribute("aSpan", new THREE.Float32BufferAttribute(this.span, 4));
    g.setAttribute("aWall", new THREE.Float32BufferAttribute(this.wall, 3));
    g.setAttribute("aGlass", new THREE.Float32BufferAttribute(this.glass, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
