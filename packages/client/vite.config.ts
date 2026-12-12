import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset paths, so the build also works from a sub-path or straight from disk.
  base: "./",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 7000 },
  worker: { format: "es" },
  server: { proxy: { "/ws": { target: "ws://localhost:8787", ws: true } } },
});
