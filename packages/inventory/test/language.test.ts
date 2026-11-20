// Per-language behaviour of the inventory (Epic 05), one fixture per language.
//
// Symbol-level splitting (tree-sitter) is not built yet: a unit is a hunk and
// its symbol is git's hunk-header hint (D5.2 fallback). What IS language
// specific today is detection, comment lines and import lines, which decide
// the comment-only / import-only unit signals. Each fixture is one file with
// three hunks — an import, a comment, a code change inside a symbol — and the
// test checks the signals and the fallback symbol of each.
import { describe, expect, it } from "vitest";
import {
  buildInventory,
  detectLanguage,
  isCommentLine,
  isImportLine,
  isStrictImportLine,
} from "../src";

interface Fixture {
  lang: string;
  path: string;
  /** An import line added below an existing one (absent: the language has no import rule). */
  imports?: [kept: string, added: string];
  comment: [old: string, now: string];
  code: [old: string, now: string];
  /** The enclosing symbol, as git prints it in the hunk header. */
  symbol: string;
}

const FIXTURES: Fixture[] = [
  {
    lang: "typescript",
    path: "src/total.ts",
    imports: ['import { a } from "./a";', 'import { b } from "./b";'],
    comment: ["// Adds the parts.", "// Adds every part."],
    code: ["  return a;", "  return a + b;"],
    symbol: "export function total(a: number, b: number) {",
  },
  {
    lang: "tsx",
    path: "src/View.tsx",
    imports: ['import React from "react";', 'import { useState } from "react";'],
    comment: ["/* old layout */", "/* new layout */"],
    code: ["  return <p>{a}</p>;", "  return <p>{a + b}</p>;"],
    symbol: "export function View({ a, b }: Props) {",
  },
  {
    lang: "javascript",
    path: "lib/total.mjs",
    imports: ['const a = require("./a");', 'const b = require("./b");'],
    comment: [" * Adds the parts.", " * Adds every part."],
    code: ["  return a;", "  return a + b;"],
    symbol: "function total(a, b) {",
  },
  {
    lang: "jsx",
    path: "src/View.jsx",
    imports: ['import React from "react";', 'export { helper } from "./helper";'],
    comment: ["// old", "// new"],
    code: ["  return <p>{a}</p>;", "  return <p>{a + b}</p>;"],
    symbol: "export function View({ a, b }) {",
  },
  {
    lang: "python",
    path: "app/total.py",
    imports: ["import os", "from decimal import Decimal"],
    comment: ["    # Adds the parts.", "    # Adds every part."],
    code: ["    return a", "    return a + b"],
    symbol: "def total(a, b):",
  },
  {
    lang: "go",
    path: "pkg/total.go",
    imports: ['\t"fmt"', '\tstr "strings"'],
    comment: ["// Total adds the parts.", "// Total adds every part."],
    code: ["\treturn a", "\treturn a + b"],
    symbol: "func Total(a, b int) int {",
  },
  {
    lang: "rust",
    path: "src/total.rs",
    imports: ["use std::fmt;", "extern crate serde;"],
    comment: ["/// Adds the parts.", "/// Adds every part."],
    code: ["    a", "    a + b"],
    symbol: "pub fn total(a: i32, b: i32) -> i32 {",
  },
  {
    lang: "java",
    path: "src/main/java/Total.java",
    imports: ["import java.util.List;", "import java.util.Map;"],
    comment: ["    // Adds the parts.", "    // Adds every part."],
    code: ["    return a;", "    return a + b;"],
    symbol: "public int total(int a, int b) {",
  },
  {
    lang: "kotlin",
    path: "src/Total.kt",
    imports: ["import kotlin.math.max", "import kotlin.math.min"],
    comment: ["// old", "// new"],
    code: ["    return a", "    return a + b"],
    symbol: "fun total(a: Int, b: Int): Int {",
  },
  {
    lang: "scala",
    path: "src/Total.scala",
    imports: ["import scala.util.Try", "import scala.util.Success"],
    comment: ["// old", "// new"],
    code: ["    a", "    a + b"],
    symbol: "def total(a: Int, b: Int): Int = {",
  },
  {
    lang: "csharp",
    path: "src/Total.cs",
    imports: ["using System;", "using System.Linq;"],
    comment: ["/// <summary>Adds the parts.</summary>", "/// <summary>Adds every part.</summary>"],
    code: ["        return a;", "        return a + b;"],
    symbol: "public int Total(int a, int b)",
  },
  {
    lang: "ruby",
    path: "lib/total.rb",
    imports: ['require "json"', 'require_relative "parts"'],
    comment: ["  # Adds the parts.", "  # Adds every part."],
    code: ["    sum = a", "    sum = a + b"],
    symbol: "def total(a, b)",
  },
  {
    lang: "php",
    path: "src/Total.php",
    imports: ["use App\\Models\\User;", "require_once 'parts.php';"],
    comment: ["    # old", "    // new"],
    code: ["        return $a;", "        return $a + $b;"],
    symbol: "public function total($a, $b)",
  },
  {
    lang: "swift",
    path: "Sources/Total.swift",
    imports: ["import Foundation", "import Combine"],
    comment: ["// old", "// new"],
    code: ["    return a", "    return a + b"],
    symbol: "func total(a: Int, b: Int) -> Int {",
  },
  {
    lang: "dart",
    path: "lib/total.dart",
    imports: ["import 'package:a/a.dart';", "export 'src/b.dart';"],
    comment: ["// old", "// new"],
    code: ["  return a;", "  return a + b;"],
    symbol: "int total(int a, int b) {",
  },
  {
    lang: "c",
    path: "src/total.c",
    imports: ["#include <stdio.h>", '#include "parts.h"'],
    comment: ["/* Adds the parts. */", "/* Adds every part. */"],
    code: ["    return a;", "    return a + b;"],
    symbol: "int total(int a, int b)",
  },
  {
    lang: "cpp",
    path: "src/total.cpp",
    imports: ["#include <vector>", "#include <string>"],
    comment: ["// old", "// new"],
    code: ["    return a;", "    return a + b;"],
    symbol: "int Totals::total(int a, int b)",
  },
  {
    lang: "elixir",
    path: "lib/total.ex",
    imports: ["alias MyApp.Repo", "import Ecto.Query"],
    comment: ["  # old", "  # new"],
    code: ["    a", "    a + b"],
    symbol: "def total(a, b) do",
  },
  // comment rules only
  {
    lang: "css",
    path: "web/button.css",
    comment: ["/* old */", "/* new */"],
    code: ["  color: red;", "  color: blue;"],
    symbol: ".button {",
  },
  {
    lang: "scss",
    path: "web/button.scss",
    comment: ["// old", "// new"],
    code: ["  color: red;", "  color: blue;"],
    symbol: ".button {",
  },
  {
    lang: "less",
    path: "web/button.less",
    comment: ["// old", "// new"],
    code: ["  color: red;", "  color: blue;"],
    symbol: ".button {",
  },
  {
    lang: "yaml",
    path: "deploy/app.yaml",
    comment: ["# old", "# new"],
    code: ["  retries: 3", "  retries: 5"],
    symbol: "spec:",
  },
  {
    lang: "toml",
    path: "config/app.toml",
    comment: ["# old", "# new"],
    code: ["retries = 3", "retries = 5"],
    symbol: "[client]",
  },
  {
    lang: "r",
    path: "analysis/total.r",
    comment: ["# old", "# new"],
    code: ["  a", "  a + b"],
    symbol: "total <- function(a, b) {",
  },
  {
    lang: "shellscript",
    path: "scripts/run.sh",
    comment: ["# old", "# new"],
    code: ['  echo "$a"', '  echo "$a $b"'],
    symbol: "run() {",
  },
  {
    lang: "docker",
    path: "Dockerfile.prod",
    comment: ["# old", "# new"],
    code: ["RUN make", "RUN make release"],
    symbol: "FROM node:22 AS build",
  },
  {
    lang: "make",
    path: "Makefile",
    comment: ["# old", "# new"],
    code: ["\tgo build", "\tgo build -trimpath"],
    symbol: "build:",
  },
  {
    lang: "hcl",
    path: "infra/main.tf",
    comment: ["# old", "// new"],
    code: ["  count = 1", "  count = 2"],
    symbol: 'resource "aws_instance" "web" {',
  },
  {
    lang: "sql",
    path: "db/report.sql",
    comment: ["-- old", "-- new"],
    code: ["  SELECT a", "  SELECT a + b"],
    symbol: "CREATE VIEW totals AS",
  },
  {
    lang: "lua",
    path: "scripts/total.lua",
    comment: ["-- old", "-- new"],
    code: ["  return a", "  return a + b"],
    symbol: "function total(a, b)",
  },
  {
    lang: "haskell",
    path: "src/Total.hs",
    comment: ["-- old", "-- new"],
    code: ["total a b = a", "total a b = a + b"],
    symbol: "module Total where",
  },
  {
    lang: "html",
    path: "web/index.html",
    comment: ["<!-- old -->", "<!-- new -->"],
    code: ["    <p>a</p>", "    <p>a and b</p>"],
    symbol: "<body>",
  },
  {
    lang: "xml",
    path: "conf/app.xml",
    comment: ["<!-- old -->", "<!-- new -->"],
    code: ["  <retries>3</retries>", "  <retries>5</retries>"],
    symbol: "<client>",
  },
];

