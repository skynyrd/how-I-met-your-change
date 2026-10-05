import { describe, expect, it } from "vitest";
import { stageName } from "../src/doctor/stageName";

describe("what a recent Claude Code call was for", () => {
  it("names the stage, with the step's concept as its title", () => {
    expect(stageName("triage_1")).toEqual({ name: "Sorting the changes" });
    expect(stageName("present_C2")).toEqual({ name: "Writing a step", title: "Concept C2" });
  });

  it("names follow-up calls for what they complete", () => {
    expect(stageName("present_C2_notes")).toEqual({
      name: "Notes for skipped blocks",
      title: "Concept C2",
    });
    expect(stageName("assemble_shorten")).toEqual({ name: "Shortening long texts" });
  });

  it("shows an unknown stage as it is", () => {
    expect(stageName("call")).toEqual({ name: "call" });
  });
});
