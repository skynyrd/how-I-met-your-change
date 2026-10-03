import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { DiffFile } from "./DiffFile";
import styles from "./DiffPage.module.css";

type Filter = "all" | "story" | "other";

/** Diff mode (Epic 11): the familiar view, connected to the story. */
export function DiffPage({ model, basePath }: { model: StoryModel; basePath: string }) {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [filter, setFilter] = useState<Filter>("all");
  const files = model.bundle.inventory.files;
  const roles = useMemo(
    () => new Map(files.map((f) => [f.id, model.fileRole(f.id)])),
    [files, model],
  );

  // #ref=R7 → highlight the reference's lines and scroll to them
  const target = useMemo(() => {
    const m = /ref=(R\d+)/.exec(hash);
    if (!m) return null;
    const r = model.resolve(m[1]!);
    if (!r || r.isContext) return null;
    return {
      fileId: r.ref.fileId,
      lines: new Set(r.lines.map((l) => l.id)),
      first: r.lines[0]?.id,
    };
  }, [hash, model]);
  useEffect(() => {
    if (!target?.first) return;
    requestAnimationFrame(() =>
      document.getElementById(`L-${target.first}`)?.scrollIntoView({ block: "center" }),
    );
  }, [target]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "d") navigate(basePath);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [navigate, basePath]);

  const groups: { title: string; tier: string; ids: string[] }[] = [
    {
      title: "The story",
      tier: "meaningful",
      ids: files.filter((f) => roles.get(f.id)!.tier === "meaningful").map((f) => f.id),
    },
    {
      title: "Supporting",
      tier: "supporting",
      ids: files.filter((f) => roles.get(f.id)!.tier === "supporting").map((f) => f.id),
    },
    {
      title: "Other changes",
      tier: "other",
      ids: files.filter((f) => roles.get(f.id)!.tier === "other").map((f) => f.id),
    },
  ].filter((g) => g.ids.length);
  const shown = (id: string) =>
    filter === "all" ||
    (filter === "story" ? roles.get(id)!.tier !== "other" : roles.get(id)!.tier === "other");
  const toConcept = (c: string) => navigate(`${basePath}#${model.chapterOfConcept(c)?.id ?? ""}`);

  return (
    <div className={styles.page}>
      <nav className={styles.tree} aria-label="Changed files">
        <fieldset className={styles.filters} aria-label="Filter files">
          {(["all", "story", "other"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "story" ? "Story" : "Other"}
            </button>
          ))}
        </fieldset>
        {groups.map((g) => (
          <div key={g.title} className={styles.group} data-tier={g.tier}>
            <p className={styles.groupTitle}>{g.title}</p>
            <ul>
              {g.ids.map((id) => {
                const f = files.find((x) => x.id === id)!;
                const r = roles.get(id)!;
                return (
                  <li key={id} data-dim={!shown(id) || undefined}>
                    <a
                      href={`#file-${id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        document.getElementById(`file-${id}`)?.scrollIntoView({ block: "start" });
                      }}
                    >
                      <span className={styles.fname}>{f.path.split("/").pop()}</span>
                      <span className={styles.fdir}>
                        {f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""}
                      </span>
                    </a>
                    <span className={styles.fnums}>
                      {r.conceptIds
                        .map((c) => model.chapterOfConcept(c)?.numeral)
                        .filter(Boolean)
                        .join(" ")}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <p className={styles.hint}>
          <kbd>d</kbd> back to the story
        </p>
      </nav>
      <main className={styles.main}>
        <p className={styles.summary}>
          {files.length} files ·{" "}
          <span className={styles.add}>+{model.bundle.inventory.stats.additions}</span>{" "}
          <span className={styles.del}>−{model.bundle.inventory.stats.deletions}</span>
          <span className={styles.legend}>
            <span data-tier="meaningful" /> story <span data-tier="supporting" /> supporting{" "}
            <span data-tier="other" /> other
          </span>
        </p>
        {files
          .filter((f) => shown(f.id))
          .map((f) => (
            <DiffFile
              key={f.id}
              model={model}
              fileId={f.id}
              collapsedByDefault={roles.get(f.id)!.tier === "other" && target?.fileId !== f.id}
              {...(target?.fileId === f.id ? { highlightLines: target.lines } : {})}
              onConcept={toConcept}
            />
          ))}
      </main>
    </div>
  );
}
