/**
 * Plants built as real geometry for the path tracer: conifers grown whorl by
 * whorl with drooping, upturned branch fronds; broadleaf trees as clumps of
 * leaf clusters on a forked trunk; grass and reeds as curved blades.
 * Every plant gets its own size, lean, gaps and color.
 */
import { Soup } from "./builder";

export type Rand = () => number;

export interface ConiferOptions {
  height: number;
  /** Crown radius at the base, as a fraction of height. */
  width?: number;
  /** 0 = far away (few, simple branches), 1 = close (full detail). */
  detail?: number;
  /** Needle color (linear). */
  color: [number, number, number];
  /** Fraction of branches missing, for ragged real-world crowns. */
  gaps?: number;
  dead?: boolean;
}

export function conifer(s: Soup, x: number, y: number, z: number, o: ConiferOptions, rnd: Rand): void {
  const H = o.height;
  const W = (o.width ?? 0.2) * H;
  const detail = o.detail ?? 1;
  const leanX = (rnd() - 0.5) * 0.04 * H, leanZ = (rnd() - 0.5) * 0.04 * H;
  const at = (h: number): [number, number] => [x + leanX * (h / H) ** 2, z + leanZ * (h / H) ** 2];
  // trunk
  const bark: [number, number, number] = o.dead ? [0.2, 0.19, 0.17] : [0.09, 0.07, 0.055];
  const rb = 0.013 * H + 0.05, sides = detail > 0.5 ? 6 : 4;
  const ring = (h: number, r: number) => {
    const [cx, cz] = at(h);
    const out: number[] = [];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      out.push(s.v(cx + Math.cos(a) * r, y + h, cz + Math.sin(a) * r, bark[0], bark[1], bark[2]));
    }
    return out;
  };
  const r0 = ring(-0.3, rb), r1 = ring(H * 0.5, rb * 0.55), tip = s.v(at(H)[0], y + H, at(H)[1], bark[0], bark[1], bark[2]);
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    s.quad(r0[k], r1[k], r1[k1], r0[k1]);
    s.tri(r1[k], tip, r1[k1]);
  }
  const base = H * (0.05 + rnd() * 0.12);
  const spacing = (0.32 + rnd() * 0.12) * (H / 18) * (detail > 0.5 ? 1 : 1.9);
  const segs = detail > 0.5 ? 4 : 2;
  const gaps = o.gaps ?? 0.18;
  const [cr, cg, cb] = o.color;
  for (let h = base; h < H * 0.97; h += spacing * (0.8 + rnd() * 0.4)) {
    const rel = (h - base) / (H - base);
    // spruce/fir profile: widest near the bottom, slight bulge, sharp spire
    const prof = Math.pow(1 - rel, 0.85) * (0.88 + 0.24 * Math.sin(rel * 3.1));
    const n = o.dead ? 2 : detail > 0.5 ? 5 + Math.floor(rnd() * 3) : 4;
    const phase = rnd() * Math.PI * 2;
    for (let b = 0; b < n; b++) {
      if (rnd() < gaps * (o.dead ? 3 : 1) * (0.6 + 0.8 * (1 - rel))) continue;
      const a = phase + (b / n) * Math.PI * 2 + (rnd() - 0.5) * 0.9;
      const L = W * prof * (0.65 + rnd() * 0.6) * (o.dead ? 0.35 : 1) + 0.15;
      const dx = Math.cos(a), dz = Math.sin(a);
      const px = -dz, pz = dx;
      const droop = (0.25 + rnd() * 0.35) * (1 - rel * 0.5);
      const up = 0.18 + rnd() * 0.12;
      const wid = L * (0.42 + rnd() * 0.18);
      const [cx, cz] = at(h);
      // shade: inner and lower needles darker, sunlit tips a touch lighter and yellower
      const shade = 0.75 + 0.35 * rel;
      let prevL = -1, prevC = -1, prevR = -1;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const ox = cx + dx * t * L, oz = cz + dz * t * L;
        const oy = y + h - droop * L * t ** 1.6 + up * L * t ** 4;
        const w = wid * (0.25 + 0.75 * Math.sin(Math.min(1, t * 1.25 + 0.15) * Math.PI)) * (0.7 + rnd() * 0.6);
        const tipK = 1 + 0.35 * t;
        const r = cr * shade * tipK, g = cg * shade * tipK, bl = cb * shade * (1 + 0.1 * t);
        const sag = w * (0.25 + rnd() * 0.2);
        const iL = s.v(ox + px * w, oy - sag, oz + pz * w, r * 0.9, g * 0.9, bl * 0.9);
        const iC = s.v(ox, oy + (o.dead ? 0 : sag * 0.3), oz, r, g, bl);
        const iR = s.v(ox - px * w, oy - sag, oz - pz * w, r * 0.9, g * 0.9, bl * 0.9);
        if (prevC >= 0) {
          s.quad(prevL, iL, iC, prevC);
          s.quad(prevC, iC, iR, prevR);
        }
        prevL = iL; prevC = iC; prevR = iR;
      }
    }
  }
}

