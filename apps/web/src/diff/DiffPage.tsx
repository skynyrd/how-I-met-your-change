import { Button, Kbd, SegmentedControl, Switch, UnstyledButton } from "@mantine/core";
import { IconArrowLeft, IconChevronRight } from "@tabler/icons-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { ColumnProbe, Counts, DiffFile, StepBadge, WRAP_HINT_COLS } from "./DiffFile";
import styles from "./DiffPage.module.css";
import { land } from "./land";
import { useNarrow, useWrapLines } from "./wrap";

type Filter = "all" | "story" | "other";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "story", label: "Story" },
  { value: "other", label: "Other" },
];

/** What the address points at: a story reference's lines, or a whole file. */
type Target =
  | { kind: "ref"; fileId: string; lines: Set<string>; first: string | undefined }
  | { kind: "file"; fileId: string };

/**
 * Diff mode (Epic 11): the familiar view, connected to the story. A file
 * list on the left (the story's files first), every file as a card.
 * `footer` closes the files column (the offline page's note).
 */
export function DiffPage({
  model,
  basePath,
  footer,
}: {
  model: StoryModel;
  basePath: string;
  footer?: ReactNode;
}) {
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
  const stats = model.bundle.inventory.stats;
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
      if (
        t?.closest?.(
          "input, textarea, select, [contenteditable='true'], [role=menu], [role=dialog], dialog",
        )
      )
        return;
      if (e.key === "d") back();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [back]);

  const groups: { title: string; tier: string; ids: string[] }[] = [
    { title: "The story", tier: "meaningful" },
    { title: "Supporting", tier: "supporting" },
    { title: "Other changes", tier: "other" },
  ]
    .map((g) => ({
      ...g,
      ids: files.filter((f) => roles.get(f.id)!.tier === g.tier).map((f) => f.id),
    }))
    .filter((g) => g.ids.length);
  const byId = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);
  const toConcept = useCallback(
    (c: string) => navigate(`${basePath}#${model.chapterOfConcept(c)?.id ?? ""}`),
    [navigate, basePath, model],
  );
  // a file in the list becomes the address's target (it opens and lands)
  const toFile = (id: string) =>
    navigate({ hash: `#file-${id}` }, { replace: true, state: location.state });
  const visible = files.filter((f) => shown(f.id));

  return (
    <div className={styles.page}>
      <h1 className="visually-hidden">Diff of {model.story.meta.title}</h1>
      <nav className={styles.side} aria-label="Changed files" data-open={listOpen || undefined}>
        <div className={styles.sideTop}>
          <Button
            component="a"
            href={basePath}
            variant="subtle"
            color="gray"
            size="compact-sm"
            className={styles.back}
            leftSection={<IconArrowLeft size={16} stroke={1.8} aria-hidden />}
            onClick={(e) => {
              e.preventDefault();
              back();
            }}
          >
            Back to the story
          </Button>
          <div className={styles.sideHead}>
            <span className={styles.sideTitle}>Changed files</span>
            <span className={styles.sideCount}>{files.length}</span>
            <Counts add={stats.additions} del={stats.deletions} className={styles.sideStats} />
          </div>
          <UnstyledButton
            className={styles.listToggle}
            aria-expanded={listOpen}
            aria-controls="diff-file-list"
            onClick={() => setListOpen((o) => !o)}
          >
            <IconChevronRight size={16} stroke={1.8} className={styles.toggleChev} aria-hidden />
            <span className={styles.sideTitle}>{files.length} changed files</span>
            <Counts add={stats.additions} del={stats.deletions} className={styles.sideStats} />
          </UnstyledButton>
          <fieldset className={styles.filters} aria-label="Filter files">
            <SegmentedControl
              fullWidth
              size="xs"
              value={filter}
              onChange={(v) => setFilter(v as Filter)}
              data={FILTERS}
            />
          </fieldset>
        </div>
        <div id="diff-file-list" className={styles.list}>
          {groups.map((g) => {
            const ids = g.ids.filter(shown);
            if (!ids.length) return null;
            return (
              <div key={g.title} className={styles.group} data-tier={g.tier}>
                <p className={styles.groupTitle}>
                  {g.title} <span className={styles.groupCount}>{ids.length}</span>
                </p>
                <ul>
                  {ids.map((id) => {
                    const f = byId.get(id)!;
                    const r = roles.get(id)!;
                    const slash = f.path.lastIndexOf("/");
                    return (
                      <li key={id}>
                        <a
                          className={styles.row}
                          href={`#file-${id}`}
                          data-current={target?.fileId === id || undefined}
                          aria-current={
                            target?.kind === "file" && target.fileId === id ? "location" : undefined
                          }
                          onClick={(e) => {
                            e.preventDefault();
                            setListOpen(false);
                            toFile(id);
                          }}
                        >
                          <span className={styles.fname}>{f.path.slice(slash + 1)}</span>
                          {slash > 0 ? (
                            <span className={styles.fdir}>{f.path.slice(0, slash)}</span>
                          ) : null}
                          <span className={styles.rowSide}>
                            <StepBadge model={model} conceptIds={r.conceptIds} />
                            <Counts add={f.additions} del={f.deletions} hideZero />
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
        <p className={styles.hint}>
          <Kbd size="xs">d</Kbd> back to the story
        </p>
      </nav>
      <main className={styles.main}>
        <ColumnProbe onColumns={onColumns} />
        <div className={styles.toolbar}>
          <p className={styles.summary}>
            <span className={styles.summaryTitle}>
              {visible.length === files.length
                ? `${files.length} files changed`
                : `${visible.length} of ${files.length} files`}
            </span>
            <Counts add={stats.additions} del={stats.deletions} />
          </p>
          <p className={styles.legend}>
            <span data-tier="meaningful" aria-hidden /> Story
            <span data-tier="supporting" aria-hidden /> Supporting
            <span data-tier="other" aria-hidden /> Other
          </p>
          <Switch
            size="sm"
            label="Wrap lines"
            checked={wrap}
            onChange={(e) => setWrap(e.currentTarget.checked)}
            title={wrap ? "Long lines wrap under their indent" : "Long lines scroll sideways"}
            className={styles.wrap}
          />
        </div>
        <div className={styles.files}>
          {visible.map((f) => (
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
        </div>
        {footer}
      </main>
    </div>
  );
}