/** A one-file diff: an import at the top, a comment at line 20, code at line 40. */
function fixtureDiff(f: Fixture): string {
  const hunks: string[] = [];
  if (f.imports) hunks.push(`@@ -1,2 +1,3 @@`, ` ${f.imports[0]}`, `+${f.imports[1]}`, " ");
  hunks.push(`@@ -20,3 +21,3 @@`, " ", `-${f.comment[0]}`, `+${f.comment[1]}`, " ");
  hunks.push(`@@ -40,3 +41,3 @@ ${f.symbol}`, " ", `-${f.code[0]}`, `+${f.code[1]}`, " ");
  return [
    `diff --git a/${f.path} b/${f.path}`,
    `--- a/${f.path}`,
    `+++ b/${f.path}`,
    ...hunks,
    "",
  ].join("\n");
}

const signals = (u: { signals: { signal: string }[] }) => u.signals.map((s) => s.signal);

describe("per-language fixtures", () => {
  it("cover every language with a comment or an import rule", () => {
    expect(FIXTURES.map((f) => f.lang).sort()).toEqual(
      [
        ...["typescript", "tsx", "javascript", "jsx", "python", "go", "rust", "java", "kotlin"],
        ...["scala", "csharp", "ruby", "php", "swift", "dart", "c", "cpp", "elixir", "css"],
        ...["scss", "less", "yaml", "toml", "r", "shellscript", "docker", "make", "hcl", "sql"],
        ...["lua", "haskell", "html", "xml"],
      ].sort(),
    );
  });

  describe.each(FIXTURES)("$lang ($path)", (f) => {
    it("is detected from the path", () => {
      expect(detectLanguage(f.path)).toBe(f.lang);
    });

    it("sorts the import, comment and code hunks into their own units", async () => {
      const inv = await buildInventory(fixtureDiff(f));
      expect(inv.files[0]!.language).toBe(f.lang);
      const units = inv.units;
      const [imp, comment, code] = f.imports ? units : [undefined, ...units];
      expect(units).toHaveLength(f.imports ? 3 : 2);
      if (imp) {
        expect(signals(imp)).toContain("import-only");
        expect(signals(imp)).not.toContain("comment-only");
      }
      expect(signals(comment!)).toContain("comment-only");
      expect(signals(comment!)).not.toContain("import-only");
      expect(signals(code!)).not.toContain("comment-only");
      expect(signals(code!)).not.toContain("import-only");
      // the fallback symbol: git's hunk-header hint, on the code unit only
      expect(code!.symbol).toEqual({ name: f.symbol, kind: "other", side: "both" });
      expect(comment!.symbol).toBeUndefined();
    });

    it("never takes its code lines for comments or imports", () => {
      for (const line of f.code) {
        expect(isCommentLine(line, f.lang), line).toBe(false);
        // (a lone identifier can continue an import list, so only strict imports count here)
        expect(isStrictImportLine(line, f.lang), line).toBe(false);
      }
      for (const line of f.comment) expect(isCommentLine(line, f.lang), line).toBe(true);
      if (f.imports)
        for (const line of f.imports) expect(isStrictImportLine(line, f.lang), line).toBe(true);
    });
  });
});

