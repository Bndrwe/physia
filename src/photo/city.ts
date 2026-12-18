/**
 * City pieces for the path tracer: facade textures drawn in code (curtain
 * wall glass, punched stone, residential, stucco) with per-window variety
 * and optional lit interiors, and shape builders for buildings, lofted
 * towers, spheres, tubes and beams. Everything is plain geometry with UVs in
 * metres, so one facade texture tiles across any building without stretching.
 */
import * as THREE from "three";
import { Soup } from "./builder";

type RGB = [number, number, number];
type V3 = [number, number, number];

/** Triangle soup with UVs. */
export class UVSoup extends Soup {
  uv: number[] = [];
  private cu = 0;
  private cv = 0;
  v(x: number, y: number, z: number, r: number, g: number, b: number): number {
    this.uv.push(this.cu, this.cv);
    return super.v(x, y, z, r, g, b);
  }
  vt(x: number, y: number, z: number, c: RGB, u: number, v: number): number {
    this.cu = u; this.cv = v;
    const i = this.v(x, y, z, c[0], c[1], c[2]);
    this.cu = 0; this.cv = 0;
    return i;
  }
  mesh(material: THREE.Material, name: string): THREE.Mesh {
    const m = super.mesh(material, name);
    m.geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    return m;
  }
}

// ---- facade textures ----------------------------------------------------------

export type FacadeKind = "glass" | "office" | "residential" | "stucco";

export interface FacadeOptions {
  seed?: number;
  /** Floors and bays drawn in one texture tile. */
  floors?: number;
  bays?: number;
  floorHeight?: number;
  bayWidth?: number;
  /** Glass color (linear). */
  glass?: RGB;
  /** Fraction of windows lit from inside, 0 for daytime. */
  lit?: number;
  /** Night facade lighting on the frame: a line along each floor slab plus a faint wash (linear color). */
  wash?: RGB;
  /** Architectural floodlighting: the whole face glows in this color (linear), frame brighter than glass. */
  flood?: RGB;
  /**
   * Seen from far away at night: a lit tenant floor reads as one continuous strip, so light
   * varies per floor zone rather than per window, and mullions barely break it.
   */
  bands?: boolean;
  size?: number;
}

export interface Facade {
  material: THREE.MeshStandardMaterial;
  /** One texture tile in metres: use u = metres / tileW, v = metres / tileH. */
  tileW: number;
  tileH: number;
}

