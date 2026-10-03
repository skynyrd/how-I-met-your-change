import type { ChangeInventory, ChangeStory } from "../src";

/** A tiny inventory: one modified file with one hunk, two units. */
export function tinyInventory(): ChangeInventory {
  return {
    version: 1,
    files: [
      {
        id: "F1",
        path: "src/pay.ts",
        status: "modified",
        isBinary: false,
        additions: 2,
        deletions: 1,
        signals: [],
      },
      {
        id: "F2",
        path: "pnpm-lock.yaml",
        status: "modified",
        isBinary: false,
        additions: 1,
        deletions: 1,
        signals: [{ signal: "lockfile", reason: "pnpm lockfile" }],
      },
    ],
    hunks: [
      {
        id: "F1.H1",
        fileId: "F1",
        header: "@@ -1,3 +1,4 @@",
        oldStart: 1,
        oldLines: 3,
        newStart: 1,
        newLines: 4,
        lines: [
          { id: "F1.H1.L1", kind: "context", oldNo: 1, newNo: 1, text: "export function pay(o) {" },
          { id: "F1.H1.L2", kind: "del", oldNo: 2, text: "  return stripe.charge(o);" },
          { id: "F1.H1.L3", kind: "add", newNo: 2, text: "  const key = keyFor(o);" },
          { id: "F1.H1.L4", kind: "add", newNo: 3, text: "  return stripe.charge(o, { key });" },
          { id: "F1.H1.L5", kind: "context", oldNo: 3, newNo: 4, text: "}" },
        ],
      },
      {
        id: "F2.H1",
        fileId: "F2",
        header: "@@ -1 +1 @@",
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: [
          { id: "F2.H1.L1", kind: "del", oldNo: 1, text: "a: 1" },
          { id: "F2.H1.L2", kind: "add", newNo: 1, text: "a: 2" },
        ],
      },
    ],
    units: [
      {
        id: "U1",
        fileId: "F1",
        hunkIds: ["F1.H1"],
        lineIds: ["F1.H1.L2", "F1.H1.L3", "F1.H1.L4"],
        signals: [],
        stats: { additions: 2, deletions: 1 },
      },
      {
        id: "U2",
        fileId: "F2",
        hunkIds: ["F2.H1"],
        lineIds: ["F2.H1.L1", "F2.H1.L2"],
        signals: [{ signal: "lockfile", reason: "pnpm lockfile" }],
        stats: { additions: 1, deletions: 1 },
      },
    ],
    stats: { files: 2, additions: 3, deletions: 2 },
  };
}

export function tinyStory(): ChangeStory {
  return {
    schemaVersion: 1,
    id: "s1",
    source: { kind: "local-commit", repoPath: "/repo", rev: "HEAD" },
    meta: {
      title: "Make retries safe",
      description: "Retries could charge a card twice.",
      authors: [{ name: "Ada" }],
      baseSha: "a",
      headSha: "b",
      commits: [{ sha: "b", subject: "Add idempotency key", author: { name: "Ada" } }],
      linkedIssues: [],
    },
    status: "complete",
    headline: "Payments now carry an idempotency key so retries can't double-charge.",
    problem: {
      headline: "A retry could charge twice.",
      perspective: "end-user",
      affected: "Customers whose payment was retried.",
      body: [{ type: "prose", text: "Before, {{ref:R1}} sent no key. {{claim:P1}}" }],
      claims: [
        {
          id: "P1",
          text: "Retries could double-charge.",
          evidence: {
            level: "observed",
            sources: [
              { kind: "pr-description", ref: "pr", quote: "Retries could charge a card twice." },
            ],
          },
        },
      ],
      evidenceSummary: "well-documented",
    },
    concepts: [
      {
        id: "C1",
        title: "Idempotency keys",
        thesis: "Each charge carries a key derived from the order.",
        significance: ["business-logic"],
        body: [{ type: "prose", text: "See {{ref:R1}}." }],
        why: "Stripe deduplicates by key.",
        refs: [
          {
            id: "R1",
            fileId: "F1",
            side: "new",
            span: { from: "F1.H1.L1", to: "F1.H1.L5" },
            emphasis: ["F1.H1.L3"],
            role: "primary",
          },
        ],
        unitIds: ["U1"],
        supportingUnitIds: [],
        relations: [],
        presentation: { layout: "prose-then-excerpt", dimUnrelated: true },
        bridge: { learned: "Charges are keyed." },
        claims: [],
      },
    ],
    teachingOrder: ["C1"],
    otherChanges: [
      {
        id: "G1",
        category: "lockfile",
        label: "1 lockfile",
        reason: "Dependency lockfile",
        unitIds: ["U2"],
        stats: { files: 1, additions: 1, deletions: 1 },
      },
    ],
    classification: {
      U1: { tier: "meaningful", category: "business-logic", summary: "adds key", confidence: 0.9 },
      U2: { tier: "other", category: "lockfile", summary: "lockfile", confidence: 1 },
    },
    contextFiles: [],
    coverage: { totalUnits: 2, meaningful: 1, supporting: 0, other: 1, unassigned: [] },
    provenance: { pipelineVersion: "test", generatedAt: "2026-10-03T00:00:00Z", stages: [] },
    warnings: [],
  };
}
