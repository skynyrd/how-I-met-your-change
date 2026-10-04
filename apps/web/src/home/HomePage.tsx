import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { ApiDataSource, DataSource, StoryListItem } from "../data/source";
import { cleanChoice, useModelChoice } from "../new/modelChoice";
import { TopBar } from "../shell/TopBar";
import styles from "./HomePage.module.css";

/** Home (Epic 15 D15.1): quiet, typographic; the library of stories. */
export function HomePage({ sources, api }: { sources: DataSource[]; api: ApiDataSource }) {
  const [items, setItems] = useState<StoryListItem[] | null>(null);
  useEffect(() => {
    Promise.all(sources.map((s) => s.list().catch(() => [] as StoryListItem[]))).then((lists) =>
      setItems(lists.flat()),
    );
  }, [sources]);
  const stories = items?.filter((i) => i.kind === "story") ?? [];
  const fixtures = items?.filter((i) => i.kind === "fixture") ?? [];
  return (
    <>
      <TopBar />
      <main className={styles.page}>
        <p className={styles.kicker}>How I Met Your Change</p>
        <h1 className={styles.title}>
          Every change has a story. Read it before you read the diff.
        </h1>
        {api.connected ? (
          <NewStory api={api} />
        ) : (
          <>
            <p className={styles.lede}>
              Start one from a terminal, with a pull request, a commit, or a local range:
            </p>
            <pre className={styles.commands}>
              <code>{"himyc https://github.com/owner/repo/pull/123\nhimyc main..my-branch"}</code>
            </pre>
          </>
        )}
        <section className={styles.section} aria-labelledby="library">
          <h2 id="library" className={styles.sectionTitle}>
            Your stories
          </h2>
          {items === null ? (
            <p className={styles.empty}>Looking for stories…</p>
          ) : stories.length ? (
            <List items={stories} prefix="/s" />
          ) : (
            <p className={styles.empty}>No stories yet. Generated stories appear here.</p>
          )}
        </section>
        {fixtures.length ? (
          <section className={styles.section} aria-labelledby="examples">
            <h2 id="examples" className={styles.sectionTitle}>
              Reference stories
            </h2>
            <List items={fixtures} prefix="/fixture" />
            <p className={styles.small}>
              Hand-written examples used to design and test the reader.{" "}
              <Link to="/specimen">Design specimen →</Link>
            </p>
          </section>
        ) : null}
      </main>
    </>
  );
}

/** The quiet input (Epic 08 `QuietInput`): one line, no box chrome. */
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
      <label htmlFor="new-story" className={styles.lede}>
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
          Tell the story →
        </button>
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      <p className={styles.browse}>
        <Link to="/new">Browse a repository and pick a commit, branch or range →</Link>
      </p>
    </form>
  );
}

function List({ items, prefix }: { items: StoryListItem[]; prefix: string }) {
  return (
    <ol className={styles.list}>
      {items.map((i) => (
        <li key={i.id}>
          <Link to={`${prefix}/${encodeURIComponent(i.id)}`} className={styles.item}>
            <span className={styles.itemTitle}>{i.title.replace(/`/g, "")}</span>
            <span className={styles.itemSub}>{i.subtitle}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
