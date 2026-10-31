# Epic 03 — Change Story Model (schemas & contracts)

> Status: DRAFT. This is the **central contract** of the system. Build it
> early: it unblocks the UI epics (09–12) and the pipeline epics (05, 07)
> in parallel.

## Purpose

Define the data model that everything else produces or consumes:

- the deterministic **Change Inventory** (files, hunks, lines, change units),
- the intermediate **stage IRs** produced by the AI pipeline,
- the final **Change Story** rendered by the UI,
- the **Diff Bundle** used by Diff mode,
- the **API DTOs** between server and UI.

Also ship **hand-written fixture stories**, so UI work never waits for the
pipeline.

## Scope

In scope:
- Zod schemas plus inferred TS types in `packages/schema`
- JSON Schema export, used for model structured output (Epic 06/07)
- Stable ID scheme and the code-reference (anchor) model
- Invariants and a validator (`validateStory(story, inventory)`)
- Versioning and migration policy
- Fixtures: 3 hand-authored stories over real public commits/PRs

Out of scope: producing these objects (Epics 05 and 07) and rendering them
(09–12).

## Core principle: the model never invents coordinates

LLMs are bad at line numbers. The schema is designed so models **select
from enumerated IDs** instead of producing free-form coordinates:

- The inventory assigns IDs to every file (`F3`), hunk (`F3.H2`), change unit
  (`U17`), and every diff line inside a hunk (`F3.H2.L14`).
- The pipeline shows these labels to models (Epic 05 "context packing").
- Model outputs refer to `unitIds`, `hunkIds` and `lineIds` (or line spans
  such as `F3.H2.L10-L18`). The validator resolves them to real file
  coordinates and rejects anything that doesn't exist.

## Schema sketch (normative intent; Zod is the source of truth once written)