function hash(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function dataTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * Draw a facade. The albedo map is multiplied by the mesh's vertex color, so
 * each building can carry its own wall tint while sharing one texture.
 * Roughness lives in G and metalness in B of one packed map.
 */
export function facade(kind: FacadeKind, o: FacadeOptions = {}): Facade {
  const S = o.size ?? 1024;
  // a tall tile so a tower's floors don't visibly repeat every few dozen metres
  const floors = o.floors ?? 48, bays = o.bays ?? 24;
  const fh = o.floorHeight ?? (kind === "glass" ? 4 : kind === "office" ? 3.8 : 3);
  const bw = o.bayWidth ?? (kind === "glass" ? 1.6 : kind === "office" ? 3.2 : 3.6);
  const seed = o.seed ?? 1;
  const glass = o.glass ?? [0.16, 0.2, 0.22];
  const lit = o.lit ?? 0;
  const alb = new Uint8Array(S * S * 4);
  const orm = new Uint8Array(S * S * 4);
  const wash = o.wash, flood = o.flood, bands = o.bands ?? false;
  const emi = lit > 0 || wash || flood ? new Uint8Array(S * S * 4) : null;
  const put = (k: number, r: number, g: number, b: number, rough: number, metal: number) => {
    alb[k] = Math.min(255, r * 255); alb[k + 1] = Math.min(255, g * 255); alb[k + 2] = Math.min(255, b * 255); alb[k + 3] = 255;
    orm[k] = 255; orm[k + 1] = Math.min(255, rough * 255); orm[k + 2] = Math.min(255, metal * 255); orm[k + 3] = 255;
  };
  const cw = S / bays, ch = S / floors;
  for (let py = 0; py < S; py++) {
    const f = Math.floor(py / ch), fv = (py - f * ch) / ch;
    for (let px = 0; px < S; px++) {
      const b = Math.floor(px / cw), fu = (px - b * cw) / cw;
      const k = (py * S + px) * 4;
      const r0 = hash(f, b, seed), r1 = hash(f, b, seed + 7), r2 = hash(f, b, seed + 13);
      const grain = 0.94 + 0.12 * hash(px, py, seed + 99);
      let win = false; // pixel shows window glass
      let wu = 0, wv = 0; // position inside the window
      if (kind === "glass") {
        const spandrel = fv < 0.24;
        const mullion = fu < 0.035 || fu > 0.965;
        const transom = (fv > 0.24 && fv < 0.262) || fv > 0.975;
        if (mullion || transom) put(k, 0.3 * grain, 0.31 * grain, 0.32 * grain, 0.45, 0.85);
        else if (spandrel) {
          const d = 0.5 + 0.06 * r0;
          put(k, glass[0] * d, glass[1] * d, glass[2] * d, 0.22, 0.45);
        } else {
          // each pane is slightly off plane: vary tint and gloss per pane
          const d = 0.85 + 0.3 * r0;
          put(k, glass[0] * d, glass[1] * d, glass[2] * d, 0.025 + 0.06 * r1 * r1, 0.6);
          win = true; wu = fu; wv = (fv - 0.262) / 0.713;
        }
      } else {
        // masonry: wall with punched windows, dirt streaks under the sills
        const ww = bands && kind === "office" ? 0.88 : kind === "office" ? 0.62 : kind === "residential" ? 0.5 : 0.42;
        const wh = bands && kind === "office" ? 0.66 : kind === "office" ? 0.58 : kind === "residential" ? 0.5 : 0.48;
        const u0 = (1 - ww) / 2, v0 = kind === "residential" ? 0.3 : 0.28;
        const inX = fu > u0 && fu < u0 + ww, inY = fv > v0 && fv < v0 + wh;
        const wallTone = (kind === "stucco" ? 0.86 : 0.8) * grain * (0.97 + 0.06 * hash(f >> 2, b >> 2, seed + 3));
        if (inX && inY) {
          wu = (fu - u0) / ww; wv = (fv - v0) / wh;
          // frame and mullion
          const frame = wu < 0.05 || wu > 0.95 || wv < 0.06 || wv > 0.94 || (kind !== "stucco" && Math.abs(wu - 0.5) < 0.025);
          if (frame) put(k, 0.28, 0.28, 0.27, 0.5, 0.2);
          else {
            const d = 0.8 + 0.4 * r0;
            put(k, glass[0] * d, glass[1] * d, glass[2] * d, 0.04 + 0.05 * r1, 0.15);
            win = true;
          }
        } else {
          let t = wallTone;
          // reveal shadow just outside the window
          const ex = Math.min(Math.abs(fu - u0), Math.abs(fu - u0 - ww)), ey = Math.min(Math.abs(fv - v0), Math.abs(fv - v0 - wh));
          if (inY && ex < 0.03) t *= 0.62;
          if (inX && ey < 0.03) t *= fv > v0 + wh ? 0.55 : 0.8;
          // rain streaks below each sill
          if (inX && fv < v0) t *= 1 - 0.12 * (1 - fv / v0) * hash(b, f, seed + 5);
          // floor band
          if (kind === "residential" && fv < 0.08) t *= 0.78;
          if (kind === "office" && fv > 0.94) t *= 0.9;
          put(k, t, t * 0.985, t * 0.96, kind === "office" ? 0.75 : 0.85, 0);
        }
      }
      if (emi) {
        let e = 0, er = 0, eg = 0, eb = 0;
        // offices light up in zones (a tenant's floor area), with a few scattered windows elsewhere
        // tenants vary in width (2 to 8 bays); some floors keep only corridor lights on
        const zw = bands ? 3 + Math.floor(hash(f, 0, seed + 41) * 3) : 1 + Math.floor(hash(f, 0, seed + 41) * 3);
        const zb = b >> zw;
        const zoneLit = hash(f, zb, seed + 31) < lit * 1.15;
        const on = zoneLit ? r2 < (bands ? 0.97 : 0.85) : r2 < lit * (bands ? 0.04 : 0.12);
        if (win && on) {
          // lit interior: ceiling lights brighter near the top, blinds part way down
          const blind = bands ? (hash(f, zb, seed + 21) < 0.3 ? 0.3 : 0) : hash(f, b, seed + 21) < 0.4 ? 0.2 + 0.6 * hash(f, b, seed + 22) : 0;
          const zr = hash(f, zb, seed + 32);
          const zone = zr < 0.25 ? 0.25 + 0.2 * zr : 0.6 + 0.7 * zr; // a quarter of the zones are dim
          const one = bands ? 0.75 + 0.1 * hash(f, b, seed + 23) : hash(f, b, seed + 23);
          e = (bands ? 0.75 + 0.25 * wv : 0.45 + 0.55 * wv) * (wv > 1 - blind ? 0.3 : 1) * zone * (0.55 + 0.75 * one * one);
          // office fluorescent, warm halogen or a near-white LED, mostly per tenant with a few odd rooms
          const tz = hash(f, zb, seed + 24), tw = hash(f, b, seed + 25);
          const temp = tw < 0.12 && !bands ? hash(f, b, seed + 26) : tz;
          if (temp < 0.35) { er = 0.82; eg = 0.92; eb = 1; } else if (temp < 0.55) { er = 1; eg = 0.95; eb = 0.85; } else { er = 1; eg = 0.72; eb = 0.42; }
          if (wu < 0.03 || wu > 0.97) e *= bands ? 0.85 : 0.4;
        }
        if (!win && wash) {
          // slab-edge strip at the bottom of each floor, faint wash elsewhere
          const w = fv < 0.035 ? 0.55 : 0.04;
          e = w; er = wash[0]; eg = wash[1]; eb = wash[2];
        }
        if (flood) {
          // uplit from the base: frame and spandrels glow, glass catches a softer wash that fades upward in each floor
          // a linear LED along each slab washes the wall above it, so each floor is a band bright at its base
          const band = fv < 0.06 ? 1.0 : 0.05 + 0.6 * Math.exp(-(fv - 0.06) / 0.1);
          const pier = kind !== "glass" && (fu < 0.06 || fu > 0.94) ? 1.25 : 1;
          // on a curtain wall only the spandrel band takes the light; mullions above it stay dim so floors read as clean stripes
        let fl = win ? (kind === "glass" ? 0.05 * (1 - 0.5 * wv) : 0.3 * band) : kind === "glass" && fv >= 0.262 ? (bands ? 0.035 : 0.14) * band * grain : band * pier * grain;
          // floodlights are not perfectly even: groups of floors and bays run brighter or dimmer
        const patch = 0.7 + 0.6 * hash(f >> 2, b >> 3, seed + 57);
        fl *= patch;
        er = (e * er + fl * flood[0]); eg = (e * eg + fl * flood[1]); eb = (e * eb + fl * flood[2]); e = 1;
        }
        emi[k] = Math.min(255, e * er * 255); emi[k + 1] = Math.min(255, e * eg * 255); emi[k + 2] = Math.min(255, e * eb * 255); emi[k + 3] = 255;
      }
    }
  }
  const map = dataTexture(alb, S);
  const ormT = dataTexture(orm, S);
  const material = new THREE.MeshStandardMaterial({
    map, roughnessMap: ormT, metalnessMap: ormT, roughness: 1, metalness: 1, vertexColors: true,
  });
  if (emi) {
    material.emissive = new THREE.Color(1, 1, 1);
    material.emissiveMap = dataTexture(emi, S);
    material.emissiveIntensity = 1;
  }
  return { material, tileW: bays * bw, tileH: floors * fh };
}

// ---- shapes -------------------------------------------------------------------

/** Convex polygon, wound so its normal faces `out`. */
export function poly(s: Soup, pts: V3[], c: RGB, out: V3, uvs?: [number, number][]): void {
  const [a, b, d] = [pts[0], pts[1], pts[2]];
  // three's normal for (a, b, c) is (c - b) x (a - b)
  const ux = d[0] - b[0], uy = d[1] - b[1], uz = d[2] - b[2];
  const vx = a[0] - b[0], vy = a[1] - b[1], vz = a[2] - b[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const flip = nx * out[0] + ny * out[1] + nz * out[2] < 0;
  const ids = pts.map((p, i) => (s instanceof UVSoup && uvs ? s.vt(p[0], p[1], p[2], c, uvs[i][0], uvs[i][1]) : s.v(p[0], p[1], p[2], c[0], c[1], c[2])));
  for (let i = 1; i < ids.length - 1; i++) {
    if (flip) s.tri(ids[0], ids[i + 1], ids[i]);
    else s.tri(ids[0], ids[i], ids[i + 1]);
  }
}

export interface Tile { w: number; h: number; u?: number; v?: number }

/**
 * Vertical prism from a footprint polygon (any winding), walls UV mapped in
 * metres. The roof goes to `roof` (or the same soup) with color `roofColor`.
 */
export function prism(s: Soup, pts: [number, number][], y0: number, y1: number, c: RGB, tile?: Tile, roof?: Soup | null, roofColor?: RGB): void {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length];
    area += x0 * z1 - x1 * z0;
  }
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length; cz /= pts.length;
  let run = tile?.u ?? 0;
  const tv = tile?.v ?? 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
    const len = Math.hypot(bx - ax, bz - az);
    // outward: away from the centroid
    const mx = (ax + bx) / 2 - cx, mz = (az + bz) / 2 - cz;
    let nx = bz - az, nz = -(bx - ax);
    if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
    const uvs: [number, number][] | undefined = tile
      ? [[run / tile.w, (y0 + tv) / tile.h], [(run + len) / tile.w, (y0 + tv) / tile.h], [(run + len) / tile.w, (y1 + tv) / tile.h], [run / tile.w, (y1 + tv) / tile.h]]
      : undefined;
    poly(s, [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], c, [nx, 0, nz], uvs);
    run += len;
  }
  if (roof !== null) {
    const r = roof ?? s;
    const rc = roofColor ?? c;
    const ring = area > 0 ? pts : [...pts].reverse();
    if (ring.length <= 6) poly(r, ring.map(([x, z]) => [x, y1, z] as V3), rc, [0, 1, 0], ring.map(() => [0.001, 0.001]));
    else {
      const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), []);
      for (const [a, b, d] of tris) poly(r, [a, b, d].map((i) => [ring[i][0], y1, ring[i][1]] as V3), rc, [0, 1, 0], [[0.001, 0.001], [0.001, 0.001], [0.001, 0.001]]);
    }
  }
}

