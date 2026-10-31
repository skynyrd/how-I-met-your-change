# Epic 05 — Change Inventory & Deterministic Analysis

> Status: DRAFT. No open decisions block this epic.

## Purpose

Turn a raw unified diff into a precise, ID-addressed **Change Inventory**
(files → hunks → lines → change units). Attach **deterministic signals**
that identify mechanical changes cheaply and reliably, *before* any model
runs. Then build the **context packs** that models see.

Everything here is pure, deterministic and testable. Every story is built on
it, and every code reference resolves against it.

## Scope

In scope:
- Unified diff parser to inventory, with stable IDs (Epic 03, D3.3)
- File-level signals: lockfile, generated, vendored, minified, snapshot,
  binary, test, docs, config, dependency manifest
- Hunk/unit-level signals: whitespace-only, import-only, comment-only,
  rename-only, moved code, repetitive pattern, dependency-version-only
- Splitting hunks into **change units** along symbol boundaries
  (tree-sitter)
- Enclosing-symbol extraction for old and new sides
- **Context packing**: token-budgeted, labelled views of the change for
  each pipeline stage
- Size estimation and "too large" detection
- **Deterministic retrieval** (Q8 layer B): definitions and usages of
  changed symbols, callers, and related tests from the repo at base/head,
  packed as citable context files

Out of scope: semantic significance decisions. Signals are *hints*; the
classifier (Epic 07) makes the final call. Git access is Epic 04.

## Pipeline inside this epic

```
unified diff ──▶ parse ──▶ files/hunks/lines (IDs)
                                 │
            file signals ◀───────┤ (path rules, .gitattributes, content markers)
                                 │
       symbol map (tree-sitter, old+new) ──▶ split/merge hunks into ChangeUnits
                                 │
            unit signals ◀───────┤ (whitespace/import/comment/move/repetition)
                                 ▼
                         ChangeInventory  ──▶ ContextPacker(stage, budget) ──▶ prompt-ready text
```

## Important design decisions

- **D5.1** Signals are evidence for the classifier, not verdicts. Exception:
  a *hard-mechanical* set (`lockfile`, `generated`, `vendored`, `minified`,
  `binary`, `snapshot`) goes straight to Other Changes without a model call.
  It may be promoted only if a meaningful concept explicitly cites it. This
  saves tokens and avoids sending huge generated files.
- **D5.2** A change unit is the smallest classifiable piece. Default: one
  unit per (file × enclosing top-level symbol) touched. A hunk spanning two
  functions becomes two units. Two hunks inside one function merge into one
  unit. If no grammar is available, fall back to one unit per hunk.
- **D5.3** Whitespace-only and formatting detection uses **normalized
  comparison**: strip whitespace, compare token streams (tree-sitter tokens
  where available, else regex tokens). This is more reliable than asking a
  model.
- **D5.4** Repetitive-pattern detection: normalize each unit's
  added/removed lines (identifiers → placeholders where a grammar exists),
  then hash and cluster. A cluster of 3 or more identical edit shapes across
  files gets `repetitive-pattern` plus a shared cluster ID. The story can
  then say "the same change applied in 14 places" once.
- **D5.5** Context packs use a **labelled, compact diff format** that models
  can cite precisely, e.g.:

  ```
  ### U17  F3 src/payment/PaymentService.ts  ·  method PaymentService.charge (modified)
  @@ F3.H2  -40,7 +40,12 @@
  L1    async charge(order: Order) {
  L2  - const res = await stripe.charge(order)
  L3  + const key = idempotencyKey(order)
  L4  + const res = await stripe.charge(order, { idempotencyKey: key })
  ...
  ```
  Line labels are local to the hunk. The resolver maps `F3.H2.L3` back to
  file coordinates.
- **D5.6** The budget is measured in **estimated tokens** with a
  provider-agnostic estimator (≈ chars/3.5 for code; calibrated in Epic 14).
  The packer fills by priority: changed lines → enclosing symbol
  (new side) → enclosing symbol (old side) → file outline → related
  definitions. Truncation is always explicit (`… 42 lines omitted …`).
- **D5.7** Tree-sitter grammars are loaded lazily as WASM. The MVP grammar
  set (proposal): TypeScript/TSX, JavaScript, Python, Go, Java, Kotlin,
  Rust, Ruby, C#, PHP, C/C++, Swift. Other languages degrade to hunk-level
  units with regex import detection.

## Dependencies

