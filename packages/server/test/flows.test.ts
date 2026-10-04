import type { ChangeMeta, SourceRef } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { changeOf, type PreparedChange } from "../src/engine";

// How the run page, the consent preview and the library name a change.

const commit = (subject: string, sha: string) => ({
  sha,
  author: { name: "Bovi Dev" },
  date: "2026-10-04T10:00:00Z",
  subject,
});

function prepared(source: SourceRef, meta: Partial<ChangeMeta>): Pick<PreparedChange, "raw"> {
  return {
    raw: {
      source,
      meta: {
        title: "",
        authors: [],
        baseSha: "a".repeat(40),
        headSha: "85b44e2".padEnd(40, "0"),
        commits: [],
        linkedIssues: [],
        ...meta,
      },
    },
  } as unknown as Pick<PreparedChange, "raw">;
}

describe("changeOf", () => {
  it("names a commit by the SHA its revision resolved to, with its subject", () => {
    const c = changeOf(
      prepared(
        { kind: "local-commit", repoPath: "/Users/me/bovi", rev: "HEAD" },
        { title: "Capture a lunch paid at the counter", commits: [commit("Capture", "85b44e2")] },
      ),
    );
    expect(c).toEqual({ label: "bovi@85b44e2", subject: "Capture a lunch paid at the counter" });
  });

  it("says a range of several commits is more than its latest subject", () => {
    const c = changeOf(
      prepared(
        {
          kind: "local-range",
          repoPath: "/Users/me/bovi",
          base: "HEAD~3",
          head: "HEAD",
          mergeBase: false,
        },
        {
          title: "Print receipts",
          commits: [
            commit("Add a printer", "1"),
            commit("Wire it", "2"),
            commit("Print receipts", "3"),
          ],
        },
      ),
    );
    expect(c.label).toBe("bovi HEAD~3..HEAD");
    expect(c.subject).toBe("3 commits, up to “Print receipts”");
  });

  it("keeps a title the source gave the range itself (a pull request's, a branch's)", () => {
    const c = changeOf(
      prepared(
        {
          kind: "local-range",
          repoPath: "/Users/me/bovi",
          base: "main",
          head: "feature",
          mergeBase: true,
        },
        { title: "Branch feature", commits: [commit("one", "1"), commit("two", "2")] },
      ),
    );
    expect(c.subject).toBe("Branch feature");
  });
});
