/** Sun position and colour from a time of day, with Preetham style air mass extinction. */
import * as THREE from "three";

export type TimeOfDay =
  | "dawn"
  | "sunrise"
  | "morning"
  | "noon"
  | "afternoon"
  | "golden"
  | "sunset"
  | "dusk"
  | "night"
  | number;

const NAMED_ELEVATION: Record<string, number> = {
  dawn: -2,
  sunrise: 2.5,
  morning: 22,
  noon: 62,
  afternoon: 35,
  golden: 9,
  sunset: 3.2,
  dusk: -2.5,
  night: -18,
};

/** Sun elevation in degrees for a named time or an hour (0 to 24, solar noon at 12). */
export function sunElevation(time: TimeOfDay, latitudeMax = 62): number {
  if (typeof time === "string") {
    const e = NAMED_ELEVATION[time];
    if (e === undefined) throw new Error(`physia: unknown time "${time}". Use ${Object.keys(NAMED_ELEVATION).join(", ")} or an hour 0 to 24.`);
    return e;
  }
  // Simple day curve: sunrise 6, sunset 18.
  const h = ((time % 24) + 24) % 24;
  return Math.sin(((h - 6) / 12) * Math.PI) * latitudeMax;
}

/** Default azimuth (degrees): morning sun in the east, evening sun in the west. */
export function sunAzimuth(time: TimeOfDay): number {
  if (typeof time === "number") return 90 + ((time - 6) / 12) * 180;
  if (time === "dawn" || time === "sunrise" || time === "morning") return 100;
  if (time === "noon") return 180;
  return 250;
}

/** Unit vector pointing at the sun. y is up, azimuth measured from +z toward +x. */
export function sunDirection(elevationDeg: number, azimuthDeg: number, target = new THREE.Vector3()): THREE.Vector3 {
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  return target.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
}

const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];

/**
 * Colour of direct sunlight after the trip through the air (linear RGB, max channel 1),
 * plus an intensity multiplier that drops to zero as the sun sets.
 */
export function sunLight(elevationDeg: number, turbidity = 2.5, rayleigh = 1): { color: THREE.Color; intensity: number } {
  const zenith = THREE.MathUtils.degToRad(90 - Math.max(elevationDeg, -2));
  const cosZ = Math.max(Math.cos(Math.min(zenith, Math.PI / 2)), 0);
  const inv = 1 / (cosZ + 0.15 * Math.pow(Math.max(93.885 - (Math.min(zenith, Math.PI / 2) * 180) / Math.PI, 0.001), -1.253));
  const sR = 8.4e3 * inv;
  const sM = 1.25e3 * inv;
  const c = 0.2 * turbidity * 10e-18;
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const betaR = TOTAL_RAYLEIGH[i] * rayleigh;
    const betaM = 0.434 * c * MIE_CONST[i] * 0.005;
    out[i] = Math.exp(-(betaR * sR + betaM * sM));
  }
  const m = Math.max(out[0], out[1], out[2], 1e-6);
  const color = new THREE.Color(out[0] / m, out[1] / m, out[2] / m);
  // Fade out across the horizon; the sky keeps glowing a little longer.
  const horizon = THREE.MathUtils.smoothstep(elevationDeg, -1.5, 4);
  const intensity = m * horizon;
  return { color, intensity };
}