```ts
// ── identity & source ─────────────────────────────────────────────
type SourceRef =
  | { kind: 'github-pr';     host: string; owner: string; repo: string; number: number }
  | { kind: 'github-commit'; host: string; owner: string; repo: string; sha: string }
  | { kind: 'github-compare';host: string; owner: string; repo: string; base: string; head: string }
  | { kind: 'local-commit';  repoPath: string; sha: string; enrichedFrom?: GitHubPrRef }
  | { kind: 'local-range';   repoPath: string; base: string; head: string; enrichedFrom?: GitHubPrRef }

interface ChangeMeta {
  title: string; description?: string;           // PR title/body or commit subject/body
  authors: Person[]; createdAt?: string; mergedAt?: string;
  baseSha: string; headSha: string; mergeBaseSha?: string;
  commits: { sha: string; subject: string; body?: string; author: Person }[];
  linkedIssues: { ref: string; title: string; body?: string; url?: string; state?: string }[];
  labels?: string[];
  url?: string;
}

// ── inventory (deterministic, Epic 05) ────────────────────────────
interface ChangeInventory {
  files: ChangedFile[]; hunks: Hunk[]; units: ChangeUnit[];
  stats: { files: number; additions: number; deletions: number };
}
interface ChangedFile {
  id: FileId;                       // "F3"
  path: string; oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'mode-changed';
  language?: string; isBinary: boolean; isTooLarge?: boolean;
  additions: number; deletions: number; similarity?: number;
  signals: MechanicalSignal[];      // deterministic hints, see Epic 05
}
interface Hunk {
  id: HunkId;                       // "F3.H2"
  fileId: FileId; header: string;   // "@@ -40,7 +40,12 @@ class PaymentService"
  oldStart: number; oldLines: number; newStart: number; newLines: number;
  lines: DiffLine[];
}
interface DiffLine {
  id: LineId;                       // "F3.H2.L14"
  kind: 'context' | 'add' | 'del';
  oldNo?: number; newNo?: number; text: string; noNewlineAtEof?: boolean;
}
interface ChangeUnit {               // smallest classifiable piece; usually symbol-scoped
  id: UnitId;                       // "U17"
  fileId: FileId; hunkIds: HunkId[]; lineIds: LineId[];   // changed lines only
  symbol?: { name: string; kind: 'function'|'method'|'class'|'type'|'const'|'module'|'other'; side: 'old'|'new'|'both' };
  signals: MechanicalSignal[];
  stats: { additions: number; deletions: number };
}
type MechanicalSignal =
  | 'lockfile' | 'generated' | 'vendored' | 'minified' | 'snapshot' | 'binary'
  | 'whitespace-only' | 'import-only' | 'rename-only' | 'moved-code' | 'comment-only'
  | 'repetitive-pattern' | 'dependency-version' | 'test-file' | 'docs-file' | 'config-file';

// Context files: files NOT in the diff, read by deterministic retrieval or
// by the investigation tools (Q8). Citable by models, shown as "unchanged
// context" in the UI.
interface ContextFile {
  id: ContextFileId;                // "X1"
  path: string; side: 'old' | 'new';
  ranges: { start: number; end: number }[];   // the line windows actually retrieved
  via: 'retrieval' | 'investigation';
}

// ── code references (anchors) ─────────────────────────────────────
interface CodeRef {
  id: RefId;                        // "R5" — unique within story
  fileId: FileId | ContextFileId;   // changed file, or unchanged context file (X…)
  side: 'old' | 'new';              // which version the excerpt shows
  span: { from: LineId; to: LineId } | { unitId: UnitId }
      | { contextLines: { start: number; end: number } };  // only for ContextFileId; must lie within retrieved ranges
  emphasis?: LineId[];              // lines to highlight; others in excerpt dimmed
  role: 'primary' | 'supporting' | 'context' | 'test';
  label?: string;                   // short caption, e.g. "the new guard"
}

// ── evidence ──────────────────────────────────────────────────────
type EvidenceLevel = 'observed' | 'inferred' | 'uncertain';
interface Evidence {
  level: EvidenceLevel;
  sources: EvidenceSource[];        // required non-empty for 'observed'
  reasoning?: string;               // required for 'inferred'
}
type EvidenceSource =
  | { kind: 'pr-description' | 'commit-message' | 'issue' | 'review-comment'; ref: string; quote: string }
  | { kind: 'code' | 'test' | 'doc'; codeRef: RefId; quote?: string };
interface Claim { id: string; text: RichText; evidence: Evidence }

// ── rich text ─────────────────────────────────────────────────────
// Constrained Markdown subset: paragraphs, *em*, **strong**, `code`, lists.
// Inline references: {{ref:R5}} → clickable link to a CodeRef
//                    {{concept:C3}} → link to another concept
//                    {{claim:P2}} → evidence marker for a claim
type RichText = string;

// ── diagrams (rendered by Epic 10) ────────────────────────────────
interface DiagramSpec {
  id: string;
  kind: 'flow' | 'architecture' | 'sequence' | 'state' | 'timeline';
  title?: string; caption?: RichText;
  nodes: { id: string; label: string; sublabel?: string;
           role?: 'actor'|'component'|'data'|'external'|'state'|'step';
           status?: 'unchanged'|'added'|'removed'|'changed'|'failing';
           conceptId?: ConceptId; codeRef?: RefId }[];
  edges: { from: string; to: string; label?: string;
           status?: 'unchanged'|'added'|'removed'|'changed'|'failing';
           style?: 'sync'|'async'|'data' }[];
  groups?: { id: string; label: string; nodeIds: string[] }[];
}
interface BeforeAfter { before: DiagramSpec; after: DiagramSpec; morph: boolean } // shared node ids animate

// ── narrative chapters ────────────────────────────────────────────
interface ProblemChapter {
  headline: string;                 // one sentence
  perspective: 'end-user' | 'developer' | 'operator' | 'system' | 'unknown';
  affected: RichText;               // who/what experienced it  (success Q2)
  body: Block[];
  claims: Claim[];
  evidenceSummary: 'well-documented' | 'partially-documented' | 'undocumented';
}
interface SolutionChapter {
  headline: string; body: Block[]; claims: Claim[];
  beforeAfter?: BeforeAfter;
  whyItWorks: RichText;             // success Q4
}
type Block =
  | { type: 'prose'; text: RichText }
  | { type: 'diagram'; diagram: DiagramSpec }
  | { type: 'before-after'; value: BeforeAfter }
  | { type: 'excerpt'; refs: RefId[]; caption?: RichText }
  | { type: 'aside'; tone: 'note' | 'caveat' | 'evidence'; text: RichText };

// ── concepts (the main story steps) ───────────────────────────────
interface Concept {
  id: ConceptId;                    // "C3"
  title: string;                    // "Introducing idempotency keys"
  kicker?: string;                  // short label above title, e.g. "The new model"
  thesis: string;                   // one sentence: what this step teaches
  significance: SignificanceCategory[];
  body: Block[];                    // explanation
  why: RichText;                    // why this exists / why this way
  refs: CodeRef[];                  // all code evidence for this concept
  unitIds: UnitId[];                // meaningful units explained here (primary)
  supportingUnitIds: UnitId[];      // supporting units attached here
  relations: { kind: 'requires'|'enables'|'tested-by'|'replaces'|'configures'|'calls'|'stores';
               target: ConceptId; note?: string }[];
  presentation: PresentationDirective;
  bridge: { learned: string; next?: string };  // "what you just learned" / "why next matters"
  claims: Claim[];
  suggestedQuestions?: string[];    // 0–3, optional (Epic 12)
}
interface PresentationDirective {
  layout:
    | 'prose-then-excerpt'          // default
    | 'diagram-then-excerpt'
    | 'code-stage'                  // full-screen code + subtle annotations
    | 'before-after-code'           // old vs new side by side for one ref
    | 'ref-tour'                    // step through several refs across files
    | 'diagram-only';               // when code adds nothing (rare)
  annotations?: { at: LineId; text: string }[];
  dimUnrelated: boolean;
  tourOrder?: RefId[];
}

// ── synthesis & other changes ─────────────────────────────────────
interface Synthesis {
  summary: RichText;
  flow: DiagramSpec;                // "how it fits together"
  answers: {                        // success questions 1–7, each short
    problem: RichText; affected: RichText; solution: RichText; whyItWorks: RichText;
    keyPieces: { conceptId: ConceptId; oneLiner: string }[];
    connections: RichText; otherChanges: RichText;
  };
}
interface OtherChangeGroup {
  id: string;
  category: OtherCategory;          // formatting | imports | rename | generated | lockfile |
                                    // snapshot | boilerplate | repetitive | test-update |
                                    // dependency-bump | docs | minor-refactor | other
  label: string;                    // "4 formatting changes"
  reason: string;                   // why it's not in the main story
  unitIds: UnitId[];
  stats: { files: number; additions: number; deletions: number };
}

// ── the story ─────────────────────────────────────────────────────
interface ChangeStory {
  schemaVersion: 1;
  id: string;
  source: SourceRef; meta: ChangeMeta;
  status: 'running' | 'partial' | 'complete' | 'failed';
  headline: string;                 // title card one-liner
  problem?: ProblemChapter;
  solution?: SolutionChapter;
  concepts: Concept[];
  teachingOrder: ConceptId[];       // + rationale for debugging/evals
  orderingRationale?: string;
  synthesis?: Synthesis;
  otherChanges: OtherChangeGroup[];
  classification: Record<UnitId, { tier: 'meaningful'|'supporting'|'other';
                                   category: SignificanceCategory | OtherCategory;
                                   summary: string; confidence: number }>;
  coverage: { totalUnits: number; meaningful: number; supporting: number; other: number;
              unassigned: UnitId[] };   // must be [] when status = complete
  contextFiles: ContextFile[];
  investigation?: { enabled: boolean; toolCalls: number; bytesRead: number;
                    findings: { question: string; answer: RichText; refs: RefId[]; evidence: Evidence }[] };
  provenance: { pipelineVersion: string;
                stages: { name: string; runner: string; model: string; durationMs: number;
                          inputTokens?: number; outputTokens?: number; costUsd?: number;
                          cached: boolean }[] };
  warnings: { code: string; message: string }[];
}

// ── diff bundle (Diff mode, Epic 11) ──────────────────────────────
interface DiffBundle {
  inventory: ChangeInventory;
  contextFiles: ContextFile[];      // + their retrieved text windows
  unitToConcept: Record<UnitId, { conceptId?: ConceptId; tier: string; groupId?: string }>;
}
```

