import { describe, expect, it } from "vitest";
import { parsePlace, placeHash, placeKey } from "../src/story/reader/place";
import {
  firstSentence,
  plainSentence,
  ranges,
  shortestSuffixes,
  stripTokens,
} from "../src/story/reader/text";

const STEPS = ["problem", "solution", "c-C1", "c-C3", "fits", "other"];

describe("the reader's place in the address", () => {
  it("reads a step and a note", () => {
    expect(parsePlace("#c-C1/7", STEPS)).toEqual({ stepId: "c-C1", note: 7 });
    expect(parsePlace("c-C3/2", STEPS)).toEqual({ stepId: "c-C3", note: 2 });
  });

  it("reads a bare step as its first note (or none)", () => {
    expect(parsePlace("#other", STEPS)).toEqual({ stepId: "other", note: null });
    expect(parsePlace("#c-C1/0", STEPS)).toEqual({ stepId: "c-C1", note: null });
  });

  it("ignores what is not a step", () => {
    for (const hash of ["", "#", "#diff", "#file-F3", "#ref=R7", "#token=abc", "#c-C9/2", "#start"])
      expect(parsePlace(hash, STEPS)).toBeNull();
  });

  it("writes the place back", () => {
    expect(placeHash("c-C1", 7)).toBe("#c-C1/7");
    expect(placeHash("other", null)).toBe("#other");
    expect(placeHash("c-C1", 0)).toBe("#c-C1");
    expect(parsePlace(placeHash("c-C3", 12), STEPS)).toEqual({ stepId: "c-C3", note: 12 });
    expect(placeKey("/s/abc")).toBe("himyc-place:/s/abc");
  });
});

describe("the notes list's first sentence", () => {
  it("keeps inline code as code and drops interactive tokens", () => {
    expect(firstSentence("Looks up `findByKey(key)` first {{ref:R7}}. Then charges.")).toBe(
      "Looks up `findByKey(key)` first.",
    );
    expect(stripTokens("a {{claim:P1}} b {{concept:C2}} c")).toBe("a  b  c");
  });

  it("closes up only the space a dropped token leaves before a word-ending stop", () => {
    expect(firstSentence("The key is stored with the payment {{ref:R1}} , then reused.")).toBe(
      "The key is stored with the payment, then reused.",
    );
    // a dot that starts a name is not punctuation to close up
    expect(firstSentence("Reads the config from the .env file and the defaults")).toBe(
      "Reads the config from the .env file and the defaults",
    );
  });

  it("never ends a sentence inside inline code", () => {
    expect(
      firstSentence("Calls `order.complete(). now` and then returns the order to the app."),
    ).toBe("Calls `order.complete(). now` and then returns the order to the app.");
  });

  it("cuts a long first sentence, closing an open code span", () => {
    const long = `Uses \`${"A".repeat(200)}\` here`;
    const cut = firstSentence(long);
    expect(cut.endsWith("`…")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(142);
    expect(plainSentence(long)).not.toContain("`");
  });
});

describe("file labels", () => {
  it("are the shortest suffix that tells the files apart", () => {
    const m = shortestSuffixes([
      "services/a/src/OrderService.kt",
      "services/b/src/OrderService.kt",
      "services/a/src/LunchMenuService.kt",
      "README.md",
    ]);
    expect(m.get("services/a/src/LunchMenuService.kt")).toBe("LunchMenuService.kt");
    expect(m.get("README.md")).toBe("README.md");
    expect(m.get("services/a/src/OrderService.kt")).toBe("a/src/OrderService.kt");
    expect(m.get("services/b/src/OrderService.kt")).toBe("b/src/OrderService.kt");
  });

  it("note numbers read as ranges", () => {
    expect(ranges([1, 2, 3, 4, 9, 12, 13])).toBe("1–4, 9, 12–13");
    expect(ranges([5])).toBe("5");
    expect(ranges([])).toBe("");
  });
});
