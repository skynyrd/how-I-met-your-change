import {
  type Answer,
  type ChangeStory,
  describeExportChange,
  describeExportRepo,
  exportAlsoText,
  exportCodeText,
  exportFileName,
  markdownFitText,
  storyModelsText,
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
    detail: "The story and its diff as data, for tools or to open again with himyc.",
  },
];

const TITLE: Record<Format, string> = {
  html: "Export an offline page",
  md: "Export as Markdown",
  json: "Export the story data",
};

/** How long "Downloading …" stays under the button. */
const STATUS_MS = 6000;

/**
 * Export the story (Epic 16): an offline page, Markdown or JSON. Every export
 * first shows what it contains (D16.5); nothing is written until the reader
 * confirms. Inside an exported page the same place says what the page is.
 */
export function ExportMenu(props: { model: StoryModel; storyId: string | null }) {
  return isOfflinePage() ? <OfflineMark story={props.model.story} /> : <Menu {...props} />;
}

/**
 * "Offline copy · exported Oct 4, 2026": the page is a read-only export, not
 * the app. It opens a small note on what the file is and who wrote it.
 */
function OfflineMark({ story }: { story: ChangeStory }) {
  const at = offlineExportedAt();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const noteId = useId();
  const titleId = useId();
  const models = storyModelsText(story.provenance.stages);

  useEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    note.current?.focus();
    // a click or tap anywhere else closes it
    const onDown = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) setOpen(false);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !el.contains(e.relatedTarget as Node)) setOpen(false);
    };
    addEventListener("pointerdown", onDown);
    el.addEventListener("focusout", onFocusOut);
    return () => {
      removeEventListener("pointerdown", onDown);
      el.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (!open) return;
    // the note's keys stay here: Escape closes it, not the story's open note
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  };

  return (
    <div className={styles.wrap} ref={root}>
      <button
        ref={button}
        type="button"
        className={styles.offline}
        aria-expanded={open}
        aria-controls={open ? noteId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
      >
        Offline copy
        {at ? <span className={styles.offlineDate}> · exported {fmtDate(at)}</span> : null}
      </button>
      {open ? (
        <div
          ref={note}
          id={noteId}
          className={styles.about}
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          onKeyDown={onKey}
        >
          <p id={titleId} className={styles.aboutTitle}>
            About this file
          </p>
          <p>
            An offline copy of the story{at ? `, exported ${fmtDate(at)}` : ""} from How I Met Your
            Change.
          </p>
          <p>{models ? `Written by ${models}.` : "Written by hand."}</p>
          <p>Read-only: questions can only be asked in the app.</p>
          <p className={styles.aboutWarning}>Anyone with this file can read the code in it.</p>
        </div>
      ) : null}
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

  // "Downloading …" says the file is on its way, then goes
  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), STATUS_MS);
    return () => clearTimeout(t);
  }, [status]);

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
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.preventDefault();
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
            e.stopPropagation();
            toggle();
          }
        }}
      >
        Export
      </button>
      {/* under the button, taking no room in the row: the button never moves */}
      <span className={styles.status} role="status">
        {status ?? ""}
      </span>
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
                  {!off
                    ? f.detail
                    : storyId
                      ? "Needs the local engine: open the story through himyc."
                      : "Only for stories himyc told; this is a built-in example."}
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

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/** The Markdown as the engine writes it, measured against GitHub's limit. */
interface Measured {
  qa: boolean;
  blob: Blob;
  length: number;
}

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
  const title = useRef<HTMLHeadingElement>(null);
  /** What to report once the dialog has closed (null: cancelled). */
  const result = useRef<string | null>(null);
  const titleId = useId();
  const [answers, setAnswers] = useState<Answer[] | null>(storyId ? null : []);
  const [includeQA, setIncludeQA] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [measureFailed, setMeasureFailed] = useState(false);
  const story = model.story;
  const name = exportFileName(story, format);
  const theme = currentTheme();
  const themeName = THEMES.find((t) => t.id === theme)?.name ?? theme;
  const auto = !document.documentElement.hasAttribute("data-theme");
  const qa = (answers ?? []).filter((a) => a.status === "done");
  const also = format === "json" ? exportAlsoText(story) : "";

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // start at the top: the title, not the first control (which may sit below the fold)
    title.current?.focus();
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

  // Markdown: fetch it now, to say how long it is and whether a PR description takes it
  useEffect(() => {
    if (format !== "md" || !storyId || answers === null) return;
    const qa = includeQA && answers.some((a) => a.status === "done");
    let alive = true;
    setMeasured(null);
    setMeasureFailed(false);
    api
      .exportFile(storyId, "md", { qa })
      .then(async (blob) => {
        const length = (await blob.text()).length;
        if (alive) setMeasured({ qa, blob, length });
      })
      .catch(() => alive && setMeasureFailed(true));
    return () => {
      alive = false;
    };
  }, [format, storyId, answers, includeQA]);

  const run = async () => {
    setError(null);
    setBusy("Preparing");
    try {
      const chosen = includeQA ? qa : [];
      const blob =
        format === "html"
          ? await offlinePage(model, { answers: chosen, theme, onProgress: setBusy })
          : format === "md"
            ? measured && measured.qa === chosen.length > 0
              ? measured.blob
              : await api.exportFile(storyId!, "md", { qa: chosen.length > 0 })
            : storyData(model);
      download(name, blob);
      result.current = `Downloading ${name} (${fmtSize(blob.size)})`;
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
      <h2 id={titleId} ref={title} className={styles.title} tabIndex={-1}>
        {TITLE[format]}
      </h2>
      <dl className={styles.summary}>
        <dt>Repository</dt>
        <dd>{describeExportRepo(story.source)}</dd>
        <dt>Change</dt>
        <dd>
          {describeExportChange(story)} · {story.meta.title}
        </dd>
        <dt>Code included</dt>
        <dd>{exportCodeText(model.bundle, format)}</dd>
        {format === "md" ? (
          <>
            <dt>Length</dt>
            <dd>
              {measured
                ? markdownFitText(measured.length)
                : measureFailed
                  ? "Not measured: the engine didn't answer"
                  : "Measuring…"}
            </dd>
          </>
        ) : null}
        <dt>{format === "json" ? "Saved questions" : "Questions"}</dt>
        <dd>
          {format === "json" ? (
            "Not included"
          ) : answers === null ? (
            "Checking for saved questions…"
          ) : qa.length ? (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={includeQA}
                onChange={(e) => setIncludeQA(e.target.checked)}
              />{" "}
              Include {plural(qa.length, "saved question")} and {qa.length === 1 ? "its" : "their"}{" "}
              answer{qa.length === 1 ? "" : "s"}
            </label>
          ) : (
            "No saved questions"
          )}
        </dd>
        {also ? (
          <>
            <dt>Also</dt>
            <dd>{also}</dd>
          </>
        ) : null}
        {format === "html" ? (
          <>
            <dt>Opens as</dt>
            <dd>
              {themeName}, the theme on your screen now{auto ? " (System)" : ""}. Read-only: no
              questions can be asked in it
            </dd>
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
