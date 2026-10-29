#!/usr/bin/env node
// A fake `claude` that answers any pipeline stage with minimal valid JSON by
// parsing the prompt (labelled diff format). Used by CLI, server and browser
// end-to-end tests (`SMART_FAKE_CLAUDE`).
import { appendFileSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
if (args[0] === "--version") {
  console.log("2.1.288 (Claude Code)");
  process.exit(0);
}
if (args[0] === "auth") {
  console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }));
  process.exit(0);
}
let prompt = "";
for await (const c of process.stdin) prompt += c;
// HIMYC_FAKE_DELAY_MS slows the answer down on purpose (progress UIs): half of
// it "thinking", half streaming the structured answer in chunks
const delay = Number(process.env.HIMYC_FAKE_DELAY_MS ?? 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
// HIMYC_FAKE_MEASURE=<file>: one JSON line per call with what it was sent (sizes only)
if (process.env.HIMYC_FAKE_MEASURE && args[0] === "-p") {
  const sys = flag("--system-prompt-file");
  appendFileSync(
    process.env.HIMYC_FAKE_MEASURE,
    `${JSON.stringify({
      task: /^TASK: ([^\n]{0,40})/m.exec(prompt)?.[1] ?? "(question)",
      model: flag("--model"),
      effort: flag("--effort") ?? null,
      tools: args.includes("--mcp-config"),
      system: sys ? readFileSync(sys, "utf8").length : 0,
      prompt: prompt.length,
      schema: (flag("--json-schema") ?? "").length,
    })}\n`,
  );
}
if (process.env.HIMYC_FAKE_LOG)
  appendFileSync(process.env.HIMYC_FAKE_LOG, `${prompt.split("\n")[0]}\n`);
// token counts like Claude Code's result event, from what was sent (~4 chars a token)
const sentChars = () => {
  const sys = flag("--system-prompt-file");
  return (
    (sys ? readFileSync(sys, "utf8").length : 0) +
    prompt.length +
    (flag("--json-schema") ?? "").length
  );
};
// the first turn writes the prompt to the cache, later turns read it back
const usage = (answer, turns) => {
  const sent = Math.ceil(sentChars() / 4);
  return {
    num_turns: turns,
    usage: {
      input_tokens: 40,
      cache_creation_input_tokens: sent + 300 * (turns - 1),
      cache_read_input_tokens: sent * (turns - 1),
      output_tokens: Math.ceil(answer.length / 4),
    },
  };
};

// MCP tools, if configured
const cfgPath = flag("--mcp-config");
const servers = cfgPath ? Object.entries(JSON.parse(readFileSync(cfgPath, "utf8")).mcpServers) : [];
let id = 0;
const rpc = async (url, method, params) =>
  (
    await fetch(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    })
  ).json();
for (const [, s] of servers) await rpc(s.url, "initialize", { protocolVersion: "2025-06-18" });
// like Claude Code, report the model an alias resolves to
const LATEST = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-4-5-20251001",
  fable: "claude-fable-5-1",
};
const requested = flag("--model") ?? "opus";
out({
  type: "system",
  subtype: "init",
  tools: ["StructuredOutput", ...(servers.length ? ["mcp__himyc__read_file"] : [])],
  mcp_servers: servers.map(([n]) => ({ name: n, status: "connected" })),
  model: LATEST[requested] ?? requested,
});

// parse the labelled diff: ### U1  F2 path …  /  @@ F2.H1 …  /  L3    + text
const units = [];
/** hunk id → its printed lines, in order */
const hunks = new Map();
let cur = null;
let hunk = null;
for (const line of prompt.split("\n")) {
  const u = /^### (U\d+)\s+(F\d+) (\S+)/.exec(line);
  if (u) {
    cur = { id: u[1], file: u[2], path: u[3], adds: [], all: [], signals: "" };
    units.push(cur);
    continue;
  }
  if (cur && line.startsWith("signals:")) cur.signals = line;
  const h = /^@@ (F\d+\.H\d+)/.exec(line);
  if (h) {
    hunk = h[1];
    if (!hunks.has(hunk)) hunks.set(hunk, { path: cur?.path ?? "", lines: [] });
  }
  // "L3    + text": the local id padded to 5, a space, the mark, a space, the text
  const l = /^(L\d+) /.exec(line);
  const mark = l ? line[Math.max(5, l[1].length) + 1] : undefined;
  if (l && cur && hunk && (mark === "+" || mark === "-" || mark === " ")) {
    cur.all.push(`${hunk}.${l[1]}`);
    if (mark === "+") cur.adds.push(`${hunk}.${l[1]}`);
    const text = line.slice(Math.max(5, l[1].length) + 3);
    hunks.get(hunk).lines.push({ id: `${hunk}.${l[1]}`, mark, text });
  }
}
/** The step's hunks, as the PRESENT prompt lists them under <step_hunks>. */
const stepHunks = [
  ...(/<step_hunks>([\s\S]*?)<\/step_hunks>/.exec(prompt)?.[1] ?? "").matchAll(
    /^\d+\. (F\d+\.H\d+) /gm,
  ),
].map((m) => m[1]);
/** A note on a hunk's first added line (or deleted line, if it only deletes). */
const noteOn = (id) => {
  {
    const h = hunks.get(id);
    // like a real note: on a line of code, never on a comment or a blank line
    const code = (x) => x.text.trim() !== "" && !/^(\/\/|\/\*|\*|#|--|<!--)/.test(x.text.trim());
    const line =
      h?.lines.find((x) => x.mark === "+" && code(x)) ??
      h?.lines.find((x) => x.mark === "-" && code(x));
    if (!line) return [];
    // like a real note: names in backticks (an unquoted snake_case path would read as *emphasis*)
    const file = h.path.slice(h.path.lastIndexOf("/") + 1);
    const snippet = line.text.trim().slice(0, 48).replace(/`/g, "'");
    const what = line.mark === "+" ? "is new here" : "is removed here";
    return [{ at: line.id, text: `In \`${file}\`, \`${snippet}\` ${what}.` }];
  }
};
/**
 * One note per hunk of the step. HIMYC_FAKE_SKIP_NOTES=<n> leaves the last n
 * hunks (all but the first, at most) without one, like a model that skipped
 * some: the pipeline's follow-up fills them in.
 */
