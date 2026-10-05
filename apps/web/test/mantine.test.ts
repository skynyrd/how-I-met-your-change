import { DEFAULT_THEME } from "@mantine/core";
import { describe, expect, it } from "vitest";
import { readableOnWash } from "../src/design/mantine";
import { contrast } from "../src/design/themes";

describe("Mantine light variants", () => {
  it("keep 4.5:1 text on their background (shade 1, hover shade 2) in the light scheme, for every color", () => {
    for (const [name, shades] of Object.entries(DEFAULT_THEME.colors)) {
      if (name === "dark") continue;
      for (const bg of [shades[1], shades[2]])
        expect(contrast(readableOnWash(shades), bg), `${name} on ${bg}`).toBeGreaterThanOrEqual(
          4.5,
        );
    }
  });
});
