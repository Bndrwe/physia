/**
 * Photo terrain: one height function, meshed on a grid whose cells grow with
 * distance from the camera, so the ground under your feet has centimetre
 * detail and the mountains 8 km away still get a real silhouette.
 * Colors come from slope, height and wetness, stored per vertex so the
 * path tracer can read them.
 */
import * as THREE from "three";
import { createNoise, type Noise } from "../math/noise";

export type HeightFn = (x: number, z: number) => number;
export type ColorFn = (x: number, z: number, y: number, slope: number, out: THREE.Color) => void;

/** fBm whose small octaves fade on steep ground, which reads as erosion. */
export function erodedFbm(n: Noise, x: number, z: number, octaves = 8): number {
  let sum = 0, amp = 0.5, f = 1, dx = 0, dz = 0;
  const e = 0.01;
  for (let i = 0; i < octaves; i++) {
    const px = x * f + i * 31.7, pz = z * f - i * 17.3;
    const v = n.noise2(px, pz);
    const gx = (n.noise2(px + e, pz) - v) / e;
    const gz = (n.noise2(px, pz + e) - v) / e;
    dx += gx; dz += gz;
    sum += (amp * v) / (1 + dx * dx + dz * dz);
    amp *= 0.5; f *= 2.03;
  }
  return sum;
}

/** Sharp crests and branching gullies. */
export function ridged(n: Noise, x: number, z: number, octaves = 7): number {
  let sum = 0, amp = 0.5, f = 1, w = 1;
  for (let i = 0; i < octaves; i++) {
    let v = 1 - Math.abs(n.noise2(x * f + i * 13.1, z * f + i * 7.7));
    v *= v;
    v *= w;
    w = Math.min(1, Math.max(0, v * 1.8));
    sum += v * amp;
    amp *= 0.5; f *= 2.1;
  }
  return sum;
}

export interface WarpedGridOptions {
  /** Camera ground position: cells are smallest here. */
  focus: [number, number];
  /** Half width in x and depth in -z, metres. */
  extent: number;
  /** Distance behind the camera (positive z) to cover. */
  behind?: number;
  /** Vertices per side. */
  resolution: number;
  /** Cell size at the focus, metres. */
  near: number;
  /** Turn the grid about the focus so its far edge lies along this heading (radians, 0 = -z). */
  yaw?: number;
}

/** Map u in [-1, 1] to a distance that grows like near*u*N near 0 and reaches extent at 1. */
function warp(u: number, near: number, n: number, extent: number): number {
  // d(u) = a*u + b*u^4 with d'(0) = near * n / 2 per unit u (half grid each side)
  const a = (near * n) / 2;
  const b = Math.max(0, extent - a);
  const s = Math.sign(u), t = Math.abs(u);
  return s * (a * t + b * t * t * t * t);
}

export function terrainMesh(height: HeightFn, color: ColorFn, o: WarpedGridOptions): THREE.Mesh {
  const N = o.resolution;
  const behind = o.behind ?? 60;
  const pos = new Float32Array(N * N * 3);
  const col = new Float32Array(N * N * 3);
  const c = new THREE.Color();
  for (let j = 0; j < N; j++) {
    // v: 0 at "behind" edge to 1 at far edge; focus sits near the start
    const v = j / (N - 1);
    const zFrac = behind / (behind + o.extent);
    const uz = v < zFrac ? -(1 - v / zFrac) : (v - zFrac) / (1 - zFrac);
    const dz = uz < 0 ? warp(uz, o.near, N * zFrac, behind) : warp(uz, o.near, N * (1 - zFrac), o.extent);
    const cy = Math.cos(o.yaw ?? 0), sy = Math.sin(o.yaw ?? 0);
    for (let i = 0; i < N; i++) {
      const ux = (i / (N - 1)) * 2 - 1;
      const lx = warp(ux, o.near, N, o.extent), lz = -dz;
      const x = o.focus[0] + cy * lx + sy * lz;
      const z = o.focus[1] - sy * lx + cy * lz;
      const k = (j * N + i) * 3;
      const y = height(x, z);
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
    }
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let t = 0;
  for (let j = 0; j < N - 1; j++)
    for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, b = a + 1, d = a + N, e = d + 1;
      idx[t++] = a; idx[t++] = b; idx[t++] = d;
      idx[t++] = b; idx[t++] = e; idx[t++] = d;
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const nrm = g.getAttribute("normal") as THREE.BufferAttribute;
  for (let k = 0; k < N * N; k++) {
    const slope = 1 - nrm.getY(k);
    color(pos[k * 3], pos[k * 3 + 2], pos[k * 3 + 1], slope, c);
    col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }));
  m.name = "physia.photo.terrain";
  return m;
}

export { createNoise };