/** Rectangle footprint centred at (x, z), turned by `rot` radians. */
export function rect(x: number, z: number, w: number, d: number, rot = 0): [number, number][] {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([a, b]) => [x + a * c - b * s, z + a * s + b * c]);
}

/**
 * Loft through rings of the same point count. `ring(t)` gives the footprint at
 * t in [0, 1] and `y(t)` its height. Walls are UV mapped in metres.
 */
export function loft(s: Soup, ring: (t: number) => [number, number][], y: (t: number) => number, levels: number, c: RGB, tile?: Tile, cap = true): void {
  let prev = ring(0), py = y(0);
  const n = prev.length;
  for (let l = 1; l <= levels; l++) {
    const t = l / levels;
    const cur = ring(t), cy = y(t);
    let cx = 0, cz = 0;
    for (const [x, z] of prev) { cx += x; cz += z; }
    cx /= n; cz /= n;
    let run = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = prev[i], b = prev[j], a1 = cur[i], b1 = cur[j];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const mx = (a[0] + b[0]) / 2 - cx, mz = (a[1] + b[1]) / 2 - cz;
      const uvs: [number, number][] | undefined = tile
        ? [[run / tile.w, py / tile.h], [(run + len) / tile.w, py / tile.h], [(run + len) / tile.w, cy / tile.h], [run / tile.w, cy / tile.h]]
        : undefined;
      if (len > 1e-6 || Math.hypot(b1[0] - a1[0], b1[1] - a1[1]) > 1e-6)
        poly(s, [[a[0], py, a[1]], [b[0], py, b[1]], [b1[0], cy, b1[1]], [a1[0], cy, a1[1]]], c, [mx, 0, mz], uvs);
      run += len;
    }
    prev = cur; py = cy;
  }
  if (cap) {
    const tris = THREE.ShapeUtils.triangulateShape(prev.map(([x, z]) => new THREE.Vector2(x, z)), []);
    for (const [a, b, d] of tris) poly(s, [a, b, d].map((i) => [prev[i][0], py, prev[i][1]] as V3), c, [0, 1, 0], tile ? [[0.001, 0.001], [0.001, 0.001], [0.001, 0.001]] : undefined);
  }
}

