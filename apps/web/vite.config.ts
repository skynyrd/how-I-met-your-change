import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig({
  plugins: [react()],
  // fixtures live in packages/fixtures/data (fixture mode, Epic 02)
  server: {
    fs: { allow: [root] },
    port: 5173,
    strictPort: false,
    // `himyc open --dev --port 5174` serves the API; Vite serves the UI with HMR
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.HIMYC_PORT ?? 5174}`, changeOrigin: true },
    },
  },
  css: { modules: { localsConvention: "camelCaseOnly" } },
  build: {
    target: "es2022",
    sourcemap: false,
    // ELK (diagram layout) is one large, lazily loaded chunk by design
    chunkSizeWarningLimit: 2000,
    // fonts stay files: the engine's CSP allows `font-src 'self'` only
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
  },
  worker: { format: "es" },
});
