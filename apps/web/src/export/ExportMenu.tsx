import {
  type Answer,
  type ChangeStory,
  changeRevs,
  exportedCode,
  exportFileName,
  type SourceRef,
} from "@himyc/schema";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { StoryModel } from "../data/model";
import { api, isOfflinePage, offlineExportedAt } from "../data/source";
import { THEMES } from "../design/themes";
import { fmtDate } from "../story/parts";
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
 * confirms. Inside an exported page the same place says what the page is.
 */
export function ExportMenu(props: { model: StoryModel; storyId: string | null }) {
  return isOfflinePage() ? <OfflineMark /> : <Menu {...props} />;
}

/** "Offline copy · Oct 4, 2026": the page is a read-only export, not the app. */
function OfflineMark() {
  const at = offlineExportedAt();
  return (
    <div className={styles.wrap}>
      <p
        className={styles.offline}
        title="Exported from How I Met Your Change. Read-only: questions can only be asked in the app. Anyone with this file can read the code in it."
      >
        Offline copy{at ? ` · exported ${fmtDate(at)}` : ""}
      </p>
    </div>
  );
}

function Menu({ model, storyId }: { model: StoryModel; storyId: string | null }) {
  const [open, setOpen] = useState(false);
  /** The menu opens towards the side with room (the button may sit at the right edge). */
  const [alignEnd, setAlignEnd] = useState(false);
  const [format, setFormat] = useState<Format | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const engine = !!storyId && api.connected;

  useEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    menuItems(el)[0]?.focus();
    const onDown = (e: MouseEvent) => {
      if (!el.contains(e.target as Node)) setOpen(false);
    };
    // focus left the button and the menu (Tab, a click elsewhere)
    const onFocusOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setOpen(false);
    };
    addEventListener("mousedown", onDown);
    el.addEventListener("focusout", onFocusOut);
    return () => {
      removeEventListener("mousedown", onDown);
      el.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  const toggle = () => {
    if (!open) {
      const r = button.current?.getBoundingClientRect();
      // 24rem menu plus the page's gutter
      setAlignEnd(!!r && r.left + 400 > document.documentElement.clientWidth);
    }
    setOpen((o) => !o);
  };

  /** The menu's keys stay in the menu: the story's own keys (←, →, [, ], d) must not act behind it. */
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const list = menuItems(root.current);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (k: number) => {
      e.preventDefault();
      list[(k + list.length) % list.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "ArrowDown") focus(i + 1);
    else if (e.key === "ArrowUp") focus(i - 1);
    else if (e.key === "Home") focus(0);
    else if (e.key === "End") focus(list.length - 1);
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div className={styles.wrap} ref={root}>
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            toggle();
          }
        }}
      >
        Export
      </button>
      {status ? (
        <span className={styles.status} role="status">
          {status}
        </span>
      ) : null}
      {open ? (
        <div
          className={styles.menu}
          data-align={alignEnd ? "end" : "start"}
          role="menu"
          id={menuId}
          aria-label="Export the story"
          tabIndex={-1}
          onKeyDown={onMenuKey}
        >
          {FORMATS.map((f) => {
            const off = f.id === "md" && !engine;
            return (
              <button
                key={f.id}
                type="button"
                role="menuitem"
                tabIndex={-1}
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

const menuItems = (root: HTMLElement | null) => [
  ...(root?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []),
];

function describeRepo(s: SourceRef): string {
  if ("owner" in s) return `${s.owner}/${s.repo} on GitHub`;
  const folder = s.repoPath.split(/[\\/]/).filter(Boolean).pop() ?? s.repoPath;
  return `${folder} (a local repository)`;
}

function describeChange(story: Pick<ChangeStory, "source" | "meta">): string {
  const s = story.source;
  if (s.kind === "github-pr") return `pull request #${s.number}`;
  const { base, head } = changeRevs(s, story.meta);
  if (!base) {
    const rev = s.kind === "local-commit" ? s.rev : head;
    // "commit 39fb74b (HEAD)": the commit the name pointed at when the story was told
    return `commit ${head}${rev !== head && !rev.startsWith(head) ? ` (${rev})` : ""}`;
  }
  return `${base}…${head}`;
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
  const name = exportFileName(story, format);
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
      // keys typed here are for the dialog, not for the story behind it (d would leave the page)
      onKeyDown={(e) => e.stopPropagation()}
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
          {describeChange(story)} · {story.meta.title}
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
