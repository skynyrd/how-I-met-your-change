import type { ChangeInventory, ChangeMeta, SourceRef, UnitClassification } from "@himyc/schema";
import { describeSource } from "@himyc/schema";
import type { ContextRegistry } from "./repo-tools";
import type { InvestigateCall, StructureCall } from "./schemas";

export interface RepoContextLike {
  readme?: { path: string; text: string };
  manifests: { path: string; content: string }[];
  topLevelTree: string[];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (truncated)` : s);

/** Untrusted data goes inside clearly delimited sections (D7.8). */
export function section(name: string, body: string): string {
  return `<${name}>\n${body.trim()}\n</${name}>`;
}

export function changeHeader(source: SourceRef, meta: ChangeMeta): string {
  const lines = [
    `Source: ${describeSource(source)}${meta.url ? ` (${meta.url})` : ""}`,
    `Title: ${meta.title}`,
    `Authors: ${meta.authors.map((a) => a.login ?? a.name).join(", ") || "unknown"}`,
  ];
  if (meta.labels?.length) lines.push(`Labels: ${meta.labels.join(", ")}`);
  const parts = [section("change", lines.join("\n"))];
  parts.push(
    section("pr_description", meta.description?.trim() ? clip(meta.description, 6000) : "(none)"),
  );
  const commits = meta.commits
    .slice(-30)
    .map(
      (c) =>
        `- ${c.sha.slice(0, 10)} ${c.subject}${c.body ? `\n  ${clip(c.body, 800).replace(/\n/g, "\n  ")}` : ""}`,
    )
    .join("\n");
  parts.push(section("commit_messages", commits || "(none)"));
  if (meta.linkedIssues.length)
    parts.push(
      section(
        "linked_issues",
        meta.linkedIssues
          .map((i) => `${i.ref} ${i.title}\n${clip(i.body ?? "", 2000)}`)
          .join("\n\n"),
      ),
    );
  return parts.join("\n\n");
}

export function repoGist(ctx: RepoContextLike): string {
  const parts: string[] = [];
  if (ctx.readme) parts.push(`README (${ctx.readme.path}):\n${clip(ctx.readme.text, 2500)}`);
  if (ctx.manifests.length) parts.push(`Manifests: ${ctx.manifests.map((m) => m.path).join(", ")}`);
  if (ctx.topLevelTree.length)
    parts.push(`Top-level layout:\n${ctx.topLevelTree.slice(0, 80).join("\n")}`);
  return section("repository", parts.join("\n\n") || "(no context)");
}

export function classificationTable(
  inv: ChangeInventory,
  classification: Record<string, UnitClassification>,
  filter?: (tier: string) => boolean,
): string {
  const files = new Map(inv.files.map((f) => [f.id, f]));
  return inv.units
    .filter((u) => classification[u.id] && (!filter || filter(classification[u.id]!.tier)))
    .map((u) => {
      const c = classification[u.id]!;
      const f = files.get(u.fileId)!;
      return `${u.id} [${c.tier}/${c.category}] ${f.id} ${f.path}${u.symbol ? ` · ${u.symbol.name}` : ""} — ${c.summary}`;
    })
    .join("\n");
}

export function findingsText(inv: InvestigateCall | null, registry: ContextRegistry): string {
  if (!inv) return section("investigation", "(not run)");
  const parts = [
    `Prior behavior: ${inv.priorBehavior || "(unknown)"}`,
    inv.entryPoints.length
      ? `Entry points:\n${inv.entryPoints.map((e) => `- ${e}`).join("\n")}`
      : "",
    ...inv.findings.map(
      (f) =>
        `Q: ${f.question}\nA: ${f.answer} [${f.evidence.level}]${f.refs.length ? `\n   refs: ${f.refs.map((r) => `${r.fileId} ${r.from}-${r.to}`).join(", ")}` : ""}`,
    ),
    inv.openQuestions.length
      ? `Open questions:\n${inv.openQuestions.map((q) => `- ${q}`).join("\n")}`
      : "",
  ].filter(Boolean);
  const ctxFiles = registry.list();
  if (ctxFiles.length)
    parts.push(
      `Context files read (citable by X id and line number):\n${ctxFiles
        .map(
          (f) =>
            `${f.id} ${f.path} (${f.side === "old" ? "base" : "head"}) lines ${f.ranges.map((r) => `${r.start}-${r.end}`).join(", ")}`,
        )
        .join("\n")}`,
    );
  return section("investigation", parts.join("\n\n"));
}

/** Context windows (with line numbers) so later stages can quote X files. */
export function contextWindowsText(registry: ContextRegistry, maxChars = 12_000): string {
  let out = "";
  for (const w of registry.windows()) {
    const f = registry.get(w.fileId)!;
    const body = w.lines.map((l, i) => `${w.start + i} | ${l}`).join("\n");
    const chunk = `${w.fileId} ${f.path} (${f.side === "old" ? "base" : "head"}):\n${body}\n\n`;
    if (out.length + chunk.length > maxChars) break;
    out += chunk;
  }
  return out ? section("context_files", out) : "";
}

export function conceptsText(s: StructureCall): string {
  const order = s.order.teachingOrder;
  const byId = new Map(s.concepts.map((c) => [c.id, c]));
  return section(
    "concepts",
    order
      .map((id, i) => {
        const c = byId.get(id)!;
        const rel = c.relations.map((r) => `${r.kind} ${r.target}`).join(", ");
        return `${i + 1}. ${c.id} "${c.title}" — ${c.thesis}\n   units: ${c.unitIds.join(", ") || "-"}; supporting: ${c.supportingUnitIds.join(", ") || "-"}${rel ? `; ${rel}` : ""}`;
      })
      .join("\n"),
  );
}
