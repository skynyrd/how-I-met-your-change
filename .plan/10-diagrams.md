# Epic 10 — Diagrams (flows, architecture, before → after)

> Status: DRAFT. No open decisions block this epic. Build it against
> `DiagramSpec` fixtures (Epic 03).

## Purpose

Render the model-produced `DiagramSpec`s as **editorial-quality figures**:
problem flows, before → after architectures, sequences, state transitions
and the final "how it fits together" flow. Diagrams are the conceptual
bridge between problem and code, and they need to look hand-set, not
auto-generated.

## Scope

In scope:
- `<Diagram spec>` renderer: layout, SVG drawing and styling with Epic 08
  tokens
- `<BeforeAfter>` with a morph transition between shared nodes
- Interactivity: nodes link to concepts or code refs; hover shows a
  sidenote
- Kinds: `flow`, `architecture` (with groups), `sequence`, `state`,
  `timeline`
- Static fallback (accessible text outline) and invalid-spec fallback
- Validation helpers shared with Epic 03/07 (node limits, label lengths)

Out of scope: generating specs (Epic 07 prompts) and a general-purpose
diagram editor.

## Important design decisions

- **D10.1** **Our own spec, our own renderer.** Do not render Mermaid or
  Graphviz output as-is: their default look clashes with the identity, and
  their syntax is harder to validate. Use **ELK.js** (`layered` algorithm)
  for `flow`/`architecture`/`state` layout. Sequence and timeline layouts
  are simple enough to compute ourselves.
- **D10.2** Visual grammar:
  - nodes are typographic labels (structural sans) with a thin rule
    underline or a hairline box (no fills, no shadows, no rounded cards);
  - edges are hairlines with small open arrowheads; `async` is dashed;
    `data` is dotted;
  - status: `added` → mark color; `removed` → `--before` ghost +
    strikethrough; `changed` → mark tick; `failing` → mark ✕ on the
    node or edge;
  - groups are labelled regions bounded by a hairline bracket, not filled
    boxes.
- **D10.3** Before → after **morph**: shared node IDs keep identity and
  animate to new positions; removed nodes ghost out; added nodes draw in
  (stroke-dash animation); edges re-route via interpolated paths. Reduced
  motion shows a side-by-side static pair instead.
- **D10.4** Every diagram has a text alternative generated from the spec
  ("Before: Controller → PaymentService → Stripe. After: …"). It is used
  for screen readers and as the fallback.
- **D10.5** Hard limits, enforced before render: ≤ 14 nodes, ≤ 20 edges,
  label ≤ 28 chars, sublabel ≤ 40 chars. Over the limit → the validator
  rejects it in the pipeline (repair). If a bad spec reaches the UI anyway,
  render the text outline.
- **D10.6** Layout runs in a Web Worker (ELK is CPU-heavy) and results are
  cached per spec hash.

## Dependencies

- Upstream: Epic 03 (`DiagramSpec`, fixtures), Epic 08 (tokens, motion).
- Downstream: Epic 09 (scenes embed diagrams), Epic 07 (prompt guidance
  should match what renders well; share a "diagram style guide" excerpt).

## Risks / open questions

- ELK output can look mechanical. Tune spacing, edge routing
  (orthogonal vs. splines) and label placement for an editorial feel.
  Expect iteration.
- Morphing between two independent layouts can look chaotic. Mitigation:
  lay out "after" with "before" positions as hints (ELK interactive
  options), or a combined layout of the union graph with per-state
  visibility.
- Generic model diagrams ("User → Frontend → Backend → DB"). That is a
  prompt and eval concern (Epic 07/14), but the renderer can help: a
  diagram whose nodes all lack `conceptId`/`codeRef` gets a validator
  warning.

## TODO

- [ ] `packages/diagram` (or `apps/web/src/diagram`): types re-exported
      from schema; layout worker; renderer
      _`apps/web/src/diagram`; layout runs on the main thread (ELK is lazy-loaded), no worker yet_
- [x] ELK.js layout adapter for `flow`, `architecture` (groups as
      compound nodes) and `state`. Tuned defaults (direction, spacing,
      edge routing)
      _2026-10-08: groups (the application, service or library that owns
      each node) are ELK compound nodes in every graph kind
      (`INCLUDE_CHILDREN`, root coordinates), drawn as dashed regions with
      their name; precomputed for offline pages (`ExportLayout.groups`); the
      no-ELK fallback gives each group its own column_
- [x] Custom layout: `sequence` (lifelines + messages)
      _2026-10-08 (owner): `sequence.ts` — participants left to right, a
      group's members side by side inside its region, lifelines, messages
      numbered top to bottom, each label given room between its lifelines,
      self-messages as loops; the same online and offline (never ELK)_
- [ ] Custom layout: `timeline` (horizontal ticks + events)
- [x] SVG renderer: nodes, edges, arrowheads, edge labels, groups, status
      styling (D10.2), light and dark
- [ ] Text measurement for label sizing (canvas `measureText` with the
      chosen font; wait for font load)
- [ ] Interactivity: hover → sidenote with sublabel/ref preview; click
      node → jump to concept or focus the code ref (Epic 09 API)
      _click → concept works; hover sidenotes are not built_
- [x] `<BeforeAfter>` with the morph (union-graph layout; shared IDs;
      draw-in/out), plus the reduced-motion static pair
- [x] Text alternative generator and `<figure>`/`<figcaption>` semantics
      _`textAlternative()`; `role="img"` with a label; it names each
      group's components first, and a sequence's messages in order_
- [x] Stages give each node its owner (`group` in the diagram IR) and pick
      `sequence` for end-to-end flows across applications (≥ 3
      participants, ≥ 5 messages), never for short flows (PROMPT_VERSION 8);
      Markdown export draws groups as Mermaid subgraphs and sequences as
      `sequenceDiagram` with `box` per application
- [ ] Validator (limits, dangling edges, duplicate IDs), shared with
      Epic 03, plus the fallback rendering path
      _groups: missing nodes, a node in two groups, name ≤ 32; a sequence
      has ≤ 8 participants_
- [ ] Layout cache (spec hash → positions) in memory and in session
      storage
      _in-memory only_
- [ ] Specimen entries: one of each kind, a before → after morph, a
      failing-path problem diagram, and an over-limit fallback
- [ ] Visual regression snapshots (Epic 14); a performance check that a
      14-node layout takes < 150 ms in the worker

## Definition of done

- Every diagram in the fixtures renders legibly in both themes. Before →
  after morphs read as "the same system, changed". Accessible text
  alternatives exist. Invalid specs never crash the page.