### Invariants (enforced by `validateStory`)

1. Every ID referenced anywhere (unit, hunk, line, file, ref, concept, claim)
   exists.
2. **Coverage:** each unit is in exactly one place: a concept's `unitIds`, a
   concept's `supportingUnitIds`, or an `OtherChangeGroup`. When the status is
   `complete`, `coverage.unassigned` is empty.
3. Every unit classified `meaningful` belongs to some concept's `unitIds`.
   A unit classified `other` never appears in a concept's `unitIds`.
4. `teachingOrder` is a permutation of the concept IDs, and it respects every
   `requires` relation, so prerequisites come first.
5. `CodeRef` spans lie within a single file, and the lines exist on the
   declared side. Emphasis lines lie within the span.
6. An `observed` evidence level has at least one source. For a source with a
   quote, the quote must appear verbatim (after whitespace normalization) in
   that source text. `inferred` has reasoning.
7. Rich-text tokens (`{{ref:…}}`, `{{concept:…}}`, `{{claim:…}}`) resolve.
8. A diagram has between 2 and 14 nodes, and every edge endpoint exists.
   Shared IDs between before and after are meaningful (same entity).
9. Text-length bounds (headline ≤ 120 chars, thesis ≤ 200, bridge ≤ 200,
   prose block ≤ ~900 chars). These keep the editorial rhythm.