export interface BroadleafOptions {
  height: number;
  color: [number, number, number];
  /** White bark birch or aspen. */
  bark?: [number, number, number];
  clusters?: number;
}

export function broadleaf(s: Soup, x: number, y: number, z: number, o: BroadleafOptions, rnd: Rand): void {
  const H = o.height;
  const bark = o.bark ?? [0.55, 0.53, 0.48];
  const lean = [(rnd() - 0.5) * 0.12 * H, (rnd() - 0.5) * 0.12 * H];
  const r = 0.012 * H + 0.04;
  // trunk as a thin 4-sided prism to the crown base
  const tx = x + lean[0], tz = z + lean[1];
  const crownY = H * (0.38 + rnd() * 0.15);
  const quadPrism = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rr: number) => {
    const ids: number[] = [];
    for (const [ax, az] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      ids.push(s.v(x0 + ax * rr, y0, z0 + az * rr, bark[0], bark[1], bark[2]));
      ids.push(s.v(x1 + ax * rr * 0.5, y1, z1 + az * rr * 0.5, bark[0], bark[1], bark[2]));
    }
    for (let k = 0; k < 4; k++) {
      const k1 = (k + 1) % 4;
      s.quad(ids[k * 2], ids[k * 2 + 1], ids[k1 * 2 + 1], ids[k1 * 2]);
    }
  };
  quadPrism(x, y - 0.2, z, tx, y + H * 0.9, tz, r);
  // crown: clusters of leaf quads in an egg-shaped volume
  const cw = H * (0.22 + rnd() * 0.1);
  const n = o.clusters ?? 26;
  for (let c = 0; c < n; c++) {
    const u = rnd(), a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd());
    const cy = y + crownY + u * (H - crownY);
    const prof = Math.sin(Math.PI * Math.min(1, u * 0.95 + 0.08));
    const ccx = tx + Math.cos(a) * rr * cw * prof, ccz = tz + Math.sin(a) * rr * cw * prof;
    const cs = cw * (0.28 + rnd() * 0.22);
    const leaves = 10;
    const shade = 0.7 + 0.5 * u + 0.25 * rr;
    for (let l = 0; l < leaves; l++) {
      const lx = ccx + (rnd() - 0.5) * cs, ly = cy + (rnd() - 0.5) * cs * 0.8, lz = ccz + (rnd() - 0.5) * cs;
      const q = cs * (0.25 + rnd() * 0.15);
      const nx = rnd() - 0.5, ny = rnd() * 0.8 + 0.2, nz = rnd() - 0.5;
      // two edge vectors perpendicular-ish to a random normal
      let ex = ny, ey = -nx, ez = 0;
      const el = Math.hypot(ex, ey, ez) || 1; ex /= el; ey /= el; ez /= el;
      const fx = ny * ez - nz * ey, fy = nz * ex - nx * ez, fz = nx * ey - ny * ex;
      const fl = Math.hypot(fx, fy, fz) || 1;
      const k = shade * (0.85 + rnd() * 0.3);
      const cr = o.color[0] * k, cg = o.color[1] * k, cb = o.color[2] * k;
      const a0 = s.v(lx - ex * q, ly - ey * q, lz - ez * q, cr, cg, cb);
      const a1 = s.v(lx + (fx / fl) * q, ly + (fy / fl) * q, lz + (fz / fl) * q, cr, cg, cb);
      const a2 = s.v(lx + ex * q, ly + ey * q, lz + ez * q, cr, cg, cb);
      const a3 = s.v(lx - (fx / fl) * q, ly - (fy / fl) * q, lz - (fz / fl) * q, cr, cg, cb);
      s.quad(a0, a1, a2, a3);
    }
  }
}

