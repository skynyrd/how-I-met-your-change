import type { ExportPage, ExportPageList, WatchedFolder } from "@himyc/schema";
import { Alert, Anchor, Badge, Button, Card, Group, Text } from "@mantine/core";
import { IconAlertTriangle, IconExternalLink, IconFolder } from "@tabler/icons-react";
import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { type ApiDataSource, ApiRequestError, errorText } from "../data/source";
import { fmtSize } from "../export/build";
import { StatusBadge } from "../ui/StatusBadge";
import own from "./ExportedPages.module.css";
import styles from "./Library.module.css";
import { countParts, dateText, plainTitle } from "./libraryModel";
import { Parts } from "./StoryCard";

/** How long "Opened in your browser." stays on a card. */
const SAID_MS = 6000;

/** "Downloads", "Downloads and shared", "4 folders". */
function folderNames(folders: WatchedFolder[]): string {
  const names = folders.map((f) => f.name);
  if (names.length > 3) return `${names.length} folders`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
}

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * Offline pages in the folders the user watches (Epic 16 D16.7): the pages
 * they exported and the pages people sent them. A page opens in the default
 * browser as the file itself, with its own reader: nothing is imported.
 */
export function ExportedPages({
  api,
  libraryIds,
}: {
  api: ApiDataSource;
  /** Stories in the library: a page of one of them says so. */
  libraryIds: ReadonlySet<string>;
}) {
  const [list, setList] = useState<ExportPageList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [watching, setWatching] = useState(false);
  const [asked, setAsked] = useState(0);
  const reload = () => setAsked((n) => n + 1);

  // a page saved or removed while the reader looked elsewhere shows when it comes back
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` lists the pages again after a change
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      api.pages().then(
        (l) => {
          if (!alive) return;
          setList(l);
          setError(null);
        },
        (e: unknown) => {
          if (alive) setError(errorText(e));
        },
      );
    };
    const onVisible = () => {
      if (!document.hidden) load();
    };
    load();
    addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [api, asked]);

  const now = useMemo(() => new Date(), []);
  // below the library: nothing while it loads, so nothing above it moves
  if (!list && !error) return null;

  const folders = list?.folders ?? [];
  const pages = list?.pages ?? [];
  const gone = folders.filter((f) => !f.readable);
  const suggested = list?.suggested;

  const watch = async (folder: string) => {
    setWatching(true);
    try {
      await api.saveSettings({ exportFolders: [folder] });
      reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWatching(false);
    }
  };

  return (
    <section className={styles.section} aria-labelledby="pages">
      <div className={styles.head}>
        <h2 id="pages" className={styles.title}>
          Exported pages{" "}
          {pages.length ? (
            <Badge component="span" color="gray" variant="light" size="md" className={styles.count}>
              {pages.length}
            </Badge>
          ) : null}
        </h2>
        {folders.length ? (
          <Group gap="xs" wrap="wrap">
            <Text size="sm" c="dimmed" title={folders.map((f) => f.path).join("\n")}>
              In {folderNames(folders)}
            </Text>
            <Anchor component={Link} to="/settings" size="sm">
              Change folders
            </Anchor>
          </Group>
        ) : null}
      </div>

      {error ? (
        <Alert
          color="red"
          icon={<IconAlertTriangle size={18} stroke={1.8} />}
          className={own.alert}
        >
          {error}
        </Alert>
      ) : null}
      {gone.map((f) => (
        <Alert
          key={f.path}
          color="yellow"
          icon={<IconAlertTriangle size={18} stroke={1.8} />}
          title={`${f.name} can’t be read`}
          className={own.alert}
        >
          It was moved or deleted, or himyc may not open it: <code>{f.path}</code>.
        </Alert>
      ))}
      <p className={styles.live} role="status">
        {said}
      </p>

      {list && !folders.length ? (
        <div className={own.intro}>
          <Text size="sm" c="dimmed" className={own.introText}>
            The offline pages you export, and the ones people send you, can be listed here. Watch
            the folder they are in; a page opens in your browser, as the file itself.
          </Text>
          <Group gap="sm" wrap="wrap">
            {suggested ? (
              <Button
                variant="default"
                size="xs"
                leftSection={<IconFolder size={16} stroke={1.8} />}
                loading={watching}
                onClick={() => watch(suggested)}
                title={suggested}
              >
                Watch {nameOf(suggested)}
              </Button>
            ) : null}
            <Anchor component={Link} to="/settings" size="sm">
              {suggested ? "Choose another folder" : "Choose a folder"}
            </Anchor>
          </Group>
        </div>
      ) : pages.length ? (
        <ul className={styles.grid}>
          {pages.map((p) => (
            <PageCard
              key={p.id}
              api={api}
              page={p}
              now={now}
              inLibrary={libraryIds.has(p.story.id)}
              onGone={() => {
                setSaid(`“${plainTitle(p.story.title)}” was moved, changed or deleted.`);
                reload();
              }}
            />
          ))}
        </ul>
      ) : folders.length > gone.length ? (
        <Text size="sm" c="dimmed">
          No pages exported by himyc in {folderNames(folders.filter((f) => f.readable))} yet. Export
          → Offline page saves one where your browser saves downloads.
        </Text>
      ) : null}
    </section>
  );
}

/** One exported page: a library card whose headline opens the file in the browser. */
function PageCard({
  api,
  page,
  now,
  inLibrary,
  onGone,
}: {
  api: ApiDataSource;
  page: ExportPage;
  now: Date;
  inLibrary: boolean;
  onGone: () => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), SAID_MS);
    return () => clearTimeout(t);
  }, [said]);

  const item = page.story;
  const exported = dateText(page.exportedAt ?? page.modifiedAt, now, true);
  const open = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSaid("");
    try {
      await api.openPage(page.id);
      setSaid("Opened in your browser.");
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 404) onGone();
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card component="li" className={styles.card} data-kind="page" padding="lg">
      <div className={styles.top}>
        <span className={styles.badges}>
          {item.repo ? (
            <Badge
              color="gray"
              variant="light"
              className={styles.badge}
              title={item.repo.full}
              classNames={{ label: styles.badgeLabel }}
            >
              <span className="visually-hidden">Repository </span>
              {item.repo.name}
            </Badge>
          ) : null}
          {item.sourceLabel ? (
            <Badge
              color="gray"
              variant="default"
              className={`${styles.badge} ${styles.change}`}
              title={item.source}
              classNames={{ label: styles.badgeLabel }}
            >
              {item.sourceLabel}
            </Badge>
          ) : null}
        </span>
        <span className={styles.status}>
          {item.status === "partial" ? <StatusBadge status="partial" /> : null}
          <IconExternalLink size={16} stroke={1.8} aria-hidden className={own.external} />
        </span>
      </div>

      <h3 className={own.headline} id={`${id}-title`}>
        <button
          type="button"
          className={`${styles.link} ${own.open}`}
          onClick={open}
          aria-describedby={`${id}-file`}
        >
          <span className={own.clamp}>{plainTitle(item.title) || page.fileName}</span>
        </button>
      </h3>

      <p className={own.file} id={`${id}-file`}>
        <span className={own.fileName}>{page.fileName}</span>
        <span className={own.fileSize}>{fmtSize(page.size)}</span>
        <span className="visually-hidden">, opens in your browser</span>
      </p>
      <Parts parts={countParts(item)} className={styles.counts} />

      <div className={styles.foot}>
        <div className={styles.meta}>
          <Parts
            parts={[exported ? `Exported ${exported}` : "", `in ${nameOf(page.folder)}`].filter(
              Boolean,
            )}
            className={styles.dates}
            title={page.folder}
          />
        </div>
        {inLibrary ? (
          <Anchor
            component={Link}
            to={`/s/${encodeURIComponent(item.id)}`}
            size="xs"
            className={own.inLibrary}
            aria-describedby={`${id}-title`}
          >
            In your library
          </Anchor>
        ) : null}
      </div>
      <p className={own.said} role="status">
        {busy ? "Opening…" : said}
      </p>
      {error ? (
        <p className={styles.cardError} role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
