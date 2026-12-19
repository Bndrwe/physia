// An oxidised copper sculpture on a granite plinth: the example from the Physia spec.
import { Scene, Nature, Geometry, Material } from "physia";

export function copper(canvas: string, quality: any, time: any = "golden") {
  const scene = new Scene({
    quality,
    seed: "copper",
    camera: { position: [8.5, 3.6, 10.5], target: [0, 2.6, 0], focalLength: 50, aboveGround: true },
    shadowArea: 14,
  });

  const object = Geometry.sphere(2)
    .subtract(Geometry.cylinder(0.5, 4))
    .smooth(0.1)
    .weather(0.3)
    .turn(1.15, 0.5, 0); // tip it so the bore faces the camera
  object.material(Material.copper().oxidize(0.4).scratch(0.2));

  const plinth = Geometry.box(3.2, 1.1, 3.2, 0.05)
    .weather(0.12)
    .material(Material.granite().dirt(0.35))
    .onGround(0, 0);

  scene.add(
    Nature.terrain({ size: 160, elevation: 10, erosion: 0.4, ruggedness: 0.3, valley: 0.9 }),
    plinth,
    object.onGround(0, 0, 1.0),
    Nature.rocks({ count: 40, size: 0.7, area: [0, 0, 22] }),
    Nature.forest({ species: "spruce", density: 0.5, area: [0, 0, 80] }),
  );
  scene.atmosphere({ time, fog: 0.1 });
  return scene.mount(canvas);
}
