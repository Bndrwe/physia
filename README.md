# Physia

Photoreal 3D scenes from code alone. Physia is a procedural graphics library on top of three.js: you describe terrain, forests, lakes, sky, shapes and materials in a few lines of TypeScript, and it builds the geometry, shaders and lighting for you. No models, no texture files, no modeling software.

![Pine valley at sunset](docs/images/valley-sunset.jpg)

> Status: early preview (phase 1). The API will change. Not yet published to npm.

## Quick start

```ts
import { Scene, Nature } from "physia";

const scene = new Scene({ targetFPS: 60, quality: "adaptive" });

scene.add(
  Nature.terrain({ size: 500, elevation: 80, erosion: 0.6 }),
  Nature.forest({ species: "pine", density: 0.8 }),
  Nature.lake({ reflections: true, clarity: 0.8 }),
);

scene.atmosphere({ time: "sunset", fog: 0.2, clouds: true });
scene.mount("#canvas");
```

That is the whole valley scene above. Everything in it (the eroded landform, the trees, the water, the clouds, the light) is generated at load time from those calls.

## Shapes and materials

Shapes are signed distance fields, so booleans and blends never break. They are meshed once at a resolution chosen for the device.

```ts
import { Geometry, Material } from "physia";

const object = Geometry.sphere(2)
  .subtract(Geometry.cylinder(0.5, 4))
  .smooth(0.1)
  .weather(0.3);

object.material(Material.copper().oxidize(0.4).scratch(0.2));
scene.add(object.onGround(0, 0, 1));
```

![Oxidised copper sculpture](docs/images/copper.jpg)

Materials are procedural PBR shaders. Each preset is a starting point, and every modifier returns the material so calls chain:

| Group | Presets |
| --- | --- |
| Metal | `copper` `brass` `bronze` `gold` `silver` `steel` `iron` `aluminum` `chrome` |
| Stone | `granite` `marble` `sandstone` `slate` `basalt` `rock` `concrete` |
| Wood | `oak` `walnut` `pine` |
| Other | `plastic(color)` `rubber(color)` `ceramic(color)` `paint(color)` `fabric(color)` `glass(tint)` |

Modifiers: `.oxidize(a)` `.rust(a)` `.scratch(a)` `.dirt(a)` `.wet(a)` `.wear(a)` `.rough(v)` `.polish(a)` `.color(c)` `.scale(s)` `.bump(v)` `.varnish(a)` `.seed(n)`.

Weathering uses the shape itself: crevices collect patina and dirt, convex edges get worn and polished.

### Shape API

Primitives: `sphere` `box` `cylinder` `capsule` `torus` `cone` `ellipsoid` `rock(size, seed)` `custom(sdf, halfSize)`.

Operations (each returns a new shape): `union` / `add`, `subtract`, `intersect`, `smooth(r)`, `inflate(d)`, `weather(a)`, `displace(a, freq)`, `shell(t)`, `twist(r)`, `bend(r)`, `translate`, `rotate`, `scale`.

Placement (on the shape you add): `material(m)`, `at(x, y, z)`, `onGround(x, z, lift)`, `turn(x, y, z)`, `detail(cells)`, `noShadow()`.

## Nature

| Call | Main options |
| --- | --- |
| `Nature.terrain()` | `size`, `elevation`, `erosion`, `ruggedness`, `valley`, `snowLine`, `rockSlope`, `dryness`, `horizon`, `seed` |
| `Nature.forest()` | `species` (`pine`, `spruce`, `fir`), `density`, `height`, `area`, `treeLine`, `maxSlope`, `color`, `seed` |
| `Nature.lake()` | `center`, `radius`, `depth`, `reflections`, `clarity`, `wind`, `color` |
| `Nature.rocks()` | `count`, `size`, `area`, `material`, `seed` |
| `Nature.grass()` | `area` `[x, z, radius]`, `focus`, `kind` (`dry`, `green`, `meadow`), `height`, `density`, `wind`, `avoid`, `max`, `seed` |