- Upstream: Epic 03 (inventory schema, ID scheme). Epic 04 provides
  `RawChange` (`unifiedDiff`, `FileAccessor`). Until it exists, use
  fixture diffs.
- Downstream: Epic 07 (classification input, context packs), Epic 11 (diff
  rendering from the inventory), Epic 12 (context for questions).

## Risks / open questions

- **Generated-file detection is heuristic.** Mitigation: layered rules
  (`.gitattributes linguist-generated`, header markers such as
  `@generated` / `DO NOT EDIT` / `Code generated … DO NOT EDIT.`, known
  paths and extensions, minification heuristics like average line length
  over 300), all reported as reasons.
- **Tree-sitter WASM size and startup time** in Node. Load per language on
  demand and cache parsers.
- **Symbol mapping across renames and moves.** Use git's rename detection
  plus a symbol-name match.
- **Token estimator accuracy** varies by provider tokenizer. Leave a 15%
  margin, and use the provider's token counter when one is available
  (Epic 06).
- **Huge diffs** (e.g. 50k lines). The parser must stream and the inventory
  must stay fast. Set limits and emit `CHANGE_TOO_LARGE` with guidance.

## TODO

### Diff parser
- [x] Unified diff parser (own implementation, ~300 LOC, fully tested)
      supporting: `diff --git` headers, `index`, `new file mode`,
      `deleted file mode`, `old mode`/`new mode`, `similarity index`,
      `rename from/to`, `copy from/to`, `Binary files … differ`,
      `\ No newline at end of file`, quoted paths with spaces and unicode,
      CRLF lines
- [x] Assign `FileId` (sorted by path), `HunkId` and `LineId`, following
      D3.3. Also compute `oldNo`/`newNo` per line
- [x] Per-file stats. Language detection by extension plus shebang
      (linguist-like table)
- [ ] Property tests: parse → re-serialize → identical diff (round trip)
      — seeded structural round trip over 300 generated diffs is in
      `test/parse-roundtrip.test.ts` (test-local serializer); an exact
      text round trip needs the parser to keep `index` lines and binary
      patch bodies
- [ ] Fix: a path containing ` b/` is split at the first ` b/` in the
      `diff --git` line (`parse.ts:85`), so a binary/mode-only change to
      `x b/i.bin` reads as a rename (`it.fails` in
      `test/parse-roundtrip.test.ts`)
- [ ] Shebang language detection: ticked above, but `detectLanguage` only
      takes a path

### File-level signals
- [x] Lockfiles table: `package-lock.json`, `npm-shrinkwrap.json`,
      `yarn.lock`, `pnpm-lock.yaml`, `bun.lock(b)`, `Cargo.lock`, `go.sum`,
      `poetry.lock`, `uv.lock`, `Pipfile.lock`, `Gemfile.lock`,
      `composer.lock`, `mix.lock`, `pubspec.lock`, `Podfile.lock`,
      `packages.lock.json`, `gradle.lockfile`, …
- [x] Generated: `.gitattributes` `linguist-generated`/`-vendored`
      (read from the head tree), header markers, path patterns (`dist/`,
      `build/`, `out/`, `*.min.*`, `*.pb.go`, `*_pb2.py`, `*.g.dart`,
      `*.designer.cs`, `__generated__/`, `generated/`, `*.d.ts` in build
      output, …)
- [x] Vendored: `vendor/`, `third_party/`, `node_modules/`, `Pods/`, …
- [x] Snapshot: `__snapshots__/`, `*.snap`, `*.snapshot`, golden files
      (configurable)
- [x] Test files: path and name conventions per language (`*.test.ts`,
      `*_test.go`, `test_*.py`, `src/test/…`, `spec/`, …)
- [x] Docs: `*.md`, `*.mdx`, `*.rst`, `docs/`, `CHANGELOG*`
- [x] Config: CI files, Dockerfiles, `*.yaml`/`*.toml`/`*.json` config
      patterns, IaC
- [x] Dependency manifests: `package.json`, `pyproject.toml`, `go.mod`,
      `Cargo.toml`, `Gemfile`, … with a sub-detector for "only version
      strings changed" (`dependency-version`)
- [x] Every signal records a short human-readable **reason** (shown in Other
      Changes: "Marked generated: file header contains `@generated`")

### Symbols & units
- [ ] web-tree-sitter loader with a lazy per-language WASM cache. Ship the
      grammar list from D5.7
