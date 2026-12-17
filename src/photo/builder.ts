/** Growable triangle soup with per-vertex color, merged into one mesh at the end. */
import * as THREE from "three";

export class Soup {
  pos: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  get count(): number { return this.pos.length / 3; }
  v(x: number, y: number, z: number, r: number, g: number, b: number): number {
    this.pos.push(x, y, z); this.col.push(r, g, b);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number): void { this.idx.push(a, b, c, a, c, d); }
  mesh(material: THREE.Material, name: string): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.name = name;
    return m;
  }
}