Terrain is a heightfield shaped by droplet hydraulic erosion and thermal erosion, with a far horizon of larger ranges. Forests only grow where slope, altitude and water allow. Lakes carve their own basin. Grass is real blade geometry, densest where the camera stands: blades clump into tussocks, lean, pale toward their tips, darken at the base, glow when the sun is behind them and sway in travelling gusts. Trees, rocks and buildings keep clear of the whole camera path, so a moving shot never passes through anything.

## Cities

![Shanghai at blue hour](docs/images/shanghai.jpg)

```ts
scene.add(
  Urban.land({ size: 4500, height: (x, z) => riverBank(x, z), sea: 0, streets: { spacing: 120, angle: 8 } }),
  Urban.tower({ position: [1060, 300], height: 632, shape: "triangle", taper: 0.62, twist: 120 }),
  Urban.city({ center: [1500, 600], radius: 1500, height: [25, 240], downtown: [1000, 250] }),
);
scene.atmosphere({ time: "dusk", fog: 0.07 });
```

| Call | Main options |
| --- | --- |
| `Urban.land()` | `size`, `height(x, z)`, `sea`, `streets` (`spacing`, `width`, `angle`), `sprawl`, `dryness`, `wind` |
| `Urban.city()` | `center`, `radius`, `height`, `downtown`, `spread`, `density`, `style` (`modern`, `residential`, `historic`, `mixed`), `colors`, `avoid`, `seed` |
| `Urban.tower()` | `position`, `height`, `width`, `shape` (`box`, `rounded`, `circle`, `triangle`, `octagon`), `taper`, `twist`, `tiers`, `crown`, `style`, `glass`, `color`, `lit`, `floodlit` |
| `Urban.row()` | `from`, `to`, `depth`, `height`, `style`, `colors`, `floodlit` |
| `Urban.bridge()` | `from`, `to`, `deck`, `towerHeight`, `towers`, `width`, `color` |
| `Urban.mast()` | `position`, `height`, `pods`, `color`, `glow` |
| `Urban.promenade()` | `path`, `width`, `side`, `level`, `wet` (0 dry to 1 puddles), `lamps`, `wall`, `color` |
| `Urban.boat()` | `path`, `speed`, `length`, `offset`, `color`, `lights` |

`Urban.land({ detail: { center, size, cell } })` adds a 1 m ground mesh around where you stand, so the exact height function holds at your feet. A rain wet promenade mirrors the skyline and its lamps through a real planar reflection; damp stone gives a soft smear, puddles a sharp one.

Land is a heightfield you describe with a function, with sea, streets, street lights and traffic drawn in its shader. Cities fill the street grid with lots and buildings, taller towards `downtown`. Facades are procedural: glass curtain walls, offices, flats or stone, with floors, mullions and rooms whose lights come on at dusk. Everything lights itself from the same sky, so the same scene works at noon or at night.

![Golden Gate in fog](docs/images/sanfrancisco.jpg)

## Atmosphere

```ts
scene.atmosphere({ time: "golden", fog: 0.15, clouds: 0.5 });
```

`time` is `dawn`, `sunrise`, `morning`, `noon`, `afternoon`, `golden`, `sunset`, `dusk`, `night`, or a sun elevation in degrees. Other options: `sunAzimuth`, `fog` (ground fog, which drifts in banks), `haze` (distant air), `fogHeight`, `clouds`, `cloudDensity`, `turbidity`, `exposure`, `sunDisc`.

The sky is a physical scattering model. Physia measures it and sets sun strength, ambient light, exposure and bloom from it, so a noon scene and a sunset scene both come out correctly exposed without tuning. Distant terrain gets aerial perspective (height fog plus clear air haze and sun glow), and the same sky, clouds and ground feed the reflections on metals and water.

## Camera

```ts
new Scene({
  camera: { position: [-150, 18, 150], target: [40, 6, -40], focalLength: 32, aboveGround: true },
});
scene.view({ position, target, fov });
scene.heightAt(x, z); // terrain height under a point
```

`focalLength` is in millimetres on a full frame sensor. `aboveGround` treats the y values as heights above the terrain.