describe("language detection", () => {
  it.each([
    ["Dockerfile", "docker"],
    ["build/Dockerfile.dev", "docker"],
    ["Makefile", "make"],
    ["Gemfile", "ruby"],
    ["Rakefile", "ruby"],
    ["CMakeLists.txt", "cmake"],
    ["SRC/MAIN.TS", "typescript"],
    ["a.d.mts", "typescript"],
    ["x.pyi", "python"],
    ["schema.graphql", "graphql"],
    ["main.tf", "hcl"],
    ["build.gradle", "groovy"],
  ])("%s → %s", (path, lang) => {
    expect(detectLanguage(path)).toBe(lang);
  });

  it.each(["LICENSE", "bin/run", ".bashrc", "notes.xyz", "archive.tar.gz"])(
    "%s → unknown",
    (path) => {
      expect(detectLanguage(path)).toBeUndefined();
    },
  );
});

describe("comment and import lines", () => {
  it("treats blank lines as comments everywhere, other lines only with a known style", () => {
    expect(isCommentLine("   ", undefined)).toBe(true);
    expect(isCommentLine("// x", undefined)).toBe(false);
    // markdown and JSON have no comment style: a heading is content
    expect(isCommentLine("# Title", "markdown")).toBe(false);
    expect(isCommentLine("// x", "json")).toBe(false);
  });

  it("knows block comments and their continuation lines in C-like languages", () => {
    expect(isCommentLine("/**", "typescript")).toBe(true);
    expect(isCommentLine(" * text", "typescript")).toBe(true);
    expect(isCommentLine(" *", "typescript")).toBe(true);
    expect(isCommentLine(" */", "typescript")).toBe(true);
    expect(isCommentLine("a * b", "typescript")).toBe(false);
  });

  it("has no import rule for languages without one", () => {
    expect(isStrictImportLine("import x", undefined)).toBe(false);
    expect(isStrictImportLine("import x", "markdown")).toBe(false);
    expect(isImportLine("foo,", "markdown")).toBe(false);
  });

  it("accepts the continuation lines of a multi-line import, only beside a strict one", async () => {
    const diff = (lines: string[]) =>
      [
        "diff --git a/m.ts b/m.ts",
        "--- a/m.ts",
        "+++ b/m.ts",
        `@@ -1,1 +1,${lines.length + 1} @@`,
        ' import { z } from "./z";',
        ...lines.map((l) => `+${l}`),
        "",
      ].join("\n");
    const multi = await buildInventory(
      diff(["import {", "  a,", "  b as c,", '} from "./x";', ""]),
    );
    expect(signals(multi.units[0]!)).toContain("import-only");
    // continuation-looking lines alone are not an import
    const alone = await buildInventory(diff(["  a,", "  b,"]));
    expect(signals(alone.units[0]!)).not.toContain("import-only");
  });

  it("keeps the Go import block form", () => {
    for (const l of ["import (", '\t"fmt"', '\tlog "github.com/x/log"', ")"])
      expect(isImportLine(l, "go"), l).toBe(true);
  });

  it("does not call a C# using statement with a body an import", () => {
    expect(isStrictImportLine("using System.Text;", "csharp")).toBe(true);
    expect(isStrictImportLine("using (var s = Open()) {", "csharp")).toBe(false);
  });
});

