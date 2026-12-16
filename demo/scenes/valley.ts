// A pine valley with a lake at sunset. The whole scene is the code below.
import { Scene, Nature } from "physia";

export function valley(canvas: string, quality: any, time: any = "sunset") {
  const scene = new Scene({
    targetFPS: 60,
    quality,
    seed: "valley",
    camera: { position: [-150, 18, 150], target: [40, 6, -40], focalLength: 32 },
  });

  scene.add(
    Nature.terrain({ size: 500, elevation: 80, erosion: 0.6 }),
    Nature.forest({ species: "pine", density: 0.8 }),
    Nature.lake({ reflections: true, clarity: 0.8 }),
    Nature.rocks({ count: 90, size: 2.4 }),
  );

  scene.atmosphere({ time, fog: 0.2, clouds: true });
  return scene.mount(canvas);
}
