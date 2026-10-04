import { describe, expect, it } from "vitest";
import { codeBreakParts } from "../src/richtext/codeBreaks";
import { parsePlace, placeHash, placeKey } from "../src/story/reader/place";
import { pickInView } from "../src/story/reader/scroll";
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

describe("the note in view after the reader scrolled", () => {
  // notes 1–5 with their lines' tops; the reader sees 300–700
  const ys = [
    [1, 100],
    [2, 250],
    [3, 400],
    [4, 650],
    [5, 900],
  ] as const;

  it("opens the first note in view going forward, the last going back", () => {
    expect(pickInView(ys, "forward", 300, 700)).toBe(3);
    expect(pickInView(ys, "back", 300, 700)).toBe(4);
  });

  it("between two notes: the next one below, or the one above", () => {
    expect(pickInView(ys, "forward", 420, 640)).toBe(4);
    expect(pickInView(ys, "back", 420, 640)).toBe(3);
  });

  it("above or below all the notes it keeps the walkthrough's own place", () => {
    // reading the explanation above the code (a phone): → never starts over at note 1
    expect(pickInView(ys, "forward", -900, 50)).toBeNull();
    expect(pickInView(ys, "back", -900, 50)).toBeNull();
    expect(pickInView(ys, "forward", 1000, 1400)).toBeNull();
    expect(pickInView([], "forward", 0, 100)).toBeNull();
  });
});

describe("break points in long inline code", () => {
  it("before a member access, after a bracket, a comma or a slash", () => {
    expect(codeBreakParts("unawaited(router.push(RouteNames.orderStatusPath")).toEqual([
      "unawaited(",
      "router",
      ".push(",
      "RouteNames",
      ".orderStatusPath",
    ]);
    expect(codeBreakParts("services/restaurant-service/src/main")).toEqual([
      "services/",
      "restaurant-service/",
      "src/",
      "main",
    ]);
  });

  it("leaves short code and plain names whole", () => {
    expect(codeBreakParts("router.push(x)")).toEqual(["router.push(x)"]);
    const name = "CounterPaymentCaptureCoordinatorFactoryProviderImplementation";
    expect(codeBreakParts(name)).toEqual([name]);
    // an ellipsis or a leading dot is not a member access
    expect(codeBreakParts("someLongName... and .gitignore here")).toEqual([
      "someLongName... and .gitignore here",
    ]);
  });
});
