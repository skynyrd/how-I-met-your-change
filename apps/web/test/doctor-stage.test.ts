import { describe, expect, it } from "vitest";
import { stageName } from "../src/doctor/stageName";

describe("what a recent Claude Code call was for (edge cases)", () => {
  it("titles only a step's call with its concept", () => {
    expect(stageName("present_C12_2")).toEqual({ name: "Writing a step", title: "Concept C12" });
    expect(stageName("investigate_C3")).toEqual({ name: "Looking around the repository" });
    expect(stageName("present")).toEqual({ name: "Writing a step" });
    expect(stageName("present_notes")).toEqual({ name: "Notes for skipped blocks" });
    expect(stageName("present_c2")).toEqual({ name: "Writing a step" });
  });

  it("names a follow-up by what it completes, whatever call it follows", () => {
    expect(stageName("synthesis_shorten")).toEqual({ name: "Shortening long texts" });
    expect(stageName("later_stage_shorten")).toEqual({ name: "Shortening long texts" });
    // only as the last part
    expect(stageName("present_notes_C2")).toEqual({ name: "Writing a step", title: "Concept C2" });
  });

  it("shows the raw stage for anything it does not know", () => {
    expect(stageName("")).toEqual({ name: "" });
    expect(stageName("notes")).toEqual({ name: "notes" });
    expect(stageName("_present")).toEqual({ name: "_present" });
    expect(stageName("PRESENT_C1")).toEqual({ name: "PRESENT_C1" });
  });

  // Suspected bug: the lookups are plain object literals, so names on
  // Object.prototype resolve to functions ("constructor" → [Function: Object]).
  it.fails("never returns a non-string name for a stage named like an Object member", () => {
    for (const stage of ["constructor", "toString", "x_constructor", "valueOf_C1"])
      expect(typeof stageName(stage).name, stage).toBe("string");
  });
});
