import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
const resolve = (...p: string[]) => fileURLToPath(new URL(p.slice(1).join("/"), import.meta.url));

export default defineConfig(({ mode }) => {
  if (mode === "demo") {
    return {
      root: "demo",
      base: "./",
      resolve: { alias: { physia: resolve("", "src/index.ts") } },
      build: { outDir: resolve("", "dist-demo"), emptyOutDir: true },
    };
  }
  if (mode === "development") {
    return {
      root: "demo",
      resolve: { alias: { physia: resolve("", "src/index.ts") } },
      server: { host: true },
    };
  }
  return {
    build: {
      lib: { entry: resolve("", "src/index.ts"), formats: ["es"], fileName: () => "physia.js" },
      rollupOptions: { external: [/^three/] },
      sourcemap: true,
    },
  };
});
