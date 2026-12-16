// San Francisco at golden hour: the Golden Gate in low fog, seen from the Marin headlands.
import { Scene, Urban } from "physia";

// x east, z south, metres. The strait runs east-west and the bridge crosses it at x = 0.
const sat = (v: number) => Math.min(1, Math.max(0, v));
const bump = (x: number, z: number, cx: number, cz: number, r: number, h: number) => h * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r));
const ridge = (x: number, z: number) => 1 - Math.abs(Math.sin(x * 0.0043 + Math.sin(z * 0.0021) * 2)) * 0.6 - Math.abs(Math.sin(z * 0.0061 + x * 0.002)) * 0.4;
const gully = (x: number, z: number) => Math.abs(Math.sin(x * 0.041 + Math.sin(z * 0.013) * 3)) + Math.abs(Math.sin(z * 0.037 - x * 0.011 + Math.sin(x * 0.017) * 2)) * 0.6;
const wave = (x: number, z: number) =>
  Math.sin(x * 0.0021 + z * 0.0013) * 0.5 + Math.sin(x * 0.0047 - z * 0.0031 + 2) * 0.3 + Math.sin(x * 0.011 + z * 0.009 + 1) * 0.2;

function height(x: number, z: number) {
  // Marin: north of the strait, west of Sausalito, east of the Pacific coast
  const marin = Math.min(-830 + 90 * Math.sin(x * 0.0017 + 1) - z, 2500 - x - 0.3 * z, x + 2800 - 0.6 * (z + 800));
  // the city: south of the strait, with the Marina dipping south and the Embarcadero to the east
  const shore = 830 + 70 * Math.sin(x * 0.003) + 420 * sat((x - 900) / 1600) - 380 * sat((x - 4200) / 1600);
  const city = Math.min(z - shore, x + 2000, 7300 - x);
  const islands = Math.max(150 - Math.hypot(x - 4700, z + 300), 900 - Math.hypot(x - 4300, z + 3000));
  const d = Math.max(marin, city, islands);
  if (d < 0) return -2 - 30 * sat(-d / 250);
  if (marin > 0) return 1 + Math.pow(sat(marin / 500), 0.6) * (190 + 70 * wave(x, z) + 90 * ridge(x, z)) + 22 * sat(marin / 120) * gully(x, z);
  if (islands > 0) return 1 + 60 * sat(islands / 120) + bump(x, z, 4300, -3000, 450, 180);
  return 2 + 55 * sat(city / 120) * (0.8 + 0.2 * wave(x, z)) + bump(x, z, 3600, 2400, 700, 60) + bump(x, z, 5600, 1900, 400, 50) +
    bump(x, z, 6200, 2700, 350, 45) + bump(x, z, 4400, 6200, 1100, 230) + bump(x, z, 2200, 5200, 900, 160);
}

export function sanfrancisco(canvas: string, quality: any, time: any = "golden") {
  const ground = (x: number, z: number) => Math.max(0, height(x, z));
  const scene = new Scene({
    quality,
    seed: "san-francisco",
    camera: { position: [-1300, ground(-1300, -1150) + 230, -1150], target: [2600, -20, 1700], focalLength: 30 },
    shadowArea: 1600,
  });

  scene.add(
    Urban.land({ size: 9000, height, sea: 0, streets: { spacing: 105, width: 15, angle: 0 }, dryness: 0.72, wind: 0.35 }),
    Urban.bridge({ from: [0, -1150], to: [0, 1150], color: "#7d1e05" }),
    // downtown, the Transamerica pyramid and the tallest towers
    Urban.tower({ position: [6400, 2450], height: 260, width: 50, taper: 0.06, crown: "spire", spire: 60, style: "office", color: "#e6e1d6", glass: "#3c4a52" }),
    Urban.tower({ position: [6950, 3250], height: 326, width: 52, shape: "rounded", taper: 0.72, glass: "#8fa3ad", lit: 0.4 }),
    Urban.tower({ position: [6700, 2900], height: 237, width: 46, shape: "octagon", glass: "#56656c" }),
    Urban.city({ center: [6600, 3000], radius: 900, height: [40, 200], downtown: [6800, 3000], spread: 0.35, style: "modern", seed: "downtown" }),
    // the rest of the city: pastel houses over the hills, the Presidio left green
    Urban.city({
      center: [3800, 3600], radius: 4200, height: [7, 16], style: "residential", seed: "sf",
      colors: ["#efe6d2", "#e8d6c0", "#d9c7a8", "#f2eee6", "#c9d3d6", "#e3cdbf", "#d2c9b3"],
      avoid: [[500, 1600, 950], [2900, 4900, 700], [4400, 6200, 600]],
    }),
    Urban.city({ center: [1500, -2800], radius: 900, height: [6, 12], style: "residential", seed: "sausalito", avoid: [[-500, -1500, 1600]] }),
  );

  scene.atmosphere({ time, sunAzimuth: 285, fog: 0.8, haze: 0.12, fogHeight: 32, clouds: 0.45, turbidity: 2.6, exposure: 0.85 });
  return scene.mount(canvas);
}
