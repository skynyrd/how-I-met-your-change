import type { DirListing, SettingsResponse } from "@himyc/schema";
import {
  Alert,
  Anchor,
  Button,
  Card,
  Code,
  Container,
  Skeleton,
  Text,
  TextInput,
} from "@mantine/core";
import { IconAlertTriangle, IconArrowRight, IconBooks, IconPlus } from "@tabler/icons-react";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  type ApiDataSource,
  ApiRequestError,
  type DataSource,
  errorText,
  type StoryListItem,
} from "../data/source";
import { TopBar } from "../shell/TopBar";
import { EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/PageHeader";
import styles from "./HomePage.module.css";
import { Library, ReferenceStories } from "./Library";

/** `stale`: the page's link is from an earlier launch of himyc (each launch has its own token). */
type LoadError = { message: string; stale: boolean };
type Loaded = { items: StoryListItem[]; error: LoadError | null };

/** The stories folder, when a chosen one is missing or can't be written to (its stories aren't listed). */
const goneFolder = (s: SettingsResponse): string | null =>
  s.storiesFolder && !s.storiesFolder.usable ? s.storiesFolder.path : null;

/** While a story is being told, the library looks again this often. */
const POLL_MS = 4000;
/** Without a story being told, the library looks for new ones this often. */
const IDLE_POLL_MS = 20_000;

const SCROLL_KEY = "himyc-scroll:";

/**
 * Back to the library lands where the reader left it: the scroll position is
 * kept per history entry (this tab only) and put back once the cards are there.
 */
function useRestoredScroll(ready: boolean) {
  const { key } = useLocation();
  // read before anything scrolls (arriving here scrolls to the top first)
  const target = useMemo(() => {
    try {
      return Number(sessionStorage.getItem(SCROLL_KEY + key) ?? 0) || 0;
    } catch {
      return 0;
    }
  }, [key]);
  const restored = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || restored.current === key) return;
    restored.current = key;
    if (target > 0) window.scrollTo(0, target);
  }, [ready, key, target]);
  // a layout effect: leaving the page removes the listener before the page's
  // content goes, so the browser's clamp to the next page's height (a scroll
  // to 0) is never saved as the library's position
  useLayoutEffect(() => {
    const save = () => {
      if (restored.current !== key) return; // not until the old position is back
      try {
        sessionStorage.setItem(SCROLL_KEY + key, String(Math.round(window.scrollY)));
      } catch {}
    };
    addEventListener("scroll", save, { passive: true });
    return () => removeEventListener("scroll", save);
  }, [key]);
}

