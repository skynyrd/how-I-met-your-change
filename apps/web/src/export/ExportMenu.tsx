import {
  type Answer,
  type ChangeStory,
  DEFAULT_EXPORT_NAME,
  describeExportChange,
  describeExportRepo,
  exportAlsoText,
  exportCodeText,
  exportFileName,
  markdownFitText,
  storyModelsText,
} from "@himyc/schema";
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Menu as MantineMenu,
  Modal,
  Paper,
  Table,
  Text,
  ThemeIcon,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconBraces,
  IconCheck,
  IconDownload,
  IconEye,
  IconFileTypeHtml,
  IconInfoCircle,
  IconMarkdown,
  IconWorldOff,
} from "@tabler/icons-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { StoryModel } from "../data/model";
import { api, isOfflinePage, offlineExportedAt } from "../data/source";
import { THEMES } from "../design/themes";
import { fmtDate } from "../story/parts";
import { currentTheme, download, fmtSize, offlinePage, storyData } from "./build";
import styles from "./ExportMenu.module.css";

type Format = "html" | "md" | "json";

const FORMATS: { id: Format; label: string; detail: string; icon: typeof IconDownload }[] = [
  {
    id: "html",
    label: "Offline page",
    detail: "One file a teammate opens in any browser — no app, no network.",
    icon: IconFileTypeHtml,
  },
  {
    id: "md",
    label: "Markdown",
    detail: "The story as text with the code it explains, for a pull request description.",
    icon: IconMarkdown,
  },
  {
    id: "json",
    label: "Story data",
    detail: "The story and its diff as data, for tools or to open again with himyc.",
    icon: IconBraces,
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
      <Button
        ref={button}
        variant="default"
        size="compact-sm"
        className={`${styles.trigger} ${styles.offline}`}
        leftSection={<IconWorldOff size={16} stroke={1.8} aria-hidden />}
        aria-expanded={open}
        aria-controls={open ? noteId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
      >
        Offline copy
        {at ? <span className={styles.offlineDate}> · exported {fmtDate(at)}</span> : null}
      </Button>
      {open ? (
        <Paper
          ref={note}
          id={noteId}
          className={styles.about}
          withBorder
          shadow="md"
          p="md"
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          onKeyDown={onKey}
        >
          <p id={titleId} className={styles.aboutTitle}>
            <IconInfoCircle size={16} stroke={1.8} aria-hidden /> About this file
          </p>
          <p>
            An offline copy of the story{at ? `, exported ${fmtDate(at)}` : ""} from How I Met Your
            Change.
          </p>
          <p>{models ? `Written by ${models}.` : "Written by hand."}</p>
          <p>Read-only: questions can only be asked in the app.</p>
          <p className={styles.aboutWarning}>
            <IconEye size={16} stroke={1.8} aria-hidden /> Anyone with this file can read the code
            in it.
          </p>
        </Paper>
      ) : null}
    </div>
  );
}

function Menu({ model, storyId }: { model: StoryModel; storyId: string | null }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const engine = !!storyId && api.connected;

  // "Downloading …" says the file is on its way, then goes
  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), STATUS_MS);
    return () => clearTimeout(t);
  }, [status]);

  /** The menu's keys stay in the menu: the story's own keys (←, →, [, ], d) must not act behind it. */
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    // Tab leaves the menu (it closes; focus goes back to the button)
    if (e.key === "Tab") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.preventDefault();
  };

  return (
    <div className={styles.wrap}>
      <MantineMenu
        opened={open}
        onChange={setOpen}
        position="bottom-end"
        offset={6}
        width={340}
        shadow="md"
      >
        <MantineMenu.Target>
          <Button
            ref={button}
            variant="default"
            size="compact-sm"
            className={styles.trigger}
            leftSection={<IconDownload size={16} stroke={1.8} aria-hidden />}
          >
            Export
          </Button>
        </MantineMenu.Target>
        <MantineMenu.Dropdown aria-labelledby={labelId} onKeyDown={onMenuKey}>
          <MantineMenu.Label id={labelId}>Export the story</MantineMenu.Label>
          {FORMATS.map((f) => {
            const off = f.id === "md" && !engine;
            const Icon = f.icon;
            return (
              <MantineMenu.Item
                key={f.id}
                disabled={off}
                className={styles.item}
                leftSection={
                  <ThemeIcon variant="light" color={off ? "gray" : "indigo"} size={32} radius="md">
                    <Icon size={18} stroke={1.8} aria-hidden />
                  </ThemeIcon>
                }
                onClick={() => {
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
              </MantineMenu.Item>
            );
          })}
        </MantineMenu.Dropdown>
      </MantineMenu>
      {/* under the button, taking no room in the row: the button never moves */}
      <span className={styles.status} role="status">
        {status ? (
          <>
            <IconCheck size={14} stroke={2} aria-hidden className={styles.statusIcon} />
            {status}
          </>
        ) : null}
      </span>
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

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/** The Markdown as the engine writes it, measured against GitHub's limit. */
interface Measured {
  qa: boolean;
  blob: Blob;
  length: number;
}

/** One fact of the privacy summary: a row of its table. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Table.Tr>
      <Table.Th scope="row" className={styles.factLabel}>
        {label}
      </Table.Th>
      <Table.Td>{children}</Table.Td>
    </Table.Tr>
  );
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
  // opened after mounting, so the dialog comes in with its transition
  const [opened, setOpened] = useState(false);
  /** What to report once the dialog has closed (null: cancelled). */
  const result = useRef<string | null>(null);
  const [answers, setAnswers] = useState<Answer[] | null>(storyId ? null : []);
  const [includeQA, setIncludeQA] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [measureFailed, setMeasureFailed] = useState(false);
  const story = model.story;
  // the file's name follows Settings: null while the engine is asked (a built-in example has none)
  const [template, setTemplate] = useState<string | null>(storyId ? null : DEFAULT_EXPORT_NAME);
  const name = exportFileName(story, format, template ?? DEFAULT_EXPORT_NAME);
  const theme = currentTheme();
  const themeName = THEMES.find((t) => t.id === theme)?.name ?? theme;
  const auto = !document.documentElement.hasAttribute("data-theme");
  const qa = (answers ?? []).filter((a) => a.status === "done");
  const also = format === "json" ? exportAlsoText(story) : "";

  useEffect(() => setOpened(true), []);

  useEffect(() => {
    if (!storyId) return;
    let alive = true;
    api.settings().then(
      (settings) => alive && setTemplate(settings.exportName),
      () => alive && setTemplate(DEFAULT_EXPORT_NAME),
    );
    return () => {
      alive = false;
    };
  }, [storyId]);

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

  /** Escape, a click outside, Cancel: not while the file is being made. */
  const close = () => {
    if (!busy) setOpened(false);
  };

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
      setOpened(false);
    } catch (e) {
      setError((e as Error).message || "The export failed.");
      setBusy(null);
    }
  };

  return (
    <Modal.Root
      opened={opened}
      onClose={close}
      size={560}
      centered
      returnFocus={false}
      onExitTransitionEnd={() => onDone(result.current)}
    >
      <Modal.Overlay />
      <Modal.Content className={styles.dialog}>
        <Modal.Header className={styles.dialogHead}>
          {/* the dialog starts at its title (it opens at its top at any zoom) */}
          <Modal.Title data-autofocus tabIndex={-1} className={styles.title}>
            {TITLE[format]}
          </Modal.Title>
          <Modal.CloseButton aria-label="Close" disabled={!!busy} />
        </Modal.Header>
        <Modal.Body>
          <Text size="sm" c="dimmed" mb="md">
            What the file will hold. Nothing is written until you export.
          </Text>
          <Table
            variant="vertical"
            layout="fixed"
            withTableBorder
            verticalSpacing={8}
            className={styles.facts}
          >
            <Table.Tbody>
              <Fact label="Repository">{describeExportRepo(story.source)}</Fact>
              <Fact label="Change">
                {describeExportChange(story)} · {story.meta.title}
              </Fact>
              <Fact label="Code included">{exportCodeText(model.bundle, format)}</Fact>
              {format === "md" ? (
                <Fact label="Length">
                  {measured
                    ? markdownFitText(measured.length)
                    : measureFailed
                      ? "Not measured: the engine didn't answer"
                      : "Measuring…"}
                </Fact>
              ) : null}
              <Fact label={format === "json" ? "Saved questions" : "Questions"}>
                {format === "json" ? (
                  "Not included"
                ) : answers === null ? (
                  "Checking for saved questions…"
                ) : qa.length ? (
                  <Checkbox
                    size="sm"
                    checked={includeQA}
                    onChange={(e) => setIncludeQA(e.currentTarget.checked)}
                    label={`Include ${plural(qa.length, "saved question")} and ${
                      qa.length === 1 ? "its" : "their"
                    } answer${qa.length === 1 ? "" : "s"}`}
                  />
                ) : (
                  "No saved questions"
                )}
              </Fact>
              {also ? <Fact label="Also">{also}</Fact> : null}
              {format === "html" ? (
                <Fact label="Opens as">
                  {themeName}, the theme on your screen now{auto ? " (System)" : ""}. Read-only: no
                  questions can be asked in it
                </Fact>
              ) : null}
              <Fact label="File">
                {template === null ? (
                  "Looking up the name…"
                ) : (
                  <code className={styles.fileName}>{name}</code>
                )}
              </Fact>
            </Table.Tbody>
          </Table>
          <div className={styles.warning} role="note">
            <IconAlertTriangle size={18} stroke={1.8} aria-hidden className={styles.warningIcon} />
            <span>Anyone with this file can read this code.</span>
          </div>
          {error ? (
            <Alert color="red" variant="light" mt="md" title="The export failed">
              {error}
            </Alert>
          ) : null}
          <Group justify="flex-end" gap="sm" mt="lg">
            {busy ? (
              <Text size="sm" c="dimmed" mr="auto" aria-live="polite">
                {busy}…
              </Text>
            ) : null}
            <Button variant="default" disabled={!!busy} onClick={close}>
              Cancel
            </Button>
            {/* indigo 7 in both schemes: white text keeps 4.5:1 (the dark theme's primary is lighter) */}
            <Button
              color="indigo.7"
              loading={!!busy}
              disabled={answers === null || template === null}
              leftSection={<IconDownload size={16} stroke={1.8} aria-hidden />}
              onClick={() => void run()}
            >
              Export
            </Button>
          </Group>
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
