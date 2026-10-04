#!/usr/bin/env node
// Enforces the package dependency rules from .plan/02-architecture.md.
// Every `@himyc/*` import in src/ must be allowed by RULES; every import (src/ and test/)
// must be declared in package.json.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RULES = {
  schema: [],
  inventory: ["schema"],
  sources: ["schema"],
  models: ["schema"], // errors + JSON Schema helpers only; never story types or prompts
  pipeline: ["schema", "inventory", "models"],
  qa: ["schema", "models", "inventory"],
  store: ["schema"],
  server: ["schema", "sources", "inventory", "pipeline", "qa", "models", "store", "export"],
  export: ["schema"],
  fixtures: ["schema", "inventory"],
  "apps/cli": ["schema", "sources", "inventory", "models", "pipeline", "server", "store", "export"],
  "apps/web": ["schema"],
};

const root = fileURLToPath(new URL("..", import.meta.url));
const errors = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

for (const [key, allowed] of Object.entries(RULES)) {
  const dir = key.includes("/") ? join(root, key) : join(root, "packages", key);
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  } catch {
    continue; // package not created yet
  }
  const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  for (const sub of ["src", "test"]) {
    let files = [];
    try {
      files = walk(join(dir, sub));
    } catch {}
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/from\s+["']@himyc\/([a-z-]+)/g)) {
        const target = m[1];
        const rel = file.slice(root.length);
        // Tests may wire real packages together (integration tests); only src/ is ruled.
        if (sub === "src" && !allowed.includes(target)) {
          errors.push(`${rel}: '${key}' may not import @himyc/${target}`);
        } else if (!declared.has(`@himyc/${target}`)) {
          errors.push(`${rel}: @himyc/${target} is not declared in ${key}/package.json`);
        }
      }
    }
  }
}

// Names that differ only in case (`library.ts` next to `Library.tsx`) resolve to the
// same module on case-insensitive file systems (macOS, Windows) and break the build there.
{
  const { execFileSync } = await import("node:child_process");
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  const byKey = new Map();
  for (const f of tracked) {
    const slash = f.lastIndexOf("/");
    const dir = f.slice(0, slash + 1);
    const stem = f.slice(slash + 1).replace(/\.[^/]*$/, "");
    const key = `${dir}${stem}`.toLowerCase();
    const names = byKey.get(key) ?? new Set();
    names.add(`${dir}${stem}`);
    byKey.set(key, names);
  }
  for (const names of byKey.values())
    if (names.size > 1)
      errors.push(`names differ only in case (breaks macOS/Windows): ${[...names].join(", ")}`);
}

if (errors.length) {
  console.error(`Dependency rule violations:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("dependency rules: ok");
