import { describe, expect, it } from "vitest";
import { IdSpace } from "../src/convert";
import { DIAGRAMS, NARRATIVE, PRESENT, SYNTHESIS } from "../src/prompts";

const node = (id: string, label: string, group: string) => ({
  id,
  label,
  sublabel: "",
  group,
  role: "component" as const,
  status: "unchanged" as const,
  conceptId: "",
});

describe("diagrams from a stage's answer", () => {
  it("groups the nodes by the application that owns them", () => {
    const d = new IdSpace().scope().diagram({
      id: "menu",
      kind: "sequence",
      title: "",
      caption: "",
      nodes: [
        node("guest", "Guest", ""),
        node("screen", "MenuScreen", "menu-app"),
        node("api", "MenuController", "restaurant-service"),
        node("resolver", "PublishedMenuResolver", " Menu-App "),
      ],
      edges: [{ from: "guest", to: "screen", label: "", status: "unchanged", style: "sync" }],
    });
    // one group per name (case and spaces aside), in the order the names appear
    expect(d.groups).toEqual([
      { id: "g1", label: "menu-app", nodeIds: ["screen", "resolver"] },
      { id: "g2", label: "restaurant-service", nodeIds: ["api"] },
    ]);
    expect(d.kind).toBe("sequence");
  });

  it("has no groups when no node names its application", () => {
    const d = new IdSpace().scope().diagram({
      id: "d",
      kind: "flow",
      title: "",
      caption: "",
      nodes: [node("a", "A", ""), node("b", "B", "")],
      edges: [],
    });
    expect(d.groups).toBeUndefined();
  });

  it("asks every stage that draws for the owners, and for a sequence only when it helps", () => {
    for (const prompt of [NARRATIVE, PRESENT, SYNTHESIS]) expect(prompt).toContain(DIAGRAMS);
    expect(DIAGRAMS).toContain('"group" names the application, service or library');
    expect(DIAGRAMS).toContain('Use "sequence" only for at least 3 participants and 5 messages');
  });
});