/** UV sphere (or a band of one between polar angles th0..th1). */
export function sphere(s: Soup, cx: number, cy: number, cz: number, r: number, c: RGB, seg = 24, rings = 16, tile?: Tile): void {
  const ids: number[][] = [];
  for (let j = 0; j <= rings; j++) {
    const th = (j / rings) * Math.PI;
    const row: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const ph = (i / seg) * Math.PI * 2;
      const x = cx + r * Math.sin(th) * Math.cos(ph), y = cy + r * Math.cos(th), z = cz + r * Math.sin(th) * Math.sin(ph);
      row.push(s instanceof UVSoup && tile ? s.vt(x, y, z, c, (ph * r) / tile.w, ((Math.PI - th) * r) / tile.h) : s.v(x, y, z, c[0], c[1], c[2]));
    }
    ids.push(row);
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < seg; i++) {
      const a = ids[j][i], b = ids[j][i + 1], d = ids[j + 1][i], e = ids[j + 1][i + 1];
      // outward winding for th going down from the north pole and ph turning toward +z
      s.tri(a, b, d); s.tri(b, e, d);
    }
}

/** Tube along a path of points (cables, columns, masts). */
export function tube(s: Soup, path: V3[], radius: number | ((i: number) => number), c: RGB, sides = 8, capEnds = false): void {
  const rings: number[][] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const t = new THREE.Vector3(), nA = new THREE.Vector3(), nB = new THREE.Vector3();
  for (let i = 0; i < path.length; i++) {
    const p0 = path[Math.max(0, i - 1)], p1 = path[Math.min(path.length - 1, i + 1)];
    t.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
    const ref = Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up;
    nA.crossVectors(t, ref).normalize();
    nB.crossVectors(nA, t).normalize();
    const r = typeof radius === "number" ? radius : radius(i);
    const row: number[] = [];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const p = path[i];
      row.push(s.v(p[0] + (nA.x * ca + nB.x * sa) * r, p[1] + (nA.y * ca + nB.y * sa) * r, p[2] + (nA.z * ca + nB.z * sa) * r, c[0], c[1], c[2]));
    }
    rings.push(row);
  }
  for (let i = 0; i < path.length - 1; i++)
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      s.tri(rings[i][k], rings[i + 1][k], rings[i][k1]);
      s.tri(rings[i][k1], rings[i + 1][k], rings[i + 1][k1]);
    }
  if (capEnds) {
    const p = path[path.length - 1];
    const tip = s.v(p[0], p[1], p[2], c[0], c[1], c[2]);
    const last = rings[rings.length - 1];
    for (let k = 0; k < sides; k++) s.tri(last[k], tip, last[(k + 1) % sides]);
  }
}