- [ ] Per-language queries for top-level and nested symbols (function,
      method, class, interface/type, const/enum, module). Return ranges
- [ ] Map each changed line to its innermost "unit-worthy" symbol on its
      side (old for `del`, new for `add`)
- [ ] Unit builder: split and merge hunks per D5.2. Assign `UnitId`s
      deterministically
- [ ] Symbol status: added / removed / modified / moved (old-side symbol
      gone and same-name symbol added in another file)
- [x] Fallback path for unsupported languages: hunk = unit, and the symbol
      comes from the hunk header (`@@ … @@ function foo`)

### Unit-level signals
- [x] whitespace-only (token-stream equality)
- [x] comment-only (all changed tokens are comments)
- [x] import-only (all changed lines are import/require/use/include
      statements, per language)
- [x] rename-only file (similarity 100%, no content change)
- [x] moved code (a deleted block ≥ 3 lines appears added elsewhere,
      normalized), linking both units
- [x] repetitive pattern clustering (D5.4), with `clusterId` and a
      representative unit
- [ ] Simple test update heuristic (test-file unit whose changes are only
      literal values or assertion arguments). Mark it as a *hint* only

### Context packing
- [x] `ContextPacker.pack(inventory, raw, {stage, budgetTokens,
      include: …}) → {text, includedUnitIds, omitted: [...] }`
- [ ] Pack profiles per stage:
  - [ ] `classify`: all non-hard-mechanical units, changed lines plus symbol
        header only, batched to fit the budget
  - [ ] `concepts`: meaningful and supporting units with enclosing symbols,
        plus PR/commit/issue text and repo context summary
  - [ ] `narrative` (problem/solution): PR, issue and commit text first,
        then the key units' code, tests' names and assertions, and the
        README excerpt
  - [ ] `present`: per concept, its units with full enclosing symbols on
        both sides
  - [ ] `question`: concept units, the story summary, and optional extra
        files (Epic 12)
- [x] Token estimator plus a hook for provider-specific counters
- [x] Deterministic output (the same input gives byte-identical packs), for
      caching

### Deterministic retrieval (Q8, layer B)
- [ ] For each meaningful-candidate unit: find callers/usages of its
      symbol (`git grep -n -w` on head, then confirm via tree-sitter),
      capped at 5 per symbol
- [ ] Definitions of identifiers referenced in changed lines but defined
      outside the diff (types, functions), capped by budget
- [ ] Related tests: test files that reference changed symbols or sit
      beside changed files by naming convention
- [ ] Old-side behavior: for modified symbols, include the full old body
      (already in packs) and old-side callers if they differ
- [ ] Register everything retrieved as `ContextFile` windows (`X` IDs) so
      models can cite them (Epic 03). Record bytes for the egress preview
      (Epic 13)
- [ ] Deterministic ordering and budget for retrieval, with tests on fixture
      repos

### Size management
- [x] Compute "story-relevant size" = changed lines excluding
      hard-mechanical units
- [x] Thresholds (initial proposal; tune in Epic 14): ≤ 2,000 relevant
      lines is the normal path. 2,000–8,000 uses the batched/map-reduce
      path (Epic 07). Above 8,000, warn and require confirmation, and
      suggest analyzing a sub-range of commits
- [x] `CHANGE_TOO_LARGE` error carrying stats for the UI

### Tests
- [x] Golden tests: fixture diffs (from Epic 03/14) → expected inventory
      JSON snapshot (`test/golden.test.ts`, `test/golden/`)
- [x] Signal tests per rule, with positive and negative examples
- [ ] Symbol-splitting tests per supported language (one fixture each)
      — `test/language.test.ts` has one fixture per language for detection,
      comment/import signals and the hunk-header symbol; tree-sitter
      splitting itself is not built yet
- [ ] Fix: `retry(); /* once */` counts as a comment line
      (`language.ts:140`); Go `return "ok"` matches the named-import
      pattern (`language.ts:159`); Python `from x import (…)` never gets
      import-only (`it.fails` in `test/language.test.ts`)
- [x] Performance test: a 20k-line diff is parsed and inventoried in < 2 s
      on a CI runner (excluding grammar load)

## Definition of done

- Given any fixture diff, produces a valid inventory (passes Epic 03
  validators) with stable IDs.
- Hard-mechanical detection reaches ≥ 95% precision on the corpus (Epic 14).
- Context packs are deterministic, budget-respecting, and cite-able by ID.
