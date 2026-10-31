import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, type DiagramSpec, ExportLayout } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { simpleLayout } from "../src/diagram/fallback";
import { type Layout, layoutDiagram, type NodeBox, precomputeLayouts } from "../src/diagram/layout";
import { sequenceLayout } from "../src/diagram/sequence";
import { textAlternative } from "../src/diagram/text";

const story = ChangeStory.parse(
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data/retry-idempotency.json"),
      "utf8",
    ),
  ).story,
);
const problem = story.problem!.body.flatMap((b) => (b.type === "diagram" ? [b.diagram] : []))[0]!;
const synthesis = story.synthesis!.flow;

const node = (id: string, label: string, o: Partial<DiagramSpec["nodes"][number]> = {}) => ({
  id,
  label,
  ...o,
});

/** A menu read across two applications: the shape the owner asked about. */
const menu: DiagramSpec = {
  id: "menu",
  kind: "sequence",
  nodes: [
    node("guest", "Guest", { role: "actor" }),
    node("screen", "MenuScreen"),
    node("resolver", "PublishedMenuResolver"),
    node("api", "MenuController"),
    node("db", "menus table", { role: "data" }),
  ],
  edges: [
    { from: "guest", to: "screen", label: "opens the menu" },
    { from: "screen", to: "resolver", label: "resolve()" },
    { from: "resolver", to: "api", label: "GET /menus/published" },
    { from: "api", to: "db", label: "select published" },
    { from: "db", to: "api", label: "rows", style: "data" },
    { from: "api", to: "api", label: "map to MenuDto" },
    { from: "api", to: "resolver", label: "the published menu", style: "data" },
    { from: "resolver", to: "screen", label: "Menu", style: "data" },
  ],
  groups: [
    { id: "g1", label: "menu-app", nodeIds: ["screen", "resolver"] },
    { id: "g2", label: "restaurant-service", nodeIds: ["api", "db"] },
  ],
};

const inside = (b: NodeBox, g: { x: number; y: number; w: number; h: number }) =>
  b.x >= g.x && b.y >= g.y && b.x + b.w <= g.x + g.w && b.y + b.h <= g.y + g.h;
const apart = (a: NodeBox, b: NodeBox) =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

/** Every application's region holds its nodes, and no other node. */
function expectRegions(spec: DiagramSpec, l: Layout) {
  expect(l.groups.map((g) => g.label)).toEqual((spec.groups ?? []).map((g) => g.label));
  for (const g of spec.groups ?? []) {
    const box = l.groups.find((b) => b.id === g.id)!;
    for (const [id, n] of l.nodes) {
      if (g.nodeIds.includes(id)) expect(inside(n, box), `${id} in ${g.label}`).toBe(true);
      else expect(apart(n, { ...box, id: g.id }), `${id} outside ${g.label}`).toBe(true);
    }
    expect(box.x + box.w).toBeLessThanOrEqual(l.width);
    expect(box.y + box.h).toBeLessThanOrEqual(l.height);
  }
}