describe("known misclassifications", () => {
  // Reported bugs: kept as expected failures so a fix shows up as a pass.

  it.fails("does not call a C-like code line that ends in a block comment a comment", () => {
    // BUG (language.ts isCommentLine: `t.endsWith(close)`): `retry(); /* once */`
    // counts as a comment, so a hunk that changes the call is "comment-only"
    // and the pipeline drops walkthrough notes on it (walkthrough.ts commentLines).
    expect(isCommentLine("retry(); /* once */", "typescript")).toBe(false);
  });

  it.fails("does not call a Go return of a string literal an import", () => {
    // BUG (language.ts IMPORT_PATTERNS.go `/^\w+\s+"[^"]+"$/`, meant for
    // `alias "path"` inside an import block): `return "ok"` is a strict import,
    // so a hunk that only changes a returned string is marked "import-only".
    expect(isStrictImportLine('return "ok"', "go")).toBe(false);
  });

  it.fails("recognizes a parenthesized Python import as import-only", async () => {
    // GAP (language.ts isImportLine): the closing ")" of
    // `from x import (\n a,\n)` (black's format) is not an import line.
    const inv = await buildInventory(
      [
        "diff --git a/m.py b/m.py",
        "--- a/m.py",
        "+++ b/m.py",
        "@@ -1 +1,5 @@",
        " import os",
        "+from x import (",
        "+    a,",
        "+    b,",
        "+)",
        "",
      ].join("\n"),
    );
    expect(signals(inv.units[0]!)).toContain("import-only");
  });
});
