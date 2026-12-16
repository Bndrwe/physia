/**
 * Surface nets mesher: turns a signed distance function into a watertight triangle mesh.
 * One vertex per surface cell (placed at the average of its edge crossings, then snapped
 * onto the surface), one quad per crossing edge. Normals come from the SDF gradient, and
 * two extra attributes describe the shape for the material system:
 *   cavity  0..1, how enclosed a point is (crevices collect dirt, patina and shadow)
 *   edge    0..1, how sharply convex it is (edges get worn and polished)
 */
import type { Bounds, SDF } from "./sdf";

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  cavity: Float32Array;
  edge: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
}

export interface MeshOptions {
  /** Cells along the longest bounds axis. */
  resolution: number;
  /** Compute the cavity and edge attributes (costs ~10 SDF calls per vertex). */
  attributes?: boolean;
}

export function meshSDF(sdf: SDF, bounds: Bounds, opts: MeshOptions): MeshData {
  const sizeX = bounds.max[0] - bounds.min[0];
  const sizeY = bounds.max[1] - bounds.min[1];
  const sizeZ = bounds.max[2] - bounds.min[2];
  const longest = Math.max(sizeX, sizeY, sizeZ);
  const h = longest / Math.max(4, opts.resolution);
  // grid points, one cell of padding on every side so the surface always closes
  const ox = bounds.min[0] - h, oy = bounds.min[1] - h, oz = bounds.min[2] - h;
  const nx = Math.ceil(sizeX / h) + 3;
  const ny = Math.ceil(sizeY / h) + 3;
  const nz = Math.ceil(sizeZ / h) + 3;
  const field = new Float32Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) {
    const z = oz + k * h;
    for (let j = 0; j < ny; j++) {
      const y = oy + j * h;
      for (let i = 0; i < nx; i++) field[p++] = sdf(ox + i * h, y, z);
    }
  }
  // force the outer shell outside so every mesh is closed
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) {
      const id = i + nx * (j + ny * k);
      field[id] = Math.max(field[id], h * 0.5);
    }
  }

  const cellIndex = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const pos: number[] = [];
  const cornerOffsets: number[][] = [];
  for (let c = 0; c < 8; c++) cornerOffsets.push([c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const edges: [number, number][] = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const vals = new Float32Array(8);
  const cnx = nx - 1, cny = ny - 1;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const o = cornerOffsets[c];
      const v = field[i + o[0] + nx * (j + o[1] + ny * (k + o[2]))];
      vals[c] = v;
      if (v < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      const va = vals[a], vb = vals[b];
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      const oa = cornerOffsets[a], ob = cornerOffsets[b];
      sx += oa[0] + (ob[0] - oa[0]) * t;
      sy += oa[1] + (ob[1] - oa[1]) * t;
      sz += oa[2] + (ob[2] - oa[2]) * t;
      n++;
    }
    cellIndex[i + cnx * (j + cny * k)] = pos.length / 3;
    pos.push(ox + (i + sx / n) * h, oy + (j + sy / n) * h, oz + (k + sz / n) * h);
  }

  const idx: number[] = [];
  const cell = (i: number, j: number, k: number) => cellIndex[i + cnx * (j + cny * k)];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const v0 = field[i + nx * (j + ny * k)];
    const inside = v0 < 0;
    // +x edge
    if (i < nx - 1) {
      const v1 = field[i + 1 + nx * (j + ny * k)];
      if (inside !== v1 < 0) quad(cell(i, j - 1, k - 1), cell(i, j, k - 1), cell(i, j, k), cell(i, j - 1, k), inside);
    }
    if (j < ny - 1) {
      const v1 = field[i + nx * (j + 1 + ny * k)];
      if (inside !== v1 < 0) quad(cell(i - 1, j, k - 1), cell(i - 1, j, k), cell(i, j, k), cell(i, j, k - 1), inside);
    }
    if (k < nz - 1) {
      const v1 = field[i + nx * (j + ny * (k + 1))];
      if (inside !== v1 < 0) quad(cell(i - 1, j - 1, k), cell(i, j - 1, k), cell(i, j, k), cell(i - 1, j, k), inside);
    }
  }
  function quad(a: number, b: number, c: number, d: number, flip: boolean) {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, b, c, a, c, d);
    else idx.push(a, c, b, a, d, c);
  }

  const vertexCount = pos.length / 3;
  const positions = new Float32Array(pos);
  const normals = new Float32Array(vertexCount * 3);
  const cavity = new Float32Array(vertexCount);
  const edge = new Float32Array(vertexCount);
  const e = h * 0.5;
  for (let v = 0; v < vertexCount; v++) {
    let x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    let gx = 0, gy = 0, gz = 0, len = 1;
    // two Newton steps onto the exact surface keeps edges crisp
    for (let it = 0; it < 2; it++) {
      const d = sdf(x, y, z);
      gx = sdf(x + e, y, z) - sdf(x - e, y, z);
      gy = sdf(x, y + e, z) - sdf(x, y - e, z);
      gz = sdf(x, y, z + e) - sdf(x, y, z - e);
      len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
      gx /= len; gy /= len; gz /= len;
      const step = Math.max(-h, Math.min(h, d));
      x -= gx * step; y -= gy * step; z -= gz * step;
    }
    positions[v * 3] = x; positions[v * 3 + 1] = y; positions[v * 3 + 2] = z;
    normals[v * 3] = gx; normals[v * 3 + 1] = gy; normals[v * 3 + 2] = gz;
    if (opts.attributes !== false) {
      // cavity: how much the SDF along the normal falls short of the free distance
      let occ = 0, wsum = 0;
      for (let s = 1; s <= 4; s++) {
        const r = h * 1.5 * s;
        const d = sdf(x + gx * r, y + gy * r, z + gz * r);
        const w = 1 / s;
        occ += w * Math.max(0, (r - d) / r);
        wsum += w;
      }
      cavity[v] = Math.min(1, (occ / wsum) * 1.6);
      // edge: positive Laplacian of the distance field means convex
      const r = h * 1.5;
      const lap =
        sdf(x + r, y, z) + sdf(x - r, y, z) + sdf(x, y + r, z) + sdf(x, y - r, z) + sdf(x, y, z + r) + sdf(x, y, z - r) - 6 * sdf(x, y, z);
      edge[v] = Math.max(0, Math.min(1, (lap / r) * 0.6));
    }
  }

  return {
    positions,
    normals,
    cavity,
    edge,
    indices: new Uint32Array(idx),
    vertexCount,
    triangleCount: idx.length / 3,
  };
}
