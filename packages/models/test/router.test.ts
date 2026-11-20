import { isModelAlias, modelLabel } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DEFAULT_PROFILES,
  FakeRunner,
  LATEST_MODELS,
  ModelRouter,
  PINNED_MODELS,
  type RunnerEvent,
} from "../src";

const ask = { system: "", messages: [{ role: "user" as const, content: "hi" }] };

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => {
    open = r;
  });
  return { p, open };
}

describe("ModelRouter", () => {
  it("tells a waiting call it is queued, and only when it has to wait", async () => {
    const g = gate();
    const runner = new FakeRunner(async () => {
      await g.p;
      return { text: "ok" };
    });
    const router = new ModelRouter(
      new Map([["fake", runner]]),
      { runner: "fake", default: "m", roles: {} },
      { fake: 1 },
    );
    const first: RunnerEvent[] = [];
    const second: RunnerEvent[] = [];
    const a = router.for("writing").generateText({ ...ask, onEvent: (e) => first.push(e) });
    const b = router.for("writing").generateText({ ...ask, onEvent: (e) => second.push(e) });
    g.open();
    await Promise.all([a, b]);
    expect(first.filter((e) => e.type === "activity")).toEqual([]);
    expect(second).toContainEqual(expect.objectContaining({ type: "activity", phase: "queued" }));
    expect(runner.calls).toHaveLength(2);
  });

  it("shares one concurrency limit across roles of the same runner", async () => {
    let active = 0;
    let peak = 0;
    const runner = new FakeRunner(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return { text: "ok" };
    });
    const router = new ModelRouter(
      new Map([["fake", runner]]),
      { runner: "fake", default: "m", roles: {} },
      { fake: 1 },
    );
    await Promise.all(
      (["analysis", "writing", "questions", "light"] as const).map((r) =>
        router.for(r).generateText(ask),
      ),
    );
    expect(peak).toBe(1);
  });

  it("releases its slot when a call fails", async () => {
    let n = 0;
    const runner = new FakeRunner(async () => {
      if (n++ === 0) throw new Error("boom");
      return { text: "ok" };
    });
    const router = new ModelRouter(
      new Map([["fake", runner]]),
      { runner: "fake", default: "m", roles: {} },
      { fake: 1 },
    );
    await expect(router.for("writing").generateText(ask)).rejects.toThrow("boom");
    await expect(router.for("writing").generateText(ask)).resolves.toMatchObject({ text: "ok" });
  });

  it("never fails a call because the served-model bookkeeping threw", async () => {
    const runner = new FakeRunner(() => ({ value: { a: 1 }, servedModel: "claude-opus-5-5" }));
    const router = new ModelRouter(
      new Map([["fake", runner]]),
      { runner: "fake", default: "opus", roles: {} },
      {},
      {
        onServed: () => {
          throw new Error("disk full");
        },
      },
    );
    const r = await router
      .for("analysis")
      .generateObject({ ...ask, schema: z.object({ a: z.number() }), schemaName: "A" });
    expect(r).toMatchObject({ value: { a: 1 }, servedModel: "claude-opus-5-5" });
  });

  it("does not report a served model when the runner didn't name one", async () => {
    const seen: string[] = [];
    const router = new ModelRouter(
      new Map([["fake", new FakeRunner(() => ({ text: "ok" }))]]),
      { runner: "fake", default: "opus", roles: {} },
      {},
      { onServed: (_r, s) => seen.push(s) },
    );
    await router.for("light").generateText(ask);
    expect(seen).toEqual([]);
  });

  it("passes no effort when none is chosen, and the role's effort when it is", async () => {
    const runner = new FakeRunner(() => ({ text: "ok" }));
    const router = new ModelRouter(new Map([["fake", runner]]), {
      runner: "fake",
      default: "m",
      roles: {},
      effort: { analysis: "max" },
    });
    const light = router.for("light");
    expect(light).not.toHaveProperty("effort");
    await light.generateText(ask);
    await router.for("analysis").generateText(ask);
    expect(runner.calls.map((c) => c.effort)).toEqual([undefined, "max"]);
  });

  it("overrides any model the caller tries to pass", async () => {
    const runner = new FakeRunner(() => ({ text: "ok" }));
    const router = new ModelRouter(new Map([["fake", runner]]), {
      runner: "fake",
      default: "routed",
      roles: {},
    });
    await router.for("writing").generateText({ ...ask, model: "sneaky" } as typeof ask);
    expect(runner.calls[0]!.model).toBe("routed");
  });

  it("says how to fix a missing runner", () => {
    const router = new ModelRouter(new Map(), DEFAULT_PROFILES["claude-plan"]!);
    expect(() => router.for("writing")).toThrow(
      expect.objectContaining({
        code: "PROVIDER_NOT_CONFIGURED",
        hint: "Choose a model runner in Settings.",
      }),
    );
  });

  // BUG (latent): the concurrency limits are keyed by the Map key but looked
  // up by runner.info.id (router.ts:111 vs :128). A runner registered under
  // any other key crashes with "Cannot read properties of undefined (reading
  // 'busy')" instead of running. Engine.router() uses info.id as the key, so
  // production is not affected.
  it.fails("runs a runner registered under a key other than its info.id", async () => {
    const runner = new FakeRunner(() => ({ text: "ok" }));
    const router = new ModelRouter(new Map([["claude-code-cli", runner]]), {
      runner: "claude-code-cli",
      default: "m",
      roles: {},
    });
    await expect(router.for("writing").generateText(ask)).resolves.toMatchObject({ text: "ok" });
  });
});

describe("default profiles and the model catalog", () => {
  it("never routes any role to Haiku by default", () => {
    for (const p of Object.values(DEFAULT_PROFILES)) {
      for (const m of [p.default, ...Object.values(p.roles)])
        expect(modelLabel(m).startsWith("Haiku")).toBe(false);
    }
  });

  it("maps each alias to a pinned model of the same family", () => {
    for (const [alias, model] of Object.entries(LATEST_MODELS)) {
      expect(isModelAlias(alias)).toBe(true);
      expect(PINNED_MODELS).toContain(model);
      expect(modelLabel(model).split(" ")[0]!.toLowerCase()).toBe(alias);
    }
    expect(new Set(PINNED_MODELS).size).toBe(PINNED_MODELS.length);
  });
});
