import { type Answer, exportedCode, exportFileName, type SourceRef } from "@himyc/schema";
import { useEffect, useId, useRef, useState } from "react";
import type { StoryModel } from "../data/model";
import { api, isOfflinePage } from "../data/source";
import { THEMES } from "../design/themes";
import { currentTheme, download, fmtSize, offlinePage, storyData } from "./build";
import styles from "./ExportMenu.module.css";

type Format = "html" | "md" | "json";

const FORMATS: { id: Format; label: string; detail: string }[] = [
  {
    id: "html",
    label: "Offline page",
    detail: "One file a teammate opens in any browser — no app, no network.",
  },
  {
    id: "md",
    label: "Markdown",
    detail: "The story as text with the code it explains, for a pull request description.",
  },
  {
    id: "json",
    label: "Story data",
    detail: "The story and its diff as data, as himyc --out writes them.",
  },
];

const TITLE: Record<Format, string> = {
  html: "Export an offline page",
  md: "Export as Markdown",
  json: "Export the story data",
};

/**
 * Export the story (Epic 16): an offline page, Markdown or JSON. Every export
 * first shows what it contains (D16.5); nothing is written until the reader
 * confirms. Not shown inside an exported page.
 */
export function ExportMenu(props: { model: StoryModel; storyId: string | null }) {
  return isOfflinePage() ? null : <Menu {...props} />;
}

function Menu({ model, storyId }: { model: StoryModel; storyId: string | null }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const engine = !!storyId && api.connected;

  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
        []),
    ];
    items()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const next = (i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length;
        list[next]?.focus();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("keydown", onKey);
    addEventListener("mousedown", onDown);
    return () => {
      removeEventListener("keydown", onKey);
      removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <div className={styles.wrap} ref={root}>
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        Export
      </button>
      {status ? (
        <span className={styles.status} role="status">
          {status}
        </span>
      ) : null}
      {open ? (
        <div className={styles.menu} role="menu" id={menuId} aria-label="Export the story">
          {FORMATS.map((f) => {
            const off = f.id === "md" && !engine;
            return (
              <button
                key={f.id}
                type="button"
                role="menuitem"
                className={styles.item}
                disabled={off}
                onClick={() => {
                  setOpen(false);
                  setStatus(null);
                  setFormat(f.id);
                }}
              >
                <span className={styles.itemLabel}>
                  {f.label} <span className={styles.ext}>.{f.id}</span>
                </span>
                <span className={styles.itemDetail}>
                  {off ? "Needs the local engine: open the story through himyc." : f.detail}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {format ? (
        <ExportDialog
          model={model}
          storyId={engine ? storyId : null}
          format={format}
          onDone={(message) => {
            setFormat(null);
            if (message) setStatus(message);
            button.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

function describeRepo(s: SourceRef): string {
  if ("owner" in s) return `${s.owner}/${s.repo} on GitHub`;
  const folder = s.repoPath.split(/[\\/]/).filter(Boolean).pop() ?? s.repoPath;
  return `${folder} (a local repository)`;
}

function describeChange(s: SourceRef): string {
  switch (s.kind) {
    case "github-pr":
      return `pull request #${s.number}`;
    case "github-commit":
      return `commit ${s.sha.slice(0, 7)}`;
    case "local-commit":
      return `commit ${/^[0-9a-f]{40}$/.test(s.rev) ? s.rev.slice(0, 7) : s.rev}`;
    default:
      return `${s.base}…${s.head}`;
  }
}

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/** The privacy summary (D16.5), then the export itself. */
function ExportDialog({
  model,
  storyId,
  format,
  onDone,
}: {
  model: StoryModel;
  /** Set when the local engine has this story (saved questions, Markdown). */
  storyId: string | null;
  format: Format;
  onDone: (status: string | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  /** What to report once the dialog has closed (null: cancelled). */
  const result = useRef<string | null>(null);
  const titleId = useId();
  const [answers, setAnswers] = useState<Answer[] | null>(storyId ? null : []);
  const [includeQA, setIncludeQA] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const story = model.story;
  const name = exportFileName(story.source, format);
  const code = exportedCode(model.bundle);
  const theme = currentTheme();
  const themeName = THEMES.find((t) => t.id === theme)?.name ?? theme;
  const qa = (answers ?? []).filter((a) => a.status === "done");

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(() => {
    if (!storyId || format === "json") {
      setAnswers([]);
      return;
    }
    let alive = true;
    api
      .answers(storyId)
      .then((a) => alive && setAnswers(a))
      .catch(() => alive && setAnswers([]));
    return () => {
      alive = false;
    };
  }, [storyId, format]);

  const run = async () => {
    setError(null);
    setBusy("Preparing");
    try {
      const chosen = includeQA ? qa : [];
      const blob =
        format === "html"
          ? await offlinePage(model, { answers: chosen, theme, onProgress: setBusy })
          : format === "md"
            ? await api.exportFile(storyId!, "md", { qa: includeQA })
            : storyData(model);
      download(name, blob);
      result.current = `Saved ${name} · ${fmtSize(blob.size)}`;
      setBusy(null);
      ref.current?.close();
    } catch (e) {
      setError((e as Error).message || "The export failed.");
      setBusy(null);
    }
  };

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={titleId}
      onClose={() => onDone(result.current)}
      onCancel={(e) => busy && e.preventDefault()}
    >
      <p className={styles.kicker}>Before anything is written</p>
      <h2 id={titleId} className={styles.title}>
        {TITLE[format]}
      </h2>
      <dl className={styles.summary}>
        <dt>Repository</dt>
        <dd>{describeRepo(story.source)}</dd>
        <dt>Change</dt>
        <dd>
          {describeChange(story.source)} · {story.meta.title}
        </dd>
        <dt>Code included</dt>
        <dd>
          {format === "md"
            ? `The code each step explains, from up to ${plural(code.files, "changed file")}`
            : `${plural(code.files, "changed file")}${code.contextFiles ? ` and ${plural(code.contextFiles, "unchanged file")} read for context` : ""} · ${plural(code.lines, "line")} of code (the changes with a few lines around them)`}
        </dd>
        {format !== "json" ? (
          <>
            <dt>Questions</dt>
            <dd>
              {answers === null ? (
                "Checking for saved questions…"
              ) : qa.length ? (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={includeQA}
                    onChange={(e) => setIncludeQA(e.target.checked)}
                  />{" "}
                  Include {plural(qa.length, "saved question")} and{" "}
                  {qa.length === 1 ? "its" : "their"} answer{qa.length === 1 ? "" : "s"}
                </label>
              ) : (
                "No saved questions"
              )}
            </dd>
          </>
        ) : null}
        {format === "html" ? (
          <>
            <dt>Opens as</dt>
            <dd>The {themeName} theme, read-only: no questions can be asked in it</dd>
          </>
        ) : null}
        <dt>File</dt>
        <dd>
          <code>{name}</code>
        </dd>
      </dl>
      <p className={styles.warning}>Anyone with this file can read this code.</p>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      <p className={styles.actions}>
        <button
          type="button"
          className={styles.primary}
          disabled={!!busy || answers === null}
          onClick={() => void run()}
        >
          {busy ? `${busy}…` : "Export"}
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={!!busy}
          onClick={() => ref.current?.close()}
        >
          Cancel
        </button>
      </p>
    </dialog>
  );
}