A shot is a camera move written as a function of time, so it is part of the scene like the waves and boats:

```ts
scene.shot((t) => {
  const x = 128 - 0.45 * t, z = -16 + 0.1 * t;               // a slow walk
  return { position: [x, scene.heightAt(x, z) + 1.65, z], target: [-200, 6, 34], focalLength: 26 };
});
```

Real photos are taken where a person stands, at eye height, with something close in front of the lens. Scenes read far more real that way than from a drone's view.

## Film quality frames

```ts
new Scene({ cinema: { fStop: 5.6 } });
scene.capture(2.0, { samples: 16 });   // the finished frame for t = 2 s is on the canvas
```

`capture(time)` renders one finished frame from many sub-frames, like an offline renderer. Each sub-frame moves the sample point inside the pixel (anti-aliasing), the start point on the lens aperture (thin lens depth of field, focused on the camera target or `focus` metres) and the moment inside the shutter (motion blur from the real path of everything that moves). Sub-frames are averaged in linear HDR before bloom and tone mapping. Options: `samples` (default 16), `shutter` (fraction of a frame, default 0.5), `fps` (24), `fStop`, `focus`. Everything is driven by one deterministic time, so a frame renders the same on every run and a sequence can be rendered frame by frame offline. Screen-space sun shafts fan out from the sun when it is in or near the frame.

## Sound

```ts
import { Sound } from "physia";
const { left, right, sampleRate } = Sound.synthesize({
  duration: 3, listener: (t) => shotAt(t), wind: 0.7, rustle: 0.9, rain: 0.3, water: 0.5, city: 0.4, birds: 0.5,
  sources: [{ kind: "engine", at: (t) => boatAt(t) }],
});
const wav = Sound.toWav(left, right, sampleRate);
```

Sound is synthesized from the scene, with no recordings: wind is filtered noise whose loudness follows the same gusts that bend the grass at the listener, rain is thousands of tiny drop transients, water laps in slow swells, and moving sources are attenuated and panned from where they are relative to the camera at every moment.

## Photo mode (path traced)

```ts
import { Photo } from "physia";
const sky = Photo.skyTexture({ sun, turbidity: 2.2, clouds });       // single scattering Rayleigh + Mie sky
const ground = Photo.terrainMesh(height, color, { focus: [x, z], extent: 9000, resolution: 900, near: 0.25 });
const trees = new Photo.Soup();
Photo.conifer(trees, x, y, z, { height: 24, color: [0.03, 0.05, 0.03] }, rand);
const photo = new Photo.PhotoRenderer(renderer, { haze: 26000, exposure: 2 });
photo.setScene(scene, camera);
photo.sample(80);   // average 80 path traced samples
photo.present();    // haze, AgX, vignette, grain, light denoise
```

For stills that need to pass as photographs, Physia can path trace the scene instead of rasterizing it. Light bounces between surfaces, sun shadows are soft from the sun's real size, water reflects the whole world rather than a screen-space copy, and the sky lights the shade with its own blue. The renderer is [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) on WebGL; Physia adds the code-made content it traces:

- a physically based sky, integrated from Rayleigh and Mie scattering, with sunlit clouds, used as both background and light
- terrain meshed on a grid whose cells grow with distance, from 25 cm at your feet to tens of metres at the horizon, colored by slope, height and wetness
- conifers grown whorl by whorl with drooping, upturned branch fronds, birches with leaf clusters, curved grass blades, reeds and lumpy stones, each with its own size, lean, gaps and color
- city pieces: facade textures drawn per window (curtain wall glass, office stone, residential, stucco) with blinds, reveals, rain streaks and optional lit interiors, plus builders for prisms, lofted and twisting towers, spheres, tubes and beams, all with UVs in metres so one facade tiles any building
- ground fog ray marched once per view, with a billowing top and sunlit edges, and ozone in the sky model so twilight skies keep their blue
- a finishing pass with aerial perspective that thins with altitude, a firefly clamp, edge-aware denoising, lens glare, AgX tone mapping, a vignette and film grain

