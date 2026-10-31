import { describe, expect, it } from "vitest";
import { describeCall, describeSource, failureFacts, sentToText } from "../src";

describe("describeCall", () => {
  it.each([
    ["triage", "Sorting the changes"],
    ["classify", "Sorting changes an answer missed"],
    ["structure", "Finding the concepts"],
    ["narrative", "Writing the problem and the solution"],
    ["present", "Writing a step"],
    ["synthesis", "Putting it all together"],
    ["assemble", "Checking every reference"],
    ["assemble:refs", "Checking every reference"],
    ["something-new:3", "something-new:3"],
  ])("%s → %s", (call, words) => {
    expect(describeCall(call)).toBe(words);
  });
});

describe("failureFacts", () => {
  it("shows short waits in seconds and drops non-string values", () => {
    expect(
      failureFacts({ call: "Writing step C1", waitedMs: 45_400, model: 42, stderr: "" }),
    ).toEqual([
      ["Call", "Writing step C1"],
      ["Waited", "45s"],
    ]);
  });

  it("switches to minutes at 90 seconds", () => {
    expect(failureFacts({ waitedMs: 89_999 })).toEqual([["Waited", "90s"]]);
    expect(failureFacts({ waitedMs: 90_000 })).toEqual([["Waited", "2 min"]]);
  });
});

describe("sentToText", () => {
  it("lists both groups when only the effort differs", () => {
    expect(
      sentToText([
        { label: "Opus 5.5", effort: "xhigh", role: "analysis and writing" },
        { label: "Opus 5.5", effort: "high", role: "sorting" },
      ]),
    ).toEqual([
      "Opus 5.5 at xhigh effort for the analysis and writing",
      "Opus 5.5 at high effort for sorting the changes",
    ]);
  });
});

describe("describeSource", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";

  it.each([
    [{ kind: "github-pr", host: "github.com", owner: "o", repo: "r", number: 4 }, "o/r#4"],
    [{ kind: "github-commit", host: "github.com", owner: "o", repo: "r", sha }, "o/r@0123456"],
    [
      {
        kind: "github-compare",
        host: "github.com",
        owner: "o",
        repo: "r",
        base: "main",
        head: "x",
      },
      "o/r main...x",
    ],
    [{ kind: "local-commit", repoPath: "/home/u/repo", rev: sha }, "/home/u/repo@0123456"],
    [{ kind: "local-commit", repoPath: "/home/u/repo", rev: "HEAD~2" }, "/home/u/repo@HEAD~2"],
    [
      { kind: "local-range", repoPath: "/home/u/repo", base: "main", head: "feat" },
      "/home/u/repo main..feat",
    ],
    [
      {
        kind: "local-range",
        repoPath: "/home/u/repo",
        base: "main",
        head: "feat",
        mergeBase: true,
      },
      "/home/u/repo main...feat",
    ],
  ] as const)("%o → %s", (ref, text) => {
    expect(describeSource(ref)).toBe(text);
  });

  it("names local repositories by their folder only when short (POSIX and Windows paths)", () => {
    expect(
      describeSource(
        { kind: "local-commit", repoPath: "/home/u/repo/", rev: "HEAD" },
        { short: true },
      ),
    ).toBe("repo@HEAD");
    expect(
      describeSource(
        { kind: "local-range", repoPath: "C:\\Users\\u\\proj", base: "a", head: "b" },
        { short: true },
      ),
    ).toBe("proj a..b");
  });

  it("does not shorten a 40-character rev that isn't a hex sha", () => {
    const rev = "release/".padEnd(40, "x");
    expect(describeSource({ kind: "local-commit", repoPath: "/r", rev })).toBe(`/r@${rev}`);
  });
});
