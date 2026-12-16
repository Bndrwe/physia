import { valley } from "./scenes/valley";
import { copper } from "./scenes/copper";

const params = new URLSearchParams(location.search);
const name = params.get("scene") ?? "valley";
const quality = params.get("quality") ?? "adaptive";
const scenes: Record<string, (c: string, q: any, t?: any) => any> = { valley, copper };
const time = params.get("time") ?? undefined;

const scene = (scenes[name] ?? valley)("#app", quality, time && !isNaN(Number(time)) ? Number(time) : time);
(window as any).physia = scene;
const vec = (k: string) => params.get(k)?.split(",").map(Number) as [number, number, number] | undefined;
if (params.has("cam")) {
  // y values below -500 mean "this many metres above the ground" (capture helper)
  const fix = (v?: [number, number, number]) => v && (v[1] < -500 ? [v[0], scene.heightAt(v[0], v[2]) + (-v[1] - 1000), v[2]] : v) as [number, number, number];
  scene.view({ position: fix(vec("cam")), target: fix(vec("look")), fov: params.has("fov") ? Number(params.get("fov")) : undefined });
}
console.log("water", scene.waterLevel, "h(0,0)", scene.heightAt(0, 0));

const hud = document.getElementById("hud")!;
if (params.has("capture")) {
  scene.stop();
  hud.remove();
} else {
  setInterval(() => {
    const s = scene.stats;
    hud.textContent = `${s.fps} fps · ${s.tier} · ${Math.round(s.resolutionScale * 100)}% · ${(s.triangles / 1e6).toFixed(2)}M tris · built in ${s.buildMs} ms`;
  }, 500);
}
(window as any).physiaReady = true;
