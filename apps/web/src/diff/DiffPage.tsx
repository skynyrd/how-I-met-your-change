import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { ColumnProbe, DiffFile, WRAP_HINT_COLS } from "./DiffFile";
import styles from "./DiffPage.module.css";
import { land } from "./land";
import { useNarrow, useWrapLines } from "./wrap";

type Filter = "all" | "story" | "other";

/** What the address points at: a story reference's lines, or a whole file. */
type Target =
  | { kind: "ref"; fileId: string; lines: Set<string>; first: string | undefined }
  | { kind: "file"; fileId: string };

/** Diff mode (Epic 11): the familiar view, connected to the story. */
export function DiffPage({ model, basePath }: { model: StoryModel; basePath: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { hash } = location;
  const fromStory = (location.state as { from?: string } | null)?.from === "story";
  const [filter, setFilter] = useState<Filter>("all");
  const [wrap, setWrap] = useWrapLines();
  const narrow = useNarrow();
  // wrapped lines longer than the code column offer break points: at most
  // 60 columns, fewer in a narrow column (rounded down to a multiple of 4,
  // so resizing re-renders the files only now and then)
  const [fits, setFits] = useState<number | null>(null);
  const onColumns = useCallback((cols: number) => setFits(Math.max(16, cols - (cols % 4))), []);
  const breakAfter = Math.min(WRAP_HINT_COLS, fits ?? (narrow ? 32 : WRAP_HINT_COLS));
  // on a phone the list of files folds away above the diff
  const [listOpen, setListOpen] = useState(false);
  const files = model.bundle.inventory.files;
  const roles = useMemo(
    () => new Map(files.map((f) => [f.id, model.fileRole(f.id)])),
    [files, model],
  );

  // #ref=R7 → the reference's lines, highlighted; #file-F3 → that file, open
  const target = useMemo((): Target | null => {
    const file = /^#file-(F\d+)$/.exec(hash);
    if (file && files.some((f) => f.id === file[1])) return { kind: "file", fileId: file[1]! };
    const m = /ref=(R\d+)/.exec(hash);
    if (!m) return null;
    const r = model.resolve(m[1]!);
    if (!r || r.isContext) return null;
    return {
      kind: "ref",
      fileId: r.ref.fileId,
      lines: new Set(r.lines.map((l) => l.id)),
      first: r.lines[0]?.id,
    };
  }, [hash, model, files]);

  const shown = useCallback(
    (id: string) =>
      filter === "all" ||
      (filter === "story" ? roles.get(id)!.tier !== "other" : roles.get(id)!.tier === "other"),
    [filter, roles],
  );
  // a link to a file the filter hides shows every file again
  useEffect(() => {
    if (target && !shown(target.fileId)) setFilter("all");
  }, [target, shown]);

  // land on the target once it is laid out, and stay there while the files
  // around it render
  // biome-ignore lint/correctness/useExhaustiveDependencies: a second click on the same file lands again (a new history entry)
  useEffect(() => {
    if (!target) return;
    if (target.kind === "file")
      return land(() => document.getElementById(`file-${target.fileId}`), "start");
    if (!target.first) return;
    const first = target.first;
    return land(() => document.getElementById(`L-${first}`), "center");
  }, [target, location.key]);

  // back where the reader came from: the story keeps its own place
  const back = useCallback(() => {
    if (fromStory) navigate(-1);
    else navigate(basePath);
  }, [fromStory, navigate, basePath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (e.key === "d") back();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [back]);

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
  const byId = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);
  const toConcept = useCallback(
    (c: string) => navigate(`${basePath}#${model.chapterOfConcept(c)?.id ?? ""}`),
    [navigate, basePath, model],
  );
  // a file in the tree becomes the address's target (it opens and lands)
  const toFile = (id: string) =>
    navigate({ hash: `#file-${id}` }, { replace: true, state: location.state });

  return (
    <div className={styles.page}>
      <h1 className="visually-hidden">Diff of {model.story.meta.title}</h1>
      <nav className={styles.tree} aria-label="Changed files" data-open={listOpen || undefined}>
        <a
          className={styles.back}
          href={basePath}
          onClick={(e) => {
            e.preventDefault();
            back();
          }}
        >
          ← Back to the story
        </a>
        <button
          type="button"
          className={styles.listToggle}
          aria-expanded={listOpen}
          aria-controls="diff-file-list"
          onClick={() => setListOpen((o) => !o)}
        >
          <span aria-hidden>{listOpen ? "▾" : "▸"}</span> {files.length} changed files
        </button>
        <fieldset className={styles.filters} aria-label="Filter files">
          {(["all", "story", "other"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "story" ? "Story" : "Other"}
            </button>
          ))}
        </fieldset>
        <div id="diff-file-list" className={styles.list}>
          {groups.map((g) => (
            <div key={g.title} className={styles.group} data-tier={g.tier}>
              <p className={styles.groupTitle}>{g.title}</p>
              <ul>
                {g.ids.map((id) => {
                  const f = byId.get(id)!;
                  const r = roles.get(id)!;
                  return (
                    <li
                      key={id}
                      data-dim={!shown(id) || undefined}
                      data-current={target?.fileId === id || undefined}
                    >
                      <a
                        href={`#file-${id}`}
                        aria-current={
                          target?.kind === "file" && target.fileId === id ? "location" : undefined
                        }
                        onClick={(e) => {
                          e.preventDefault();
                          setListOpen(false);
                          toFile(id);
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
        </div>
        <p className={styles.hint}>
          <kbd>d</kbd> back to the story
        </p>
      </nav>
      <main className={styles.main}>
        <ColumnProbe onColumns={onColumns} />
        <div className={styles.summary}>
          <p className={styles.counts}>
            {files.length} files ·{" "}
            <span className={styles.add}>+{model.bundle.inventory.stats.additions}</span>{" "}
            <span className={styles.del}>−{model.bundle.inventory.stats.deletions}</span>
          </p>
          <span className={styles.legend}>
            <span data-tier="meaningful" /> story <span data-tier="supporting" /> supporting{" "}
            <span data-tier="other" /> other
          </span>
          <button
            type="button"
            className={styles.wrap}
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
            title={wrap ? "Long lines wrap under their indent" : "Long lines scroll sideways"}
          >
            Wrap lines
          </button>
        </div>
        {files
          .filter((f) => shown(f.id))
          .map((f) => (
            <DiffFile
              key={f.id}
              model={model}
              fileId={f.id}
              collapsedByDefault={roles.get(f.id)!.tier === "other" && target?.fileId !== f.id}
              {...(target?.kind === "ref" && target.fileId === f.id
                ? { highlightLines: target.lines }
                : {})}
              targeted={target?.fileId === f.id}
              wrap={wrap}
              breakAfter={breakAfter}
              onConcept={toConcept}
            />
          ))}
      </main>
    </div>
  );
}
