import type { CommitSummary, DirListing, RepoSummary, SourceRef } from "@himyc/schema";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { ApiDataSource } from "../data/source";
import { TopBar } from "../shell/TopBar";
import { ModelPicker } from "./ModelPicker";
import { cleanChoice, useModelChoice } from "./modelChoice";
import styles from "./NewStory.module.css";

type Tab = "commits" | "branches" | "range";
type Selection =
  | { kind: "commit"; sha: string; short: string; subject: string }
  | { kind: "branch"; name: string; base: string }
  | { kind: "range"; base: string; head: string; mergeBase: boolean };

const rel = (iso: string) => {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  if (d < 86400 * 30) return `${Math.round(d / 86400)} days ago`;
  return new Date(iso).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

/** Start a story by browsing a local repository (item: choose the commit, branch or range). */
export function NewStoryPage({ api }: { api: ApiDataSource }) {
  const navigate = useNavigate();
  const [listing, setListing] = useState<DirListing | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [repo, setRepo] = useState<RepoSummary | null>(null);
  const [tab, setTab] = useState<Tab>("commits");
  const [branchRef, setBranchRef] = useState<string>("HEAD");
  const [commits, setCommits] = useState<CommitSummary[]>([]);
  const [more, setMore] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [range, setRange] = useState({ base: "", head: "", mergeBase: true });
  const [choice, setChoice] = useModelChoice();
  const [investigation, setInvestigation] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = useCallback(
    (path?: string) => {
      setError(null);
      api
        .browse(path)
        .then((l) => {
          setListing(l);
          setPathInput(l.path);
        })
        .catch((e: Error) => setError(e.message));
    },
    [api],
  );
  useEffect(() => {
    if (api.connected) open();
  }, [api, open]);

  const chooseRepo = (path: string) => {
    setError(null);
    setSelection(null);
    api
      .repo(path)
      .then((r) => {
        setRepo(r);
        setBranchRef(r.branch ?? "HEAD");
        setRange({ base: r.defaultBranch ?? "", head: r.branch ?? "HEAD", mergeBase: true });
      })
      .catch((e: Error) => setError(e.message));
  };

  useEffect(() => {
    if (!repo) return;
    setCommits([]);
    setMore(true);
    api
      .log(repo.root, branchRef)
      .then((c) => {
        setCommits(c);
        setMore(c.length >= 40);
      })
      .catch((e: Error) => setError(e.message));
  }, [api, repo, branchRef]);

  const loadMore = () => {
    if (!repo) return;
    api
      .log(repo.root, branchRef, commits.length)
      .then((c) => {
        setCommits((prev) => [...prev, ...c]);
        setMore(c.length >= 40);
      })
      .catch((e: Error) => setError(e.message));
  };

  const source = (): { ref: SourceRef; label: string } | null => {
    if (!repo || !selection) return null;
    if (selection.kind === "commit")
      return {
        ref: { kind: "local-commit", repoPath: repo.root, rev: selection.sha },
        label: `${repo.name}@${selection.short} · ${selection.subject}`,
      };
    if (selection.kind === "branch")
      return {
        ref: {
          kind: "local-range",
          repoPath: repo.root,
          base: selection.base,
          head: selection.name,
          mergeBase: true,
        },
        label: `${repo.name} ${selection.base}...${selection.name}`,
      };
    return {
      ref: {
        kind: "local-range",
        repoPath: repo.root,
        base: selection.base,
        head: selection.head,
        mergeBase: selection.mergeBase,
      },
      label: `${repo.name} ${selection.base}${selection.mergeBase ? "..." : ".."}${selection.head}`,
    };
  };

  const start = async () => {
    const s = source();
    if (!s) return;
    setBusy(true);
    setError(null);
    try {
      const jobId = await api.create({
        input: s.label,
        source: s.ref,
        models: cleanChoice(choice),
        investigation,
      });
      navigate(`/run/${jobId}`, { state: { input: s.label } });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const goPath = (e: FormEvent) => {
    e.preventDefault();
    open(pathInput);
  };

  const chosen = source();

  return (
    <>
      <TopBar />
      <main className={styles.page}>
        <p className={styles.kicker}>New story</p>
        <h1 className={styles.title}>Which change should we read?</h1>
        {!api.connected ? (
          <p className={styles.error}>Open this page through the link himyc prints.</p>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}

        {/* 1 · repository */}
        <section className={styles.step} aria-labelledby="step-repo">
          <h2 id="step-repo" className={styles.stepTitle}>
            <span className={styles.num}>1</span> Repository
          </h2>
          {repo ? (
            <p className={styles.chosen}>
              <strong>{repo.name}</strong> <code>{repo.root}</code>
              {repo.branch ? <span className={styles.meta}> on {repo.branch}</span> : null}{" "}
              <button
                type="button"
                className={styles.link}
                onClick={() => {
                  setRepo(null);
                  setSelection(null);
                }}
              >
                change
              </button>
            </p>
          ) : (
            <>
              {listing?.recent.length ? (
                <div className={styles.recent}>
                  <p className={styles.small}>Recent</p>
                  <ul>
                    {listing.recent.map((r) => (
                      <li key={r}>
                        <button type="button" className={styles.link} onClick={() => chooseRepo(r)}>
                          {r}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <form className={styles.pathForm} onSubmit={goPath}>
                <label htmlFor="repo-path" className="visually-hidden">
                  Folder
                </label>
                <input
                  id="repo-path"
                  className={styles.input}
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button type="submit" className={styles.link}>
                  Open
                </button>
              </form>
              {listing ? (
                <div className={styles.browser}>
                  {listing.isRepo ? (
                    <p className={styles.thisRepo}>
                      This folder is a git repository.{" "}
                      <button
                        type="button"
                        className={styles.primary}
                        onClick={() => chooseRepo(listing.path)}
                      >
                        Use it
                      </button>
                    </p>
                  ) : null}
                  <ul className={styles.dirs} aria-label="Folders">
                    {listing.parent ? (
                      <li>
                        <button
                          type="button"
                          className={styles.dir}
                          onClick={() => open(listing.parent!)}
                        >
                          ↑ ..
                        </button>
                      </li>
                    ) : null}
                    {listing.entries.map((d) => (
                      <li key={d.path} data-repo={d.isRepo || undefined}>
                        <button
                          type="button"
                          className={styles.dir}
                          onClick={() => (d.isRepo ? chooseRepo(d.path) : open(d.path))}
                        >
                          {d.name}
                          {d.isRepo ? <span className={styles.badge}>git</span> : "/"}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* 2 · the change */}
        {repo ? (
          <section className={styles.step} aria-labelledby="step-change">
            <h2 id="step-change" className={styles.stepTitle}>
              <span className={styles.num}>2</span> Change
            </h2>
            <div className={styles.tabs} role="tablist" aria-label="Kind of change">
              {(
                [
                  ["commits", "A commit"],
                  ["branches", "A branch"],
                  ["range", "A range"],
                ] as const
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "commits" ? (
              <>
                <label className={styles.inline}>
                  History of{" "}
                  <select value={branchRef} onChange={(e) => setBranchRef(e.target.value)}>
                    <option value="HEAD">HEAD</option>
                    {repo.branches.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
                <ul className={styles.commits} aria-label="Commits">
                  {commits.map((c) => (
                    <li key={c.sha}>
                      <button
                        type="button"
                        className={styles.commit}
                        aria-pressed={selection?.kind === "commit" && selection.sha === c.sha}
                        onClick={() =>
                          setSelection({
                            kind: "commit",
                            sha: c.sha,
                            short: c.short,
                            subject: c.subject,
                          })
                        }
                      >
                        <code className={styles.sha}>{c.short}</code>
                        <span className={styles.subject}>{c.subject}</span>
                        <span className={styles.meta}>
                          {c.author} · {rel(c.date)}
                          {c.parents > 1 ? " · merge" : ""}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {more && commits.length ? (
                  <button type="button" className={styles.link} onClick={loadMore}>
                    Older commits
                  </button>
                ) : null}
              </>
            ) : tab === "branches" ? (
              <ul className={styles.commits} aria-label="Branches">
                {repo.branches
                  .filter((b) => b.name !== repo.defaultBranch)
                  .map((b) => (
                    <li key={b.name}>
                      <button
                        type="button"
                        className={styles.commit}
                        aria-pressed={selection?.kind === "branch" && selection.name === b.name}
                        disabled={!repo.defaultBranch}
                        onClick={() =>
                          setSelection({ kind: "branch", name: b.name, base: repo.defaultBranch! })
                        }
                      >
                        <code className={styles.sha}>{b.name}</code>
                        <span className={styles.subject}>{b.subject}</span>
                        <span className={styles.meta}>
                          everything since it left {repo.defaultBranch ?? "the default branch"} ·{" "}
                          {rel(b.date)}
                        </span>
                      </button>
                    </li>
                  ))}
                {repo.branches.length <= 1 ? (
                  <li className={styles.small}>No other branches.</li>
                ) : null}
              </ul>
            ) : (
              <form
                className={styles.rangeForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (range.base && range.head) setSelection({ kind: "range", ...range });
                }}
              >
                <label>
                  From
                  <input
                    className={styles.input}
                    value={range.base}
                    onChange={(e) => setRange({ ...range, base: e.target.value })}
                    spellCheck={false}
                  />
                </label>
                <label>
                  to
                  <input
                    className={styles.input}
                    value={range.head}
                    onChange={(e) => setRange({ ...range, head: e.target.value })}
                    spellCheck={false}
                  />
                </label>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={range.mergeBase}
                    onChange={(e) => setRange({ ...range, mergeBase: e.target.checked })}
                  />
                  from their merge base, like a pull request
                </label>
                <button type="submit" className={styles.link}>
                  Use this range
                </button>
              </form>
            )}
          </section>
        ) : null}

        {/* 3 · models and start */}
        {chosen ? (
          <section className={styles.step} aria-labelledby="step-go">
            <h2 id="step-go" className={styles.stepTitle}>
              <span className={styles.num}>3</span> Tell the story
            </h2>
            <p className={styles.chosen}>
              <code>{chosen.label}</code>
            </p>
            <ModelPicker api={api} value={choice} onChange={setChoice} />
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={investigation}
                onChange={(e) => setInvestigation(e.target.checked)}
              />
              Let Claude read other files in the repository for context (read-only)
            </label>
            <p className={styles.go}>
              <button type="button" className={styles.primary} onClick={start} disabled={busy}>
                Tell the story →
              </button>
            </p>
          </section>
        ) : null}
      </main>
    </>
  );
}