/** Home (Epic 15 D15.1): one quiet input, then the library of stories as cards. */
export function HomePage({ sources, api }: { sources: DataSource[]; api: ApiDataSource }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // where bare revisions are read, loaded with the library so the page doesn't
  // shift under a restored scroll position when it arrives
  const [cwd, setCwd] = useState<DirListing["cwdRepo"] | undefined>(undefined);
  // a chosen stories folder that has gone (an unplugged disk): the library would look empty
  const [folderGone, setFolderGone] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const where = api.connected
      ? api.browse().then(
          (l) => l.cwdRepo ?? null,
          () => undefined,
        )
      : Promise.resolve(undefined);
    const folder = api.connected
      ? api.settings().then(goneFolder, () => null)
      : Promise.resolve(null);
    Promise.all([
      where,
      folder,
      ...sources.map((s) =>
        s.list().then(
          (items) => ({ items, error: null }),
          (e: Error) => ({
            items: [] as StoryListItem[],
            error: {
              message: e.message,
              stale: e instanceof ApiRequestError && e.status === 401,
            },
          }),
        ),
      ),
    ]).then(([repo, gone, ...lists]) => {
      if (!alive) return;
      setCwd(repo);
      setFolderGone(gone);
      setLoaded({
        items: lists.flatMap((l) => l.items),
        error: lists.find((l) => l.error)?.error ?? null,
      });
    });
    return () => {
      alive = false;
    };
  }, [sources, api]);
  useEffect(() => {
    document.title = "How I Met Your Change";
  }, []);

  // stories being told turn into finished ones without a reload, and a story
  // started elsewhere (another tab, the terminal) appears when the page is
  // looked at again, or within a slow poll
  const telling = !!loaded?.items.some((i) => i.jobId && i.status === "running");
  const edits = useRef(0); // a deletion makes a listing that was already on its way stale
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const relist = useCallback(() => {
    if (!api.connected || document.hidden) return;
    const asked = edits.current;
    api.list().then(
      (items) => {
        if (alive.current && asked === edits.current)
          setLoaded(
            (l) => l && { ...l, items: [...items, ...l.items.filter((i) => i.kind !== "story")] },
          );
      },
      () => {}, // keep what is shown; the next look may work
    );
    // the notice about a missing stories folder goes once the folder is back
    if (folderGone)
      api.settings().then(
        (settings) => alive.current && setFolderGone(goneFolder(settings)),
        () => {},
      );
  }, [api, folderGone]);
  const ready = loaded !== null;
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(relist, telling ? POLL_MS : IDLE_POLL_MS);
    const onVisible = () => {
      if (!document.hidden) relist();
    };
    addEventListener("focus", relist);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", relist);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [telling, relist, ready]);

  const onDelete = useCallback(
    async (item: StoryListItem) => {
      // a failed run has no story to delete: it is dismissed
      if (item.jobId) await api.dismissJob(item.jobId);
      else await api.deleteStory(item.id);
      edits.current++;
      setLoaded(
        (l) =>
          l && {
            ...l,
            items: l.items.filter(
              (i) => !(i.kind === item.kind && i.id === item.id && i.jobId === item.jobId),
            ),
          },
      );
    },
    [api],
  );

  useRestoredScroll(loaded !== null);

  const stories = loaded?.items.filter((i) => i.kind === "story") ?? [];
  const fixtures = loaded?.items.filter((i) => i.kind === "fixture") ?? [];
  return (
    <>
      <TopBar />
      <main className={styles.page}>
        <Container size="xl" className={styles.container}>
          <PageHeader
            title="Stories"
            description="Every change has a story. Read it before you read the diff."
            actions={
              api.connected ? (
                <Button
                  color="indigo.7"
                  component={Link}
                  to="/new"
                  leftSection={<IconPlus size={16} stroke={2} />}
                >
                  New story
                </Button>
              ) : null
            }
          />

          <Card>
            <h2 className={styles.cardTitle}>Tell the story of a change</h2>
            {api.connected ? (
              <NewStory api={api} cwd={cwd} />
            ) : (
              <div className={styles.offline}>
                <Text c="dimmed" size="sm">
                  Start one from a terminal, with a pull request, a commit, or a local range:
                </Text>
                <Code block className={styles.commands}>
                  {
                    "pnpm himyc https://github.com/owner/repo/pull/123\npnpm himyc main...my-branch\npnpm himyc open        # your library, in the browser"
                  }
                </Code>
              </div>
            )}
          </Card>

          {folderGone ? (
            <Alert
              color="yellow"
              icon={<IconAlertTriangle size={18} stroke={1.8} />}
              title="Your stories folder can't be used now"
              className={styles.notice}
            >
              <Code>{folderGone}</Code> is missing or can&rsquo;t be written to, so the stories
              saved there aren&rsquo;t listed and a new story can&rsquo;t be saved. Connect its
              disk, or{" "}
              <Anchor component={Link} to="/settings">
                choose another folder in Settings
              </Anchor>
              .
            </Alert>
          ) : null}

          {loaded === null ? (
            <section className={styles.section} aria-labelledby="library" aria-busy="true">
              <h2 id="library" className={styles.sectionTitle}>
                Your stories
              </h2>
              <p className="visually-hidden">Looking for stories…</p>
              <div className={styles.skeletons} aria-hidden>
                {[0, 1, 2].map((n) => (
                  <Skeleton key={n} height={148} radius="md" />
                ))}
              </div>
            </section>
          ) : api.connected && loaded.error && !stories.length ? (
            <section className={styles.section} aria-labelledby="library">
              <h2 id="library" className={styles.sectionTitle}>
                Your stories
              </h2>
              <Alert
                color={loaded.error.stale ? "yellow" : "red"}
                icon={<IconAlertTriangle size={18} stroke={1.8} />}
                title={
                  loaded.error.stale ? "This link has expired" : "The library could not be loaded"
                }
              >
                {loaded.error.stale ? (
                  <>
                    This page&rsquo;s link is from an earlier launch of <Code>himyc</Code>. Run{" "}
                    <Code>pnpm himyc open</Code> for a fresh one.
                  </>
                ) : (
                  loaded.error.message
                )}
              </Alert>
            </section>
          ) : stories.length ? (
            <Library items={stories} onDelete={onDelete} />
          ) : (
            <section className={styles.section} aria-labelledby="library">
              <h2 id="library" className={styles.sectionTitle}>
                Your stories
              </h2>
              <div className={styles.empty}>
                {api.connected ? (
                  <EmptyState
                    icon={<IconBooks size={22} stroke={1.8} />}
                    title="No stories yet"
                    action={
                      <Button component={Link} to="/new" variant="default">
                        Browse a repository
                      </Button>
                    }
                  >
                    Paste a link above, or browse a repository and pick a commit. Every story you
                    tell is kept here.
                  </EmptyState>
                ) : (
                  <EmptyState
                    icon={<IconBooks size={22} stroke={1.8} />}
                    title="Your library opens through himyc’s link"
                  >
                    Run <Code>pnpm himyc open</Code> to see the stories you have told.
                  </EmptyState>
                )}
              </div>
            </section>
          )}

          {fixtures.length ? <ReferenceStories items={fixtures} /> : null}
        </Container>
      </main>
    </>
  );
}

