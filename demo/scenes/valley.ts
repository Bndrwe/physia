// A pine valley with a lake at sunset, seen standing in the grass on the shore.
// The whole scene is the code below.
import { Scene, Nature } from "physia";

export function valley(canvas: string, quality: any, time: any = "sunset") {
  const scene = new Scene({ targetFPS: 60, quality, seed: "valley", shadowArea: 260, cinema: { fStop: 5.6 } });
  const stand: [number, number] = [128, -16];
  // a slow walk toward the water at eye height
  scene.shot((t) => {
    const x = stand[0] - 0.45 * t, z = stand[1] + 0.1 * t;
    return { position: [x, scene.heightAt(x, z) + 1.65, z], target: [-200, 6, 34], focalLength: 26 };
  });

  scene.add(
    Nature.terrain({ size: 500, elevation: 80, erosion: 0.6 }),
    Nature.forest({ species: "pine", density: 0.8 }),
    Nature.lake({ reflections: true, clarity: 0.8 }),
    Nature.rocks({ count: 90, size: 2.4 }),
    Nature.grass({ area: [stand[0] - 10, stand[1], 45], focus: stand, kind: "meadow", height: 0.55, wind: 0.35, density: 650, max: 600000 }),
  );

  scene.atmosphere({ time, fog: 0.2, clouds: true });
  return scene.mount(canvas);
}