const walkthrough = () => {
  const skip = Math.min(Number(process.env.HIMYC_FAKE_SKIP_NOTES ?? 0), stepHunks.length - 1);
  return stepHunks.slice(0, stepHunks.length - Math.max(skip, 0)).flatMap(noteOn);
};
const ref = (u) => {
  const lines = u.adds.length ? u.adds : u.all;
  return {
    id: "R1",
    fileId: u.file,
    side: u.adds.length ? "new" : "old",
    from: lines[0],
    to: lines[lines.length - 1],
    emphasis: [],
    role: "primary",
    label: "",
  };
};
const block = (text, refs = []) => ({
  type: refs.length ? "excerpt" : "prose",
  text,
  refs,
  tone: "none",
  diagram: null,
});
const dia = (cid) => ({
  id: "d",
  kind: "flow",
  title: "",
  caption: "",
  nodes: [
    {
      id: "a",
      label: "Caller",
      sublabel: "",
      group: "",
      role: "component",
      status: "unchanged",
      conceptId: "",
    },
    {
      id: "b",
      label: "Changed code",
      sublabel: "",
      group: "",
      role: "component",
      status: "changed",
      conceptId: cid,
    },
  ],
  edges: [{ from: "a", to: "b", label: "", status: "unchanged", style: "sync" }],
});

// questions (no --json-schema): a plain-text answer, streamed, after one read
if (!flag("--json-schema")) {
  const question = /<question>\n?([\s\S]*?)\n?<\/question>/.exec(prompt)?.[1]?.trim() ?? "?";
  if (servers.length && units[0]) {
    const [, s] = servers[0];
    await rpc(s.url, "tools/call", {
      name: "read_file",
      arguments: { path: units[0].path, side: "head", startLine: 1, endLine: 3 },
    });
  }
  const text = `Fake answer to “${question}”. The change is in \`${units[0]?.path ?? "the code"}\`.`;
  const ev = (event) => out({ type: "stream_event", event });
  await sleep(delay / 2); // "thinking"
  ev({ type: "content_block_start", index: 0, content_block: { type: "text" } });
  for (const chunk of text.match(/.{1,12}/g) ?? []) {
    ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: chunk } });
    await sleep(delay / 20);
  }
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    duration_ms: 5,
    ...usage(text, servers.length ? 2 : 1),
  });
  process.exit(0);
}

