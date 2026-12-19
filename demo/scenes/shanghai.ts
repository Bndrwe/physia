// Shanghai at blue hour after rain: standing on the Bund promenade, looking across the
// Huangpu at the Lujiazui skyline.
import { Scene, Urban } from "physia";

// the Huangpu: north past the Bund, then east around Lujiazui (x east, z south, metres)
const river: [number, number][] = [[-150, 4000], [-110, 1500], [-80, 400], [40, -350], [420, -760], [1300, -980], [4000, -1100]];
function riverDistance(x: number, z: number) {
  let best = Infinity;
  for (let i = 0; i < river.length - 1; i++) {
    const [ax, az] = river[i], [bx, bz] = river[i + 1];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
    best = Math.min(best, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
  }
  return best;
}

// the Bund's waterfront walk runs 207 m west of the river's centre line
const bund: [number, number][] = river.slice(1, 4).map(([x, z], i, a) => {
  const [px, pz] = a[Math.max(0, i - 1)], [nx, nz] = a[Math.min(a.length - 1, i + 1)];
  const len = Math.hypot(nx - px, nz - pz);
  return [x + ((nz - pz) / len) * 207, z - ((nx - px) / len) * 207];
});

export function shanghai(canvas: string, quality: any, time: any = "dusk") {
  const scene = new Scene({
    quality,
    seed: "shanghai",
    shadowArea: 900,
    cinema: { fStop: 4 },
  });
  // a slow walk south along the parapet at eye height
  scene.shot((t) => ({ position: [-307, 5.75, 753 - 0.8 * t], target: [700, 60, 160], focalLength: 21 }));

  scene.add(
    Urban.land({
      size: 4500,
      height: (x, z) => 4 - 13 * Math.min(1, Math.max(0, (205 - riverDistance(x, z)) / 4)),
      sea: 0,
      streets: { spacing: 120, width: 18, angle: 8 },
      sprawl: 0.7,
      wind: 0.2,
    }),
    // Lujiazui landmarks
    Urban.mast({ position: [330, -230], height: 468 }),
    Urban.tower({ position: [1060, 300], height: 632, width: 70, shape: "triangle", taper: 0.62, twist: 120, glass: "#6d8c9a", lit: 0.25 }),
    Urban.tower({ position: [1180, 150], height: 492, width: 58, taper: 0.55, crown: "opening", glass: "#5d7280", lit: 0.45, rotation: 45 }),
    Urban.tower({ position: [930, 170], height: 380, width: 52, shape: "octagon", tiers: 13, taper: 0.45, crown: "spire", spire: 40, style: "office", color: "#a89a80", glass: "#3a4a52", lit: 0.5, floodlit: 0.8 }),
    Urban.tower({ position: [700, 420], height: 260, width: 46, shape: "rounded", glass: "#4f6670" }),
    Urban.tower({ position: [620, 40], height: 230, width: 40, shape: "circle", glass: "#55707c" }),
    // the rest of Pudong, the north bank and the Bund
    Urban.city({ center: [1500, 600], radius: 1850, height: [25, 240], downtown: [1000, 250], spread: 0.35, style: "modern", seed: "pudong" }),
    Urban.city({ center: [400, -1900], radius: 1000, height: [15, 110], seed: "hongkou" }),
    Urban.city({ center: [-1600, 900], radius: 1300, height: [15, 130], seed: "puxi" }),
    Urban.promenade({ path: bund, side: -1, width: 16, wet: 0.8, lamps: 22 }),
    // evening cruise boats, one heading upriver and one down
    Urban.boat({ path: [[-60, 1500], [-40, 0]], offset: 790, speed: 5 }),
    Urban.boat({ path: [[-140, -200], [-150, 1800]], offset: 1060, speed: 3.5, length: 32, lights: "#cfe4ff" }),
    Urban.row({ from: [-345, 1300], to: [-310, -450], depth: 35, height: [24, 48], style: "stone", colors: ["#9c8a6c", "#8c7d66", "#a39275"], floodlit: 1, side: -1 }),
  );

  scene.atmosphere({ time, sunElevation: time === "dusk" ? -5 : undefined, fog: 0.12, fogHeight: 200, clouds: 0.3, turbidity: 4, exposure: 0.95 });
  return scene.mount(canvas);
}
