import { useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { StoryListItem } from "../data/source";
import styles from "./Library.module.css";
import { filterStories, plainTitle, reposOf } from "./libraryModel";
import { StoryCard } from "./StoryCard";

/** With more stories than this, the library offers filters. */
const FILTER_FROM = 5;
/** With more repositories than this, they are picked from a menu instead of buttons. */
const MAX_REPO_BUTTONS = 6;

export const hrefOf = (item: StoryListItem) =>
  item.jobId
    ? `/run/${item.jobId}`
    : `${item.kind === "fixture" ? "/fixture" : "/s"}/${encodeURIComponent(item.id)}`;

/** "Your stories": a grid of story cards, filterable by repository and headline. */
export function Library({
  items,
  onDelete,
}: {
  items: StoryListItem[];
  onDelete?: (item: StoryListItem) => Promise<void>;
}) {
  const [params, setParams] = useSearchParams();
  const repos = useMemo(() => reposOf(items), [items]);
  // filters (kept in the address, so going back keeps them) apply while they are shown
  const filterable = items.length >= FILTER_FROM;
  const wanted = filterable ? params.get("repo") : null;
  const repo = repos.some((r) => r.key === wanted) ? wanted! : "";
  // two repositories of the same name are told apart on their cards too
  const labelOf = useMemo(() => new Map(repos.map((r) => [r.full, r.name])), [repos]);
  const q = filterable ? (params.get("q") ?? "") : "";
  const shown = useMemo(() => filterStories(items, { repo, q }), [items, repo, q]);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const now = useMemo(() => new Date(), []);
  const qId = useId();

  const set = (key: "repo" | "q", value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  const remove = onDelete
    ? async (item: StoryListItem) => {
        await onDelete(item);
        // a failed run saved no story: it is dismissed, nothing is deleted
        setSaid(`${item.jobId ? "Dismissed" : "Deleted"} “${plainTitle(item.title)}”.`);
        heading.current?.focus();
      }
    : undefined;

  return (
    <section className={styles.section} aria-labelledby="library">
      <div className={styles.head}>
        <h2 id="library" className={styles.title} ref={heading} tabIndex={-1}>
          Your stories <span className={styles.count}>{items.length}</span>
        </h2>
      </div>
      {filterable ? (
        <search className={styles.filters} aria-label="Filter your stories">
          {repos.length > 1 && repos.length <= MAX_REPO_BUTTONS ? (
            <fieldset className={styles.repoFilter}>
              <legend className="visually-hidden">Repository</legend>
              <button
                type="button"
                className={styles.chip}
                aria-pressed={!repo}
                onClick={() => set("repo", "")}
              >
                All <span className={styles.chipCount}>{items.length}</span>
              </button>
              {repos.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  className={styles.chip}
                  aria-pressed={repo === r.key}
                  title={r.full}
                  onClick={() => set("repo", repo === r.key ? "" : r.key)}
                >
                  <span className={styles.chipName}>{r.name}</span>{" "}
                  <span className={styles.chipCount}>{r.count}</span>
                </button>
              ))}
            </fieldset>
          ) : repos.length > MAX_REPO_BUTTONS ? (
            <label className={styles.repoSelect}>
              <span>Repository</span>
              <select value={repo} onChange={(e) => set("repo", e.target.value)}>
                <option value="">All repositories ({items.length})</option>
                {repos.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name} ({r.count})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <span className={styles.search}>
            <label htmlFor={qId} className="visually-hidden">
              Filter headlines
            </label>
            <input
              id={qId}
              type="search"
              className={styles.searchInput}
              placeholder="Filter headlines…"
              value={q}
              onChange={(e) => set("q", e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </span>
        </search>
      ) : null}
      <p className={styles.live} role="status">
        {said ||
          (filterable && shown.length !== items.length
            ? `Showing ${shown.length} of ${items.length}`
            : "")}
      </p>
      {shown.length ? (
        <ul className={styles.grid}>
          {shown.map((i) => (
            <StoryCard
              key={`${i.id}:${i.jobId ?? ""}`}
              item={i}
              href={hrefOf(i)}
              now={now}
              repoLabel={i.repo ? labelOf.get(i.repo.full) : undefined}
              {...(remove ? { onDelete: remove } : {})}
            />
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>
          No stories match{q ? ` “${q}”` : ""}
          {repo ? ` in ${repo}` : ""}.{" "}
          <button
            type="button"
            className={styles.inlineButton}
            onClick={() => {
              setParams(new URLSearchParams(), { replace: true, preventScrollReset: true });
              // the button goes away with the empty state: keep focus on the list's heading
              heading.current?.focus();
            }}
          >
            Show all stories
          </button>
        </p>
      )}
    </section>
  );
}

/** Reference stories: the same cards, set apart and quieter. */
export function ReferenceStories({ items }: { items: StoryListItem[] }) {
  const now = useMemo(() => new Date(), []);
  return (
    <section className={styles.section} data-variant="reference" aria-labelledby="examples">
      <div className={styles.head}>
        <h2 id="examples" className={styles.title}>
          Reference stories <span className={styles.count}>{items.length}</span>
        </h2>
        <p className={styles.headNote}>
          Hand-written examples used to design and test the reader.{" "}
          <Link to="/specimen">Design specimen →</Link>
        </p>
      </div>
      <ul className={styles.grid}>
        {items.map((i) => (
          <StoryCard key={i.id} item={i} href={hrefOf(i)} now={now} />
        ))}
      </ul>
    </section>
  );
}
