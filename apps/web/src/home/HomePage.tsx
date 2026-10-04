import type { DirListing } from "@himyc/schema";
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
import { cleanChoice, useModelChoice } from "../new/modelChoice";
import { TopBar } from "../shell/TopBar";
import styles from "./HomePage.module.css";
import { Library, ReferenceStories } from "./Library";

/** `stale`: the page's link is from an earlier launch of himyc (each launch has its own token). */
type LoadError = { message: string; stale: boolean };
type Loaded = { items: StoryListItem[]; error: LoadError | null };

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
  useEffect(() => {
    let alive = true;
    const where = api.connected
      ? api.browse().then(
          (l) => l.cwdRepo ?? null,
          () => undefined,
        )
      : Promise.resolve(undefined);
    Promise.all([
      where,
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
    ]).then(([repo, ...lists]) => {
      if (!alive) return;
      setCwd(repo);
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
  }, [api]);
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
      <main className={`page-frame ${styles.page}`}>
        <header className={styles.intro}>
          <h1 className={`page-title ${styles.title}`}>
            Every change has a story. Read it before you read the diff.
          </h1>
          {api.connected ? (
            <NewStory api={api} cwd={cwd} />
          ) : (
            <div className={styles.offline}>
              <p className={styles.lede}>
                Start one from a terminal, with a pull request, a commit, or a local range:
              </p>
              <pre className={styles.commands}>
                <code>
                  {
                    "pnpm himyc https://github.com/owner/repo/pull/123\npnpm himyc main...my-branch\npnpm himyc open        # your library, in the browser"
                  }
                </code>
              </pre>
            </div>
          )}
        </header>

        {loaded === null ? (
          <p className={styles.status}>Looking for stories…</p>
        ) : api.connected && loaded.error && !stories.length ? (
          <section className={styles.emptySection} aria-labelledby="library">
            <h2 id="library" className={styles.sectionTitle}>
              Your stories
            </h2>
            <p className={styles.problem} role="alert">
              {loaded.error.stale ? (
                <>
                  This page&rsquo;s link is from an earlier launch of <code>himyc</code>. Run{" "}
                  <code>pnpm himyc open</code> for a fresh one.
                </>
              ) : (
                `The library could not be loaded: ${loaded.error.message}`
              )}
            </p>
          </section>
        ) : stories.length ? (
          <Library items={stories} onDelete={onDelete} />
        ) : (
          <section className={styles.emptySection} aria-labelledby="library">
            <h2 id="library" className={styles.sectionTitle}>
              Your stories
            </h2>
            {api.connected ? (
              <p className={styles.emptyText}>
                No stories yet. Paste a link above, or <Link to="/new">browse a repository</Link>{" "}
                and pick a commit. Every story you tell is kept here.
              </p>
            ) : (
              <p className={styles.emptyText}>
                Your library opens through the link <code>himyc</code> prints. Run{" "}
                <code>pnpm himyc open</code> to see the stories you have told.
              </p>
            )}
          </section>
        )}

        {fixtures.length ? <ReferenceStories items={fixtures} /> : null}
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

/** The quiet input (Epic 08 `QuietInput`): one line, an underline, no box chrome. */
function NewStory({
  api,
  cwd,
}: {
  api: ApiDataSource;
  /** Where bare revisions ("HEAD~1", "main..feature") are read: the repository himyc started in. */
  cwd: DirListing["cwdRepo"] | undefined;
}) {
  const navigate = useNavigate();
  const [choice] = useModelChoice();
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
      const jobId = await api.create({ input: value, models: cleanChoice(choice) });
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
      <label htmlFor="new-story" className={styles.label}>
        A pull request or commit URL, a local path, a revision or a range:
      </label>
      <div className={styles.field}>
        <input
          id="new-story"
          className={styles.input}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            // the message was about what was typed before
            if (error) setError(null);
          }}
          placeholder="https://github.com/owner/repo/pull/123"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            error ? "new-story-error" : cwd !== undefined ? "new-story-where" : undefined
          }
        />
        <button type="submit" className={styles.go} disabled={busy || !input.trim()}>
          {busy ? "Checking…" : "Tell the story →"}
        </button>
      </div>
      {error ? (
        <div id="new-story-error" className={styles.error} role="alert">
          <p>{error.message}</p>
          {error.browse ? (
            <p>
              <Link to={`/new?path=${encodeURIComponent(error.browse)}`}>
                Browse from {error.browse} →
              </Link>
            </p>
          ) : error.hint ? (
            <p className={styles.errorHint}>{error.hint}</p>
          ) : null}
        </div>
      ) : null}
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
                ) · <Link to={`/new?path=${encodeURIComponent(cwd.root)}`}>change</Link>
              </span>
            </>
          ) : (
            <>
              Revisions need a repository — <Link to="/new">browse to pick one</Link>
            </>
          )}
        </p>
      )}
      <p className={styles.alt}>
        <span>or</span> <Link to="/new">browse a repository</Link>
        <span> and pick a commit, a branch or a range</span>
      </p>
    </form>
  );
}