let value;
const task = /^TASK: (\w+)/m.exec(prompt)?.[1];
// HIMYC_FAKE_HANG=<task word> ("triage"): Claude Code retries a busy API, then never answers
if (task && process.env.HIMYC_FAKE_HANG === task) {
  for (const attempt of [1, 2])
    out({
      type: "system",
      subtype: "api_retry",
      attempt,
      error: "overloaded_error",
      error_status: 529,
    });
  process.stderr.write("API Error: 529 overloaded_error, retrying\n");
  await new Promise(() => setInterval(() => {}, 60_000));
}
if (task === "triage") {
  const cls = units.map((u) => {
    const fmt = /whitespace-only/.test(u.signals);
    return {
      unitId: u.id,
      tier: fmt ? "other" : "meaningful",
      category: fmt ? "formatting" : "business-logic",
      summary: "Changes code",
      confidence: 0.8,
      rationale: fmt ? "Whitespace only" : "Core change",
    };
  });
  value = prompt.includes('"brief"')
    ? {
        brief: {
          statedProblem: "",
          statedIntent: "",
          quotes: [],
          vocabulary: [],
          repoGist: "A repository.",
        },
        units: cls,
      }
    : { units: cls };
} else if (task === "investigate") {
  const [, s] = servers[0];
  const r = await rpc(s.url, "tools/call", {
    name: "read_file",
    arguments: { path: units[0].path, side: "head", startLine: 1, endLine: 2 },
  });
  const xid = /^(X\d+)/.exec(r.result.content[0].text)?.[1];
  value = {
    findings: xid
      ? [
          {
            question: "Where is it?",
            answer: "Here {{ref:R1}}.",
            refs: [
              {
                id: "R1",
                fileId: xid,
                side: "new",
                from: "1",
                to: "1",
                emphasis: [],
                role: "context",
                label: "",
              },
            ],
            evidence: { level: "inferred", sources: [], reasoning: "Read it." },
          },
        ]
      : [],
    priorBehavior: "",
    entryPoints: [],
    openQuestions: [],
  };
} else if (task === "design") {
  const meaningful = [...prompt.matchAll(/^(U\d+) \[meaningful\//gm)].map((m) => m[1]);
  value = {
    concepts: [
      {
        id: "C1",
        title: "The change",
        kicker: "The idea",
        thesis: "The code changes.",
        significance: ["business-logic"],
        unitIds: meaningful,
        supportingUnitIds: [],
        relations: [],
      },
    ],
    order: {
      teachingOrder: ["C1"],
      rationale: "Only one.",
      bridges: [{ conceptId: "C1", learned: "You saw the change.", next: "" }],
    },
  };
} else if (task === "complete") {
  // follow-up: notes for the blocks a step's walkthrough skipped
  value = { annotations: [...hunks.keys()].flatMap(noteOn) };
} else if (task === "shorten") {
  // the instructions name <texts> too: the section is the one holding a JSON list
  const texts = JSON.parse(/<texts>\s*(\[[\s\S]*?\])\s*<\/texts>/.exec(prompt)?.[1] ?? "[]");
  value = {
    texts: texts.map((t) => {
      let cut = "";
      for (const w of t.text.split(" ")) {
        if (`${cut} ${w}`.trim().length >= t.target) break;
        cut = `${cut} ${w}`.trim();
      }
      return { key: t.key, text: `${cut.replace(/[.,;:]$/, "")}.` };
    }),
  };
} else if (task === "write" && prompt.includes("TASK: write the opening")) {
  value = {
    // HIMYC_FAKE_LONG=1: a headline past the reader's cap, for the shortening call
    headline: process.env.HIMYC_FAKE_LONG
      ? `The code changes in a small way, ${"and then it changes a little more, ".repeat(5)}until it is done.`
      : "The code changes in a small way.",
    problem: {
      headline: "Something needed changing.",
      perspective: "developer",
      // the narrative prompt asks for who, then the user flow as a list
      affected:
        "Developers who run the code see the old values.\n\n- A developer starts the app.\n- The app reads the values.\n- The app shows the old values.",
      evidenceSummary: "undocumented",
      body: [block("The change does not state its motivation.")],
      refs: [],
      claims: [],
    },
    solution: {
      headline: "Change the code.",
      body: [block("It changes.")],
      refs: [],
      claims: [],
      before: null,
      after: null,
      whyItWorks: "Because.",
    },
  };
} else if (task === "write" && prompt.includes('TASK: write "How it fits together"')) {
  value = {
    summary: "It fits.",
    flow: dia("C1"),
    answers: {
      problem: "p",
      affected: "a",
      solution: "s",
      whyItWorks: "w",
      keyPieces: [{ conceptId: "C1", oneLiner: "The change" }],
      connections: "c",
      otherChanges: "o",
    },
  };
} else if (task === "write") {
  const cid = /writing step \d+ of \d+: (C\d+)/.exec(prompt)[1];
  const u = units.find((x) => x.all.length);
  value = {
    conceptId: cid,
    body: [block("Look at {{ref:R1}}."), block("", ["R1"])],
    why: "Why not.",
    refs: [ref(u)],
    layout: "prose-then-excerpt",
    annotations: walkthrough(),
    tourOrder: [],
    claims: [],
    suggestedQuestions: [],
  };
} else {
  value = {};
}
if (args.includes("--include-partial-messages")) {
  const ev = (event) => out({ type: "stream_event", event });
  ev({ type: "content_block_start", index: 0, content_block: { type: "thinking" } });
  ev({
    type: "content_block_delta",
    index: 0,
    delta: { type: "thinking_delta", thinking: "Hmm." },
  });
  await sleep(delay / 2);
  ev({
    type: "content_block_start",
    index: 1,
    content_block: { type: "tool_use", name: "StructuredOutput" },
  });
  const json = JSON.stringify(value);
  const step = Math.max(1, Math.ceil(json.length / 8));
  for (let i = 0; i < json.length; i += step) {
    ev({
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json: json.slice(i, i + step) },
    });
    await sleep(delay / 16);
  }
} else await sleep(delay);
out({
  type: "result",
  subtype: "success",
  is_error: false,
  result: "",
  structured_output: value,
  total_cost_usd: 0.01,
  duration_ms: 5,
  ...usage(JSON.stringify(value), servers.length ? 2 : 1),
});
