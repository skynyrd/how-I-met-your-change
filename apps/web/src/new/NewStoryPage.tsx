import type { CommitSummary, DirListing, ModelOption, RepoSummary, SourceRef } from "@himyc/schema";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { type ApiDataSource, errorText, type StoryListItem } from "../data/source";
import { TopBar } from "../shell/TopBar";
import { defaultRange, modelsLine, rel, toldCommits } from "./browse";
import { ModelPicker } from "./ModelPicker";
import { cleanChoice, useModelChoice } from "./modelChoice";
import styles from "./NewStory.module.css";

type Tab = "commits" | "branches" | "range";
type Selection =
  | { kind: "commit"; sha: string; short: string; subject: string }
  | { kind: "branch"; name: string; base: string }
  | { kind: "range"; base: string; head: string; mergeBase: boolean };

/** Whether the range's two ends name two different commits. */
type RangeCheck = { state: "checking" } | { state: "ok" } | { state: "bad"; reason: string };

const TABS: [Tab, string][] = [
  ["commits", "A commit"],
  ["branches", "A branch"],
  ["range", "A range"],
];

/** Start a story by browsing a local repository: pick a commit, a branch or a range. */
export function NewStoryPage({ api }: { api: ApiDataSource }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const startPath = params.get("path") ?? undefined;
  const [listing, setListing] = useState<DirListing | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [repo, setRepo] = useState<RepoSummary | null>(null);
  const [tab, setTab] = useState<Tab>("commits");
  const [branchRef, setBranchRef] = useState<string>("HEAD");
  const [commits, setCommits] = useState<CommitSummary[]>([]);
  const [more, setMore] = useState(true);
  // one selection per tab: switching tabs never carries a pick over
  const [picked, setPicked] = useState<{ commits?: Selection; branches?: Selection }>({});
  const [range, setRange] = useState({ base: "", head: "", mergeBase: true });
  const [rangeCheck, setRangeCheck] = useState<RangeCheck>({ state: "checking" });
  const [models, setModels] = useState<ModelOption[]>([]);
  const [choice, setChoice] = useModelChoice();
  const [investigation, setInvestigation] = useState(true);
  const [told, setTold] = useState<StoryListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const goRef = useRef<HTMLParagraphElement>(null);
  const modelsRef = useRef<HTMLDivElement>(null);
  const [goInView, setGoInView] = useState(true);

  useEffect(() => {
    document.title = "New story — How I Met Your Change";
  }, []);

  const chooseRepo = useCallback(
    (path: string) => {
      setError(null);
      setPicked({});
      api
        .repo(path)
        .then((r) => {
          setRepo(r);
          setBranchRef(r.branch ?? "HEAD");
          setRange(defaultRange(r));
        })
        .catch((e: unknown) => setError(errorText(e)));
    },
    [api],
  );

  const open = useCallback(
    (path?: string, enterRepo = false) => {
      setError(null);
      api
        .browse(path)
        .then((l) => {
          setListing(l);
          setPathInput(l.path);
          if (enterRepo && l.isRepo) chooseRepo(l.path);
        })
        .catch((e: unknown) => setError(errorText(e)));
    },
    [api, chooseRepo],
  );
  // `/new?path=…`: open there (a repository opens straight at its history)
  useEffect(() => {
    if (api.connected) open(startPath, !!startPath);
  }, [api, open, startPath]);

  useEffect(() => {
    if (!api.connected) return;
    api
      .models()
      .then(setModels)
      .catch(() => setModels([]));
  }, [api]);

  useEffect(() => {
    if (!repo) return;
    let alive = true;
    api.list().then(
      (items) => alive && setTold(items),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [api, repo]);
  const toldBySha = useMemo(() => (repo ? toldCommits(told, repo.root) : new Map()), [told, repo]);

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
      .catch((e: unknown) => setError(errorText(e)));
  }, [api, repo, branchRef]);

  // the range is read live from its two fields; it is checked as it is typed
  useEffect(() => {
    if (!repo) return;
    const base = range.base.trim();
    const head = range.head.trim();
    if (!base || !head) {
      setRangeCheck({ state: "bad", reason: "Fill in both ends of the range." });
      return;
    }
    if (base === head) {
      setRangeCheck({
        state: "bad",
        reason: `From and to are both “${base}”: pick two different points.`,
      });
      return;
    }
    setRangeCheck({ state: "checking" });
    let alive = true;
    const t = setTimeout(() => {
      Promise.all([api.rev(repo.root, base), api.rev(repo.root, head)]).then(
        ([b, h]) => {
          if (!alive) return;
          setRangeCheck(
            b.sha === h.sha
              ? {
                  state: "bad",
                  reason: `“${base}” and “${head}” are the same commit (${b.short}): nothing changed between them.`,
                }
              : { state: "ok" },
          );
        },
        (e: unknown) => alive && setRangeCheck({ state: "bad", reason: errorText(e) }),
      );
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, repo, range.base, range.head]);

  const loadMore = () => {
    if (!repo) return;
    api
      .log(repo.root, branchRef, commits.length)
      .then((c) => {
        setCommits((prev) => [...prev, ...c]);
        setMore(c.length >= 40);
      })
      .catch((e: unknown) => setError(errorText(e)));
  };

  const selection: Selection | undefined =
    tab === "range"
      ? range.base.trim() && range.head.trim()
        ? {
            kind: "range",
            base: range.base.trim(),
            head: range.head.trim(),
            mergeBase: range.mergeBase,
          }
        : undefined
      : picked[tab];

  const chosen = ((): { ref: SourceRef; label: string } | null => {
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
  })();
  /** Why "Tell the story" can't be pressed yet, if it can't. */
  const blocked =
    chosen && tab === "range"
      ? rangeCheck.state === "bad"
        ? rangeCheck.reason
        : rangeCheck.state === "checking"
          ? "Checking the range…"
          : null
      : null;

  // the slim bar shows while the step-3 button is out of view
  const hasChoice = !!chosen;
  useEffect(() => {
    const el = goRef.current;
    if (!hasChoice || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setGoInView(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [hasChoice]);

  const start = async () => {
    if (!chosen || blocked) return;
    setBusy(true);
    setError(null);
    try {
      const jobId = await api.create({
        input: chosen.label,
        source: chosen.ref,
        models: cleanChoice(choice),
        investigation,
      });
      navigate(`/run/${jobId}`, { state: { input: chosen.label } });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const goPath = (e: FormEvent) => {
    e.preventDefault();
    open(pathInput, true);
  };

  const pick = (t: "commits" | "branches", s: Selection) => setPicked((p) => ({ ...p, [t]: s }));

  const toModels = () => {
    modelsRef.current?.scrollIntoView({ block: "center" });
    modelsRef.current?.querySelector("select")?.focus({ preventScroll: true });
  };

  const showBar = hasChoice && !goInView;

  return (
    <>
      <TopBar />
      <main
        className={`page-frame ${styles.page}`}
        data-width="narrow"
        data-bar={showBar || undefined}
      >
        <div className={styles.head}>
          <p className="page-kicker">New story</p>
          <Link to="/" className={styles.back}>
            ← Your stories
          </Link>
        </div>
        <h1 className="page-title">Which change should we read?</h1>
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
                  setPicked({});
                  if (!listing) open(startPath);
                }}
              >
                change
              </button>
            </p>
          ) : (
            <>
              {listing?.recent.length ? (
                <div className={styles.recent}>
                  <p className={styles.label}>Recent</p>
                  <ul>
                    {listing.recent.map((r) => (
                      <li key={r}>
                        <button
                          type="button"
                          className={styles.recentRepo}
                          onClick={() => chooseRepo(r)}
                        >
                          <strong>{r.split(/[\\/]/).filter(Boolean).pop() ?? r}</strong>
                          <span className={styles.recentPath}>{r}</span>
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
                  {listing.entries.length ? null : (
                    <p className={styles.empty}>
                      No folders here. Hidden folders (their names start with a dot) and{" "}
                      <code>node_modules</code> aren&rsquo;t listed; type a path above to open one.
                    </p>
                  )}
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
              {TABS.map(([t, label]) => (
                <button
                  key={t}
                  id={`tab-${t}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  aria-controls={`panel-${t}`}
                  onClick={() => setTab(t)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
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
                    {commits.map((c) => {
                      const story = toldBySha.get(c.sha.slice(0, 7));
                      return (
                        <li key={c.sha} data-told={story ? true : undefined}>
                          <button
                            type="button"
                            className={styles.commit}
                            aria-pressed={
                              picked.commits?.kind === "commit" && picked.commits.sha === c.sha
                            }
                            onClick={() =>
                              pick("commits", {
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
                          {story ? (
                            <Link
                              to={`/s/${encodeURIComponent(story.id)}`}
                              className={styles.told}
                              aria-label={`Told already: open the story of ${c.short}`}
                            >
                              Told · Open story →
                            </Link>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {more && commits.length ? (
                    <button type="button" className={styles.link} onClick={loadMore}>
                      Older commits
                    </button>
                  ) : null}
                </>
              ) : tab === "branches" ? (
                repo.branches.some((b) => b.name !== repo.defaultBranch) ? (
                  <ul className={styles.commits} aria-label="Branches">
                    {repo.branches
                      .filter((b) => b.name !== repo.defaultBranch)
                      .map((b) => (
                        <li key={b.name}>
                          <button
                            type="button"
                            className={styles.commit}
                            aria-pressed={
                              picked.branches?.kind === "branch" && picked.branches.name === b.name
                            }
                            disabled={!repo.defaultBranch}
                            onClick={() =>
                              pick("branches", {
                                kind: "branch",
                                name: b.name,
                                base: repo.defaultBranch!,
                              })
                            }
                          >
                            <code className={styles.sha}>{b.name}</code>
                            <span className={styles.subject}>{b.subject}</span>
                            <span className={styles.meta}>
                              everything since it left {repo.defaultBranch ?? "the default branch"}{" "}
                              · {rel(b.date)}
                            </span>
                          </button>
                        </li>
                      ))}
                  </ul>
                ) : (
                  <p className={styles.empty}>
                    No other branches. Pick a commit, or compare two points as a range.
                  </p>
                )
              ) : (
                <div className={styles.rangeForm}>
                  <label>
                    From
                    <input
                      className={styles.input}
                      value={range.base}
                      onChange={(e) => setRange({ ...range, base: e.target.value })}
                      spellCheck={false}
                      autoComplete="off"
                      aria-describedby={chosen ? "go-reason" : undefined}
                    />
                  </label>
                  <label>
                    to
                    <input
                      className={styles.input}
                      value={range.head}
                      onChange={(e) => setRange({ ...range, head: e.target.value })}
                      spellCheck={false}
                      autoComplete="off"
                      aria-describedby={chosen ? "go-reason" : undefined}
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
                </div>
              )}
            </div>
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
            <div ref={modelsRef}>
              <ModelPicker api={api} models={models} value={choice} onChange={setChoice} />
            </div>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={investigation}
                onChange={(e) => setInvestigation(e.target.checked)}
              />
              Let Claude read other files in the repository for context (read-only)
            </label>
            <p className={styles.go} ref={goRef}>
              <button
                type="button"
                className={styles.primary}
                onClick={start}
                disabled={busy || !!blocked}
                aria-describedby={blocked ? "go-reason" : undefined}
              >
                {busy ? "Starting…" : "Tell the story →"}
              </button>
              {/* why it can't be told yet, next to the button (and read out as it changes) */}
              <span id="go-reason" className={styles.reason} aria-live="polite">
                {blocked ?? ""}
              </span>
            </p>
          </section>
        ) : null}
      </main>

      {showBar && chosen ? (
        <aside className={styles.bar} aria-label="The change you picked">
          <div className={styles.barInner}>
            <p className={styles.barWhat}>
              <code className={styles.barLabel} title={chosen.label}>
                {chosen.label}
              </code>
              <span className={styles.barModels}>{blocked ?? modelsLine(choice, models)}</span>
            </p>
            <p className={styles.barActions}>
              <button type="button" className={styles.link} onClick={toModels}>
                Models…
              </button>
              <button
                type="button"
                className={styles.primary}
                onClick={start}
                disabled={busy || !!blocked}
                title={blocked ?? undefined}
              >
                {busy ? "Starting…" : "Tell the story →"}
              </button>
            </p>
          </div>
        </aside>
      ) : null}
    </>
  );
}
