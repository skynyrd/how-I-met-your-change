import { IconChevronDown, IconFiles } from "@tabler/icons-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { FileEntry } from "./groups";
import styles from "./Reader.module.css";
import { ranges } from "./text";

/**
 * "Files (14)": the step's files at a glance, each with its +/− counts and
 * note numbers; choosing one goes to its first note. A small non-modal panel
 * under the pane head: Escape or a click elsewhere closes it, and its keys
 * stay inside it (the story's ← → [ ] d don't act behind it).
 */
export function FilesMenu({
  files,
  onChoose,
}: {
  files: FileEntry[];
  onChoose: (file: FileEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    addEventListener("pointerdown", away);
    return () => removeEventListener("pointerdown", away);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
      return;
    }
    const items = [...(panel.current?.querySelectorAll<HTMLButtonElement>("li button") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const to =
      e.key === "ArrowDown"
        ? i + 1
        : e.key === "ArrowUp"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    items[(to + items.length) % items.length]?.focus();
  };

  return (
    <div className={styles.files}>
      <button
        ref={button}
        type="button"
        className={styles.filesButton}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <IconFiles size={14} stroke={1.8} aria-hidden />
        Files ({files.length})
        <IconChevronDown size={12} stroke={2} aria-hidden />
      </button>
      {open ? (
        <div
          id={id}
          ref={panel}
          role="dialog"
          aria-label="Files in this step"
          className={styles.filesPanel}
          onKeyDown={onKeyDown}
        >
          <ol>
            {files.map((f) => {
              const cut = f.path.lastIndexOf("/") + 1;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    title={f.path}
                    onClick={() => {
                      setOpen(false);
                      onChoose(f);
                    }}
                  >
                    <span className={styles.fileName}>{f.path.slice(cut)}</span>
                    <span
                      className={styles.fileDir}
                    >{`\u200e${f.path.slice(0, cut) || "./"}\u200e`}</span>
                    <span className={styles.fileStats}>
                      {f.context ? (
                        "unchanged"
                      ) : (
                        <>
                          <span className={styles.plus}>+{f.additions}</span>{" "}
                          <span className={styles.minus}>−{f.deletions}</span>
                        </>
                      )}
                    </span>
                    <span className={styles.fileNotes}>
                      {f.notes.length
                        ? `note${f.notes.length === 1 ? "" : "s"} ${ranges(f.notes)}`
                        : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