describe("a sequence diagram (Epic 10)", () => {
  const l = sequenceLayout(menu);

  it("puts each application's participants side by side, inside its region", () => {
    const xs = menu.nodes.map((n) => l.nodes.get(n.id)!.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs); // left to right as given
    expectRegions(menu, l);
    // the two regions don't touch
    const [app, svc] = l.groups;
    expect(app!.x + app!.w).toBeLessThan(svc!.x);
  });

  it("draws the messages top to bottom, in order, each label between its lifelines", () => {
    const ys = l.edges.map((e) => e.points[0]!.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(new Set(ys).size).toBe(ys.length);
    expect(l.edges.map((e) => e.label?.text)).toEqual([
      "1. opens the menu",
      "2. resolve()",
      "3. GET /menus/published",
      "4. select published",
      "5. rows",
      "6. map to MenuDto",
      "7. the published menu",
      "8. Menu",
    ]);
    const x = (id: string) => l.lifelines!.find((v) => v.id === id)!.x;
    for (const [i, e] of menu.edges.entries()) {
      const label = l.edges[i]!.label!;
      if (e.from === e.to) {
        // a step inside one participant: a loop, its label right of it
        expect(l.edges[i]!.points).toHaveLength(4);
        expect(label.x).toBeGreaterThan(x(e.from));
        continue;
      }
      const [lo, hi] = [x(e.from), x(e.to)].sort((a, b) => a - b);
      expect(label.x).toBeGreaterThanOrEqual(lo!);
      expect(label.x + label.w).toBeLessThanOrEqual(hi!);
    }
  });

  it("gives every participant a lifeline from its box to below the last message", () => {
    const last = Math.max(...l.edges.flatMap((e) => e.points.map((p) => p.y)));
    expect(l.lifelines!.map((v) => v.id)).toEqual(menu.nodes.map((n) => n.id));
    for (const v of l.lifelines!) {
      const box = l.nodes.get(v.id)!;
      expect(v.x).toBeCloseTo(box.x + box.w / 2);
      expect(v.y1).toBe(box.y + box.h);
      expect(v.y2).toBeGreaterThan(last);
    }
    expect(l.height).toBeGreaterThan(last);
  });

  it("keeps an application's participants together, wherever the spec lists them", () => {
    const mixed: DiagramSpec = {
      ...menu,
      nodes: [menu.nodes[1]!, menu.nodes[3]!, menu.nodes[2]!, menu.nodes[0]!, menu.nodes[4]!],
    };
    const m = sequenceLayout(mixed);
    const order = [...m.nodes.values()].sort((a, b) => a.x - b.x).map((n) => n.id);
    expect(order).toEqual(["screen", "resolver", "api", "db", "guest"]);
    expectRegions(mixed, m);
  });

  it("is the layout of a sequence, online and offline", async () => {
    expect(simpleLayout(menu)).toEqual(l);
    expect(await layoutDiagram(menu)).toEqual(l);
  });
});

describe("applications as regions in a flow", () => {
  const flow: DiagramSpec = { ...menu, id: "menu-flow", kind: "flow" };

  it("draws a region around each application's nodes with ELK", async () => {
    for (const spec of [flow, synthesis]) expectRegions(spec, await layoutDiagram(spec));
  });

  it("travels to an offline page with its regions; a sequence is laid out there", async () => {
    const [exported, ...rest] = await precomputeLayouts([flow, menu]);
    expect(rest).toEqual([]);
    expect(ExportLayout.parse(exported).groups).toEqual((await layoutDiagram(flow)).groups);
  });

  it("and without ELK, on an offline page made by himyc export", () => {
    for (const spec of [flow, synthesis]) {
      const l = simpleLayout(spec);
      expectRegions(spec, l);
      const boxes = [...l.nodes.values()];
      for (const a of boxes) for (const b of boxes) if (a !== b) expect(apart(a, b)).toBe(true);
    }
  });
});

describe("the text alternative", () => {
  it("names each component's application, then the messages in order", () => {
    expect(textAlternative(menu)).toBe(
      "menu-app: MenuScreen, PublishedMenuResolver. restaurant-service: MenuController, menus table. " +
        "1. Guest → MenuScreen: opens the menu; 2. MenuScreen → PublishedMenuResolver: resolve(); " +
        "3. PublishedMenuResolver → MenuController: GET /menus/published; 4. MenuController → menus table: select published; " +
        "5. menus table → MenuController: rows; 6. MenuController → MenuController: map to MenuDto; " +
        "7. MenuController → PublishedMenuResolver: the published menu; 8. PublishedMenuResolver → MenuScreen: Menu",
    );
  });

  it("stays a list of connections for a flow without applications", () => {
    const { groups: _g, ...plain } = problem;
    expect(textAlternative({ ...plain, kind: "flow" })).toBe(
      "Customer → Checkout (pays); Checkout → Payment worker (payment job); Payment worker → Stripe (charge); " +
        "Payment worker → Payment worker (no answer in time); Payment worker → Stripe (retry = new charge); " +
        "Stripe → Payment worker (a second charge)",
    );
  });
});
