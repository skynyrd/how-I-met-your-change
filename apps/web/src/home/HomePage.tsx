import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  type ApiDataSource,
  ApiRequestError,
  type DataSource,
  type StoryListItem,
} from "../data/source";
import { cleanChoice, useModelChoice } from "../new/modelChoice";
import { TopBar } from "../shell/TopBar";
import styles from "./HomePage.module.css";
import { Library, ReferenceStories } from "./Library";

type Loaded = { items: StoryListItem[]; error: string | null };

/** Home (Epic 15 D15.1): one quiet input, then the library of stories as cards. */
export function HomePage({ sources, api }: { sources: DataSource[]; api: ApiDataSource }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all(
      sources.map((s) =>
        s.list().then(
          (items) => ({ items, error: null }),
          (e: Error) => ({
            items: [] as StoryListItem[],
            // a link from an earlier `himyc open` (each launch has its own token)
            error:
              e instanceof ApiRequestError && e.status === 401
                ? "this page's link is from an earlier launch of himyc. Run `pnpm himyc open` for a fresh one."
                : e.message,
          }),
        ),
      ),
    ).then((lists) => {
      if (alive)
        setLoaded({
          items: lists.flatMap((l) => l.items),
          error: lists.find((l) => l.error)?.error ?? null,
        });
    });
    return () => {
      alive = false;
    };
  }, [sources]);
  useEffect(() => {
    document.title = "How I Met Your Change";
  }, []);

  const onDelete = useCallback(
    async (item: StoryListItem) => {
      await api.deleteStory(item.id);
      setLoaded((l) => l && { ...l, items: l.items.filter((i) => i !== item) });
    },
    [api],
  );

  const stories = loaded?.items.filter((i) => i.kind === "story") ?? [];
  const fixtures = loaded?.items.filter((i) => i.kind === "fixture") ?? [];
  return (
    <>
      <TopBar />
      <main className={styles.page}>
        <header className={styles.intro}>
          <h1 className={styles.title}>
            Every change has a story. Read it before you read the diff.
          </h1>
          {api.connected ? (
            <NewStory api={api} />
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
              The library could not be loaded: {loaded.error}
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

/** The quiet input (Epic 08 `QuietInput`): one line, an underline, no box chrome. */
function NewStory({ api }: { api: ApiDataSource }) {
  const navigate = useNavigate();
  const [choice] = useModelChoice();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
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
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className={styles.form} onSubmit={submit}>
      <label htmlFor="new-story" className={styles.label}>
        A pull request or commit URL, a local path, a revision or a range:
      </label>
      <div className={styles.field}>
        <input
          id="new-story"
          className={styles.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="https://github.com/owner/repo/pull/123"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className={styles.go} disabled={busy || !input.trim()}>
          {busy ? "Starting…" : "Tell the story →"}
        </button>
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      <p className={styles.alt}>
        <span>or</span> <Link to="/new">browse a repository</Link>
        <span> and pick a commit, a branch or a range</span>
      </p>
    </form>
  );
}