```ts
const glass = Photo.facade("glass", { seed: 3, lit: 0.3 });          // night: 30% of windows lit
const towers = new Photo.UVSoup();
Photo.prism(towers, Photo.rect(x, z, 40, 30), 0, 180, [1, 1, 1], { w: glass.tileW, h: glass.tileH });
scene.add(towers.mesh(glass.material, "towers"));
```

Distant forest is drawn as a canopy surface instead of individual trees, which is what a camera resolves at that range anyway. On a laptop GPU a 720p frame converges in seconds; in software rendering it takes about half a second per sample per 100k pixels. Three scenes ship: the lake (`demo/pt/lake.ts`, `/pt/index.html`), the Golden Gate at sunset from the Marin Headlands with a fog bank rolling in (`demo/pt/sf.ts`, `/pt/sf.html`) and Lujiazui from the Bund at blue hour (`demo/pt/shanghai.ts`, `/pt/shanghai.html`).

## Hardware adaptive quality

`quality` is `"adaptive"` (default), `"low"`, `"medium"`, `"high"` or `"ultra"`.

On mount Physia reads the GPU, core count and memory to pick a starting tier. The tier sets mesh and erosion resolution, tree counts and level of detail distance, shadow map size, shader noise octaves, multisampling, bloom and water reflection resolution. In adaptive mode a controller then watches frame times against `targetFPS`, lowers the render resolution first, and drops or raises a tier when resolution alone is not enough. A tier change at runtime only switches render settings (bloom, shadows); geometry built at load time stays as it is for now. `scene.stats` reports FPS, tier and pixel ratio.

## Writing scenes with AI

The API is designed to be easy for a language model to write correctly:

- One import, a handful of verbs (`Nature.*`, `Geometry.*`, `Material.*`, `scene.add`, `scene.atmosphere`, `scene.mount`).
- Every option has a sensible default and real world units (metres, degrees, millimetres).
- Shapes and materials are immutable chains, so there is no ordering trap.
- Material amounts are plain 0 to 1 numbers and are clamped, so a wrong guess still renders.

A prompt like "a pine valley with a lake at sunset" maps directly onto the quick start code.

## Running the demo

```sh
npm install
npm run dev          # http://localhost:5173/?scene=valley (also copper, shanghai, sanfrancisco)
npm test             # unit tests (vitest)
npm run build        # library build into dist/
```

Demo URL parameters: `scene` (`valley`, `copper`, `shanghai`, `sanfrancisco`), `time`, `quality`, `cam=x,y,z`, `look=x,y,z`, `fov`.

## Limitations today

Honest notes on where this preview falls short:

- WebGL only through three.js. The WebGPU backend, Rust/WASM compiler and worker based generation in the roadmap are not started.
- Generation runs on the main thread. The valley takes a few seconds to build on a laptop.
- In the realtime renderer, trees seen from a few metres still look like layered cards, so the demo shots keep them back. Photo mode trees are real geometry.
- Only conifers, birches and grass. No shrubs or rivers yet.
- Photo mode is for stills: it needs many seconds per frame even on a GPU, and in software rendering a clean 720p still takes most of an hour. Wind and moving water are not path traced yet.
- Buildings are lofted shells with shader facades. There are no interiors, balconies or street furniture yet, and city streets read as a grid of lights rather than modelled roads with cars.
- `onGround` uses the shape's unrotated bounds, so a heavily rotated shape may sit slightly high or low.
- The `ambientOcclusion` quality flag is reserved; there is no AO pass yet (cavity shading in materials covers some of it).
- Frame rate targets have only been measured in software rendering so far; real laptop numbers are still to come.

## Roadmap

1. Core scene API and three.js integration (this release)
2. Procedural geometry: SDF operations (started here)
3. Procedural PBR materials (started here)
4. Nature: more biomes, broadleaf trees, shrubs, rivers, weather (grass started here)
5. Graphics compiler: one definition to many levels of detail, workers
6. WebGPU backend with WGSL / TSL
7. Rust and WASM for heavy generation
8. Tooling, docs and AI scene authoring

## License

MIT
