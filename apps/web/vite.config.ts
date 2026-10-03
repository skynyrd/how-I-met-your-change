import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig({
  plugins: [react()],
  // fixtures live in packages/fixtures/data (fixture mode, Epic 02)
  server: { fs: { allow: [root] }, port: 5173, strictPort: false },
  css: { modules: { localsConvention: "camelCaseOnly" } },
  build: { target: "es2022", sourcemap: true },
  worker: { format: "es" },
});
