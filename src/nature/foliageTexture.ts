/**
 * Procedurally rasterised foliage sprays (no image files). A spray is a twig with side
 * shoots covered in needles, drawn as anti aliased line segments into an RGBA buffer.
 * Red holds brightness (fresh growth near the tips is lighter), alpha holds coverage.
 */
import * as THREE from "three";
import { Random } from "../math/random";

interface Seg {
  ax: number; ay: number; bx: number; by: number; w: number; shade: number;
}

export function rasterNeedleSpray(width = 256, height = 128, seed: string | number = "needles"): Uint8Array {
  const rnd = new Random(seed);
  const segs: Seg[] = [];
  // coordinates: x along the twig 0..1 (base at 0), y across 0..1 (centre 0.5)
  const stemY = 0.5;
  segs.push({ ax: 0, ay: stemY, bx: 0.97, by: stemY + rnd.range(-0.03, 0.03), w: 0.012, shade: 0.35 });
  const shoots: [number, number, number, number][] = [];
  for (let s = 0.08; s < 0.9; s += rnd.range(0.07, 0.11)) {
    for (const side of [-1, 1]) {
      const len = (1 - s) * rnd.range(0.32, 0.45) + 0.05;
      const ang = rnd.range(0.55, 0.85) * side;
      const bx = s + Math.cos(ang) * len * 0.9;
      const by = stemY + Math.sin(ang) * len * (height > width ? 1 : 1.9);
      segs.push({ ax: s, ay: stemY, bx, by, w: 0.008, shade: 0.4 });
      shoots.push([s, stemY, bx, by]);
    }
  }
  shoots.push([0, stemY, 0.97, stemY]);
  // needles along every shoot
  for (const [ax, ay, bx, by] of shoots) {
    const len = Math.hypot(bx - ax, by - ay);
    const dx = (bx - ax) / len, dy = (by - ay) / len;
    const count = Math.floor(len * 110);
    for (let i = 0; i < count; i++) {
      const t = (i + rnd.float()) / count;
      const px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
      const side = i % 2 ? 1 : -1;
      const nl = rnd.range(0.045, 0.075) * (1 - t * 0.35);
      const a = side * rnd.range(0.7, 1.1);
      const ca = Math.cos(a), sa = Math.sin(a);
      // rotate the shoot direction by a, so needles point forward and out
      const nx = dx * ca - dy * sa, ny = dx * sa + dy * ca;
      const tip = t * 0.6 + (px > 0.75 ? 0.4 : 0);
      segs.push({ ax: px, ay: py, bx: px + nx * nl, by: py + ny * nl * 1.9, w: 0.0055, shade: 0.55 + tip * 0.45 + rnd.range(-0.1, 0.1) });
    }
  }
  const data = new Uint8Array(width * height * 4);
  const acc = new Float32Array(width * height);
  const shade = new Float32Array(width * height);
  for (const s of segs) {
    const ax = s.ax * width, ay = s.ay * height, bx = s.bx * width, by = s.by * height;
    const w = s.w * width;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - w - 1)), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + w + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - w - 1)), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + w + 1));
    const vx = bx - ax, vy = by - ay;
    const l2 = vx * vx + vy * vy || 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - ax, py = y + 0.5 - ay;
      const t = Math.max(0, Math.min(1, (px * vx + py * vy) / l2));
      const dx = px - vx * t, dy = py - vy * t;
      const d = Math.sqrt(dx * dx + dy * dy);
      const taper = w * (1 - t * 0.6);
      const cov = Math.max(0, Math.min(1, taper + 0.5 - d));
      const i = x + y * width;
      if (cov > acc[i]) {
        shade[i] = s.shade;
      }
      acc[i] = Math.max(acc[i], cov);
    }
  }
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = Math.round(Math.min(1, shade[i]) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, shade[i]) * 255);
    data[i * 4 + 2] = Math.round(Math.min(1, shade[i]) * 255);
    data[i * 4 + 3] = Math.round(acc[i] * 255);
  }
  // bleed colour into transparent texels so mipmaps do not darken the edges
  for (let i = 0; i < width * height; i++) if (data[i * 4 + 3] === 0) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 150;
  }
  return data;
}

export function needleTexture(seed: string | number = "needles"): THREE.DataTexture {
  // fine enough that needles stay crisp on a tree a few metres from the camera
  const w = 1024, h = 512;
  const tex = new THREE.DataTexture(rasterNeedleSpray(w, h, seed), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