/** One curved grass blade: tapered strip bent by its own weight and the wind. */
export function blade(
  s: Soup, x: number, y: number, z: number, h: number, w: number, dirA: number, bend: number,
  base: [number, number, number], tip: [number, number, number],
): void {
  const dx = Math.cos(dirA), dz = Math.sin(dirA);
  const px = -dz, pz = dx;
  const segs = 3;
  let pl = -1, pr = -1;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const bx = x + dx * bend * h * t * t, bz = z + dz * bend * h * t * t;
    const by = y + h * t * (1 - 0.25 * bend * t);
    const ww = w * (1 - t * 0.92);
    const ao = 0.35 + 0.65 * t;
    const r = (base[0] + (tip[0] - base[0]) * t) * ao, g = (base[1] + (tip[1] - base[1]) * t) * ao, b = (base[2] + (tip[2] - base[2]) * t) * ao;
    const l = s.v(bx + px * ww, by, bz + pz * ww, r, g, b);
    const rr = s.v(bx - px * ww, by, bz - pz * ww, r, g, b);
    if (pl >= 0) s.quad(pl, l, rr, pr);
    pl = l; pr = rr;
  }
}

/** Lumpy stone: a subdivided octahedron pushed out by noise, flattened at the base. */
export function stone(
  s: Soup, x: number, y: number, z: number, size: number, color: [number, number, number], rnd: Rand, detail = 2,
): void {
  // icosphere-ish via subdivided octahedron
  let verts: number[][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  let faces: number[][] = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]];
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const key = a < b ? a + "," + b : b + "," + a;
      let m = cache.get(key);
      if (m === undefined) {
        const p = verts[a].map((v, i) => (v + verts[b][i]) / 2);
        const l = Math.hypot(p[0], p[1], p[2]);
        verts.push(p.map((v) => v / l));
        m = verts.length - 1; cache.set(key, m);
      }
      return m;
    };
    const nf: number[][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      nf.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    faces = nf;
  }
  const sx = 1 + (rnd() - 0.5) * 0.6, sy = 0.5 + rnd() * 0.35, sz = 1 + (rnd() - 0.5) * 0.6;
  const ph = [rnd() * 9, rnd() * 9, rnd() * 9];
  const ids = verts.map(([vx, vy, vz]) => {
    // big lumps, a couple of flat fracture faces, then fine pitting
    let n = 1 + 0.2 * Math.sin(vx * 3.1 + ph[0]) * Math.sin(vy * 2.7 + ph[1]) + 0.12 * Math.sin(vz * 4.3 + ph[2] + vx * 2);
    n += 0.05 * Math.sin(vx * 11 + ph[1] * 3) * Math.sin(vz * 9 + vy * 7 + ph[2]);
    const cut = vx * Math.cos(ph[0]) + vz * Math.sin(ph[0]);
    if (cut > 0.55) n *= 0.55 / cut + (1 - 0.55 / cut) * 0.25;
    const yy = vy < -0.3 ? -0.3 + (vy + 0.3) * 0.2 : vy;
    const k = (0.75 + 0.35 * (0.5 + 0.5 * vy)) * (0.8 + rnd() * 0.4);
    return s.v(x + vx * size * sx * n, y + yy * size * sy * n, z + vz * size * sz * n, color[0] * k, color[1] * k, color[2] * k);
  });
  for (const [a, b, c] of faces) s.tri(ids[a], ids[b], ids[c]);
}