/** Box beam from a to b with width w (sideways) and height h (toward `up`). */
export function beam(s: Soup, a: V3, b: V3, w: number, h: number, c: RGB, up: V3 = [0, 1, 0]): void {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (d.lengthSq() < 1e-9) return;
  d.normalize();
  let u = new THREE.Vector3(...up);
  if (Math.abs(d.dot(u)) > 0.98) u = new THREE.Vector3(1, 0, 0);
  const side = new THREE.Vector3().crossVectors(d, u).normalize().multiplyScalar(w / 2);
  const top = new THREE.Vector3().crossVectors(side, d).normalize().multiplyScalar(h / 2);
  const corner = (p: V3, sx: number, sy: number): V3 => [p[0] + side.x * sx + top.x * sy, p[1] + side.y * sx + top.y * sy, p[2] + side.z * sx + top.z * sy];
  const A = [corner(a, -1, -1), corner(a, 1, -1), corner(a, 1, 1), corner(a, -1, 1)];
  const B = [corner(b, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(b, -1, 1)];
  const sv: V3 = [side.x, side.y, side.z], tv: V3 = [top.x, top.y, top.z];
  poly(s, [A[1], B[1], B[2], A[2]], c, sv);
  poly(s, [A[0], A[3], B[3], B[0]], c, [-sv[0], -sv[1], -sv[2]]);
  poly(s, [A[3], A[2], B[2], B[3]], c, tv);
  poly(s, [A[0], B[0], B[1], A[1]], c, [-tv[0], -tv[1], -tv[2]]);
  poly(s, [A[0], A[1], A[2], A[3]], c, [-d.x, -d.y, -d.z]);
  poly(s, [B[0], B[3], B[2], B[1]], c, [d.x, d.y, d.z]);
}

/** Axis aligned box. */
export function box(s: Soup, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: RGB, tile?: Tile): void {
  prism(s, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y0, y1, c, tile);
  poly(s, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], c, [0, -1, 0], tile ? [[0.001, 0.001], [0.001, 0.001], [0.001, 0.001], [0.001, 0.001]] : undefined);
}
