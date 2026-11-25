import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));
const packages = path.resolve(root, "../../packages");

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: {
      "@zonefire/core": path.resolve(packages, "core/src/index.ts"),
      "@zonefire/engine-audio": path.resolve(packages, "engine-audio/src/index.ts"),
      "@zonefire/engine-flame": path.resolve(packages, "engine-flame/src/index.ts"),
      "@zonefire/presets": path.resolve(packages, "presets/src/index.ts"),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
  },
});