Violations are typed (`{code, path, message}`) so the pipeline can run
targeted repair calls (Epic 07).

## Stage IRs (intermediate representations)

Each AI stage has its own small input/output schema here. Models only ever
see small, focused schemas:

| Stage | Output IR (sketch) |
|---|---|
| classify | `{ units: [{ unitId, tier, category, summary, confidence, rationale }] }` |
| concepts | `{ concepts: [{ id, title, thesis, unitIds, supportingUnitIds, relations }], otherGroups: [{ category, unitIds, reason }] }` |
| problem | `ProblemChapter` (with claims + evidence) |
| solution | `SolutionChapter` |
| order | `{ teachingOrder, rationale, bridges: [{ conceptId, learned, next }] }` |
| present | `{ concepts: [{ id, body, why, refs, presentation, claims }] }` |
| synthesis | `Synthesis` |

The assembler (Epic 07) merges the IRs into a `ChangeStory`
deterministically.

## Important design decisions

- **D3.1** Zod is the single source of truth. JSON Schema is generated, and
  types are inferred. No hand-maintained duplicate types.
- **D3.2** Models select IDs and never emit raw line numbers (see the core
  principle above).
- **D3.3** IDs are **deterministic** from content (`F` and `H` by position
  in the sorted diff; `U` by position after unit splitting). The same source
  plus the same inventory version gives the same IDs. This makes caching and
  evals stable.
- **D3.4** `RichText` is a constrained Markdown subset with inline tokens, not
  HTML and not full Markdown. This stops models from emitting layout, keeps
  the editorial typography in the renderer's hands, and makes references
  validatable.
- **D3.5** Presentation is a *directive* (intent), not layout pixels. The UI
  owns the visuals. Models choose among a small set of layouts.
- **D3.6** Evidence lives on *claims*, not on whole chapters. The UI can mark
  exactly which sentence is inferred.
- **D3.7** `schemaVersion` is bumped on any breaking change. Stored stories
  carry it, and the UI refuses or migrates older versions.

## Dependencies

- Upstream: Epic 01 (taxonomy, evidence levels, 7 answers) and Epic 02
  (package layout).
- Downstream: 05, 07, 09, 10, 11, 12 and 14 all import from
  `packages/schema`.

## Risks / open questions

- **Schema too big for one structured-output call.** Mitigation: stage IRs
  are small. The full story is never asked of a model in one go.
- **Provider JSON Schema dialect limits.** Some providers reject `oneOf`,
  recursion, `pattern`, or large enums in structured-output mode. Keep the
  stage IR schemas inside a **portable subset** (objects, arrays, strings,
  numbers, booleans, enums; no recursion; `anyOf` only at the top level),
  and test them against each provider (Epic 06).
- **Line IDs inflate prompt size** (`F3.H2.L14` prefixes on every line).
  Mitigation: compact labels in prompts (`L14` within a hunk block), expanded
  by the context packer and resolver.
- **Rename/move edge cases** (old side vs. new side refs). These need fixtures.

## TODO

### Schemas
- [x] Create `packages/schema` with Zod 4. Export `schemas`, `types`, and
      `toJsonSchema(schema, {portable: true})`
- [x] ID types and parsers/formatters (`FileId`, `HunkId`, `LineId`,
      `UnitId`, `RefId`, `ConceptId`), with unit tests
- [x] `SourceRef`, `ChangeMeta`, `Person`
- [x] Inventory: `ChangedFile`, `Hunk`, `DiffLine`, `ChangeUnit`,
      `MechanicalSignal`
