import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshBuilder, circleFootprint, octagonFootprint, rectFootprint, triangleFootprint } from "../src/urban/builder";

const info = () => ({
  seed: 0.5, style: "glass" as const, lit: 0.3, floorHeight: 4, bay: 3,
  wall: new THREE.Color(0.5, 0.5, 0.5), glass: new THREE.Color(0.2, 0.3, 0.4), baseY: 0, height: 100,
});

describe("building footprints", () => {
  it("are closed rings around the origin", () => {
    for (const fp of [rectFootprint(40, 20), rectFootprint(40, 20, 5), circleFootprint(10), triangleFootprint(30), octagonFootprint(30)]) {
      expect(fp.length).toBeGreaterThanOrEqual(3);
      const cx = fp.reduce((s, p) => s + p[0], 0) / fp.length;
      const cz = fp.reduce((s, p) => s + p[1], 0) / fp.length;
      expect(Math.abs(cx)).toBeLessThan(5);
      expect(Math.abs(cz)).toBeLessThan(5);
    }
  });
});

describe("MeshBuilder", () => {
  it("lofts a tapered tower with facade attributes and outward normals", () => {
    const b = new MeshBuilder();
    b.loft(rectFootprint(30, 30), [{ y: 0, scale: 1, twist: 0 }, { y: 100, scale: 0.6, twist: 0.5 }], [10, 20], 0, info());
    const g = b.toGeometry();
    expect(g.getAttribute("position").count).toBeGreaterThan(8);
    for (const name of ["aU", "aBld", "aSpan", "aWall", "aGlass"]) expect(g.getAttribute(name)).toBeDefined();
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(100);
    expect(g.boundingBox!.min.x).toBeCloseTo(-5, 0);
    // side normals point away from the tower axis
    const p = g.getAttribute("position"), n = g.getAttribute("normal");
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(n.getY(i)) > 0.9) continue;
      expect((p.getX(i) - 10) * n.getX(i) + (p.getZ(i) - 20) * n.getZ(i)).toBeGreaterThan(0);
    }
  });
});
