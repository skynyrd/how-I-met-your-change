import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The offline reader (Epic 16, D16.1–D16.3): the same components as the live
 * reader, built into ONE html template — script and styles inline, no fonts
 * (the exporting reader embeds the current theme's), no Shiki and no ELK
 * (highlighting and diagram layouts are precomputed into the file).
 * Output: dist/export/reader.html, which the engine serves at /export/reader.html.
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Nothing leaves the file and only its own script runs (D16.2). */
const csp = (scriptHash: string) =>
  [
    "default-src 'none'",
    `script-src '${scriptHash}'`,
    // React sets style attributes; the themes are a <style> written at start
    "style-src 'unsafe-inline'",
    "img-src data:",
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%23F6F2EA'/%3E%3Cpath d='M9 22 L23 10' stroke='%23D2461B' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E";

function offlinePage(): Plugin {
  return {
    name: "himyc-offline-page",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const files = Object.values(bundle);
      const chunks = files.filter((f) => f.type === "chunk");
      const entry = chunks[0];
      if (chunks.length !== 1 || !entry?.isEntry)
        this.error(`expected one script, got ${chunks.map((c) => c.fileName).join(", ")}`);
      const strays = files.filter((f) => f.type === "asset" && !f.fileName.endsWith(".css"));
      if (strays.length)
        this.error(`would not be inlined: ${strays.map((f) => f.fileName).join(", ")}`);
      const css = files
        .flatMap((f) =>
          f.type === "asset" && f.fileName.endsWith(".css") ? [String(f.source)] : [],
        )
        .join("\n");
      // keep the HTML parser inside the script: no "</script" or "<!--" in its text
      const js = entry.code.replace(/<(\/?script|!--)/gi, "\\x3C$1");
      const hash = `sha256-${createHash("sha256").update(js).digest("base64")}`;
      const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp(hash)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="How I Met Your Change">
<title>How I Met Your Change</title>
<link rel="icon" href="${ICON}">
<style>${css.replace(/<\/style/gi, "")}</style>
<style id="himyc-fonts"></style>
</head>
<body>
<div id="root"></div>
<script type="application/json" id="himyc-export">null</script>
<script type="module">${js}</script>
</body>
</html>
`;
      for (const name of Object.keys(bundle)) delete bundle[name];
      this.emitFile({ type: "asset", fileName: "reader.html", source: html });
    },
  };
}

export default defineConfig({
  plugins: [react(), offlinePage()],
  publicDir: false,
  resolve: {
    alias: [
      { find: /^shiki$/, replacement: here("src/export/stubs/shiki.ts") },
      // no highlight worker either: a worker would be a second file
      { find: /^\.\/highlightClient$/, replacement: here("src/export/stubs/highlightClient.ts") },
      { find: /^elkjs\/lib\/elk\.bundled\.js$/, replacement: here("src/export/stubs/elk.ts") },
    ],
  },
  css: { modules: { localsConvention: "camelCaseOnly" } },
  build: {
    outDir: "dist/export",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: () => true,
    chunkSizeWarningLimit: 4000,
    rolldownOptions: {
      input: here("src/export/reader.tsx"),
      output: { codeSplitting: false, entryFileNames: "reader.js" },
    },
  },
});