- [x] `ContextFile` (`X` IDs) and context-line span validation (must lie in
      retrieved windows)
- [x] `CodeRef` + span resolution helper:
      `resolveRef(ref, inventory) → {path, side, startLine, endLine, emphasisLines}`
- [x] Evidence: `EvidenceLevel`, `EvidenceSource`, `Claim`
- [x] RichText token grammar plus a parser:
      `parseRichText(text) → AST` (paragraphs, em, strong, code, lists,
      ref/concept/claim tokens)
- [x] `DiagramSpec`, `BeforeAfter`
- [x] Chapters: `ProblemChapter`, `SolutionChapter`, `Block` union
- [x] `Concept`, `PresentationDirective`
- [x] `Synthesis`, `OtherChangeGroup`, the significance and other-category
      enums (from Epic 01's taxonomy)
- [x] `ChangeStory`, `DiffBundle`
- [x] Stage IR schemas: `ClassifyOutput`, `ConceptsOutput`, `ProblemOutput`,
      `SolutionOutput`, `OrderOutput`, `PresentOutput`, `SynthesisOutput`
- [x] `ExportEnvelope` schema (Epic 16) — `packages/schema/src/export.ts`
- [ ] API DTOs (see Epic 02 routes): `CreateStoryRequest`, `StoryEvent` (SSE
      union), `EgressPreview`, `ProviderStatus`, `Settings`, `QuestionRequest`,
      `AnswerEvent`
      _`api.ts`: `CreateStoryRequest`, `JobEvent` (SSE union), `JobInfo`, `EgressPreview`, `LibraryItem`, `StoryPending`, `ApiError`; questions and settings DTOs come with Epics 12/15_

### Validation
- [x] `validateStory(story, inventory) → Violation[]` implementing
      invariants 1–9
- [ ] `validateStageOutput(stage, output, inventory) → Violation[]`
      (subset per stage)
- [ ] Fix: a diagram group naming a missing node is reported twice
      (`validate.ts:206-208`; `it.fails` in `schema/test/validate.test.ts`)
- [x] Verbatim-quote checker with whitespace and punctuation normalization
- [x] Teaching-order checker: a topological check against `requires` edges.
      Report cycles
- [x] Human-readable violation messages, suitable for feeding back to a model
      in a repair prompt

### Portability
- [x] Define the "portable JSON Schema subset". Add a test that every stage
      IR's JSON Schema stays within it
- [ ] Export snapshot JSON Schemas to `packages/schema/generated/*.json`
      (checked in, diffed in PRs)

### Versioning
- [ ] `schemaVersion` constant, migration registry
      (`migrate(story) → latest`), and a test fixture per historical version
      (once v2 exists)

### Fixtures (`packages/fixtures`) — critical for parallel UI work
- [ ] Pick 3 real, permissively licensed public changes, matching Epic 01's
      reference-story shapes (small fix, cross-layer feature, refactor with
      mechanical noise)
      _2026-10-03: fixtures are synthetic changes built in real git repos (`FixtureRepo`); real public changes still to pick_
- [x] Generate their inventories (by hand-run script, or by Epic 05 once
      available; until then, a minimal unified-diff → inventory script in
      the fixtures package)
      _Built by Epic 05 `buildInventory` from the fixture repos (`StoryKit`)_
- [ ] Hand-author a complete `ChangeStory` JSON for each, valid against
      `validateStory`. Use every layout and block type at least once across
      the three
      _retry-idempotency (cross-layer + mechanical noise) and pagination-fix (small fix) done; the refactor story is still missing_
- [ ] Add pathological fixtures: binary-only change, rename-only, a
      formatting-only commit (story = "nothing meaningful" path), a 1-line fix
      (scale-down path), and a partial story (`status: 'partial'`, with
      solution missing)
      _partial story and 1-line fix done; binary-only, rename-only and formatting-only remain_
- [x] Fixture loader used by `apps/web` fixture mode and by tests
      _`packages/fixtures/data/*.json` + `FixtureDataSource` (`import.meta.glob`); a test keeps data in sync with the builders_

## Definition of done

- `packages/schema` is published inside the workspace with full types, JSON
  Schema export and validators, at 100% test coverage on validators.
- At least 3 complete and 5 pathological fixtures pass validation and load in
  the web app's fixture mode.
