import { DEFAULT_THEME } from "@mantine/core";
import { describe, expect, it } from "vitest";
import { readableOnWash } from "../src/design/mantine";
import { contrast } from "../src/design/themes";

describe("Mantine light variants", () => {
  it("keep 4.5:1 text on their wash in the light scheme, for every color", () => {
    for (const [name, shades] of Object.entries(DEFAULT_THEME.colors)) {
      if (name === "dark") continue;
      const s6 = shades[6];
      const wash = `#${[1, 3, 5]
        .map((i) => Math.round(255 * 0.9 + Number.parseInt(s6.slice(i, i + 2), 16) * 0.1))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
      expect(contrast(readableOnWash(shades), wash), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});