interface InputError {
  message: string;
  hint?: string;
  /** A folder that exists but isn't a repository: browse from there. */
  browse?: string;
}

/** One input for any change: a link, a path, a revision or a range. */
function NewStory({
  api,
  cwd,
}: {
  api: ApiDataSource;
  /** Where bare revisions ("HEAD~1", "main..feature") are read: the repository himyc started in. */
  cwd: DirListing["cwdRepo"] | undefined;
}) {
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [error, setError] = useState<InputError | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = input.trim();
    if (!value) return;
    setBusy(true);
    setError(null);
    try {
      const jobId = await api.create({ input: value });
      navigate(`/run/${jobId}`, { state: { input: value } });
    } catch (err) {
      // checked before any run starts: say what is wrong here, keep what was typed
      const body = err instanceof ApiRequestError ? err.error : null;
      const path = body?.details?.path;
      setError({
        message: errorText(err),
        ...(body?.hint ? { hint: body.hint } : {}),
        ...(typeof path === "string" && /git repository/.test(body?.message ?? "")
          ? { browse: path }
          : {}),
      });
      setBusy(false);
    }
  };
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.field}>
        <TextInput
          id="new-story"
          className={styles.input}
          classNames={{ input: styles.inputBox }}
          label="A pull request or commit URL, a local path, a revision or a range"
          size="md"
          value={input}
          onChange={(e) => {
            setInput(e.currentTarget.value);
            // the message was about what was typed before
            if (error) setError(null);
          }}
          placeholder="https://github.com/owner/repo/pull/123"
          autoComplete="off"
          spellCheck={false}
          error={!!error}
          aria-describedby={
            error ? "new-story-error" : cwd !== undefined ? "new-story-where" : undefined
          }
        />
        <Button
          color="indigo.7"
          type="submit"
          size="md"
          className={styles.go}
          disabled={!input.trim()}
          loading={busy}
          rightSection={<IconArrowRight size={16} stroke={2} />}
        >
          Tell the story
        </Button>
      </div>
      {error ? (
        <Alert
          id="new-story-error"
          className={styles.error}
          color="red"
          variant="light"
          icon={<IconAlertTriangle size={18} stroke={1.8} />}
        >
          <span className={styles.errorText}>{error.message}</span>
          {error.browse ? (
            <Anchor
              component={Link}
              to={`/new?path=${encodeURIComponent(error.browse)}`}
              className={styles.errorMore}
            >
              Browse from {error.browse} →
            </Anchor>
          ) : error.hint ? (
            <span className={styles.errorHint}>{error.hint}</span>
          ) : null}
        </Alert>
      ) : null}
      <div className={styles.foot}>
        {cwd === undefined ? null : (
          <p id="new-story-where" className={styles.where}>
            {cwd ? (
              <>
                Revisions and ranges are read in <strong>{cwd.name}</strong>{" "}
                {/* the path gives way (ellipsis, full in the tooltip) so "change" stays on its line */}
                <span className={styles.whereRest}>
                  (
                  <span className={styles.wherePath} title={cwd.root}>
                    {cwd.root}
                  </span>
                  ) ·{" "}
                  <Anchor
                    fz="inherit"
                    component={Link}
                    to={`/new?path=${encodeURIComponent(cwd.root)}`}
                  >
                    change
                  </Anchor>
                </span>
              </>
            ) : (
              <>
                Revisions need a repository —{" "}
                <Anchor fz="inherit" component={Link} to="/new">
                  browse to pick one
                </Anchor>
              </>
            )}
          </p>
        )}
        <p className={styles.alt}>
          or{" "}
          <Anchor fz="inherit" component={Link} to="/new">
            browse a repository
          </Anchor>{" "}
          and pick a commit, a branch or a range
        </p>
      </div>
    </form>
  );
}
